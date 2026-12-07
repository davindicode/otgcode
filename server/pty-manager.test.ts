import { afterEach, describe, expect, it, vi } from "vitest";

const spawned = vi.hoisted(() => [] as MockPty[]);

interface MockPty {
  pid: number;
  write: ReturnType<typeof vi.fn>;
  resize: ReturnType<typeof vi.fn>;
  kill: ReturnType<typeof vi.fn>;
  emitData: (data: string) => void;
  emitExit: (exitCode?: number) => void;
}

vi.mock("node-pty", () => ({
  spawn: vi.fn(() => {
    let dataHandler = (_data: string) => {};
    let exitHandler = (_event: { exitCode: number }) => {};
    const proc: MockPty & {
      onData: (handler: (data: string) => void) => void;
      onExit: (handler: (event: { exitCode: number }) => void) => void;
    } = {
      pid: spawned.length + 1,
      write: vi.fn(),
      resize: vi.fn(),
      kill: vi.fn(),
      onData: (handler) => {
        dataHandler = handler;
      },
      onExit: (handler) => {
        exitHandler = handler;
      },
      emitData: (data) => dataHandler(data),
      emitExit: (exitCode = 0) => exitHandler({ exitCode }),
    };
    spawned.push(proc);
    return proc;
  }),
}));

import { spawn } from "node-pty";
import {
  clipboardBin,
  createPty,
  getSessionIds,
  killPty,
  ptyKey,
  reattachPty,
  releasePty,
  resizePty,
  trimHeld,
  writePty,
} from "./pty-manager";

afterEach(() => {
  for (const sessionId of getSessionIds()) killPty(sessionId);
  spawned.length = 0;
  // The grace-period cases run on fake timers; leaving them installed would
  // quietly change what every test after them is measuring.
  vi.useRealTimers();
});

describe("PTY ownership across reconnects", () => {
  it("does not let stale exit callbacks remove a replacement PTY", () => {
    const oldData = vi.fn();
    const oldExit = vi.fn();
    const newData = vi.fn();
    const newExit = vi.fn();

    createPty("terminal-1", "old-socket", { onData: oldData, onExit: oldExit });
    const oldPty = spawned[0];
    createPty("terminal-1", "new-socket", { onData: newData, onExit: newExit });
    const newPty = spawned[1];

    expect(oldPty.kill).toHaveBeenCalledOnce();
    oldPty.emitData("stale output");
    oldPty.emitExit(0);
    writePty("terminal-1", "new-socket", "input");

    expect(oldData).not.toHaveBeenCalled();
    expect(oldExit).not.toHaveBeenCalled();
    expect(newPty.write).toHaveBeenCalledWith("input");
    expect(getSessionIds()).toEqual(["terminal-1"]);
  });

  it("rejects input, resize, and cleanup from a stale socket owner", () => {
    createPty("terminal-1", "new-socket", { onData: vi.fn(), onExit: vi.fn() });
    const proc = spawned[0];

    writePty("terminal-1", "old-socket", "stale input");
    resizePty("terminal-1", "old-socket", 120, 40);
    killPty("terminal-1", "old-socket");

    expect(proc.write).not.toHaveBeenCalled();
    expect(proc.resize).not.toHaveBeenCalled();
    expect(proc.kill).not.toHaveBeenCalled();
    expect(getSessionIds()).toEqual(["terminal-1"]);
  });
});

describe("surviving a dropped socket", () => {
  const GRACE_MS = 60_000;

  it("keeps the shell alive, and hands it back with what it said in the meantime", () => {
    vi.useFakeTimers();
    const gone = vi.fn();
    createPty("terminal-1", "old-socket", { onData: gone, onExit: vi.fn() });
    const proc = spawned[0];

    expect(releasePty("terminal-1", "old-socket")).toBe(true);
    proc.emitData("build finished\n");
    // Nobody is reading it, so nothing is delivered — and nothing is lost.
    expect(gone).not.toHaveBeenCalled();
    expect(proc.kill).not.toHaveBeenCalled();

    const onData = vi.fn();
    vi.advanceTimersByTime(GRACE_MS - 1000);
    expect(reattachPty("terminal-1", "new-socket", { onData, onExit: vi.fn() })).toBe("build finished\n");

    // And it is the new socket's now, for both directions.
    proc.emitData("still here");
    writePty("terminal-1", "new-socket", "input");
    expect(onData).toHaveBeenCalledWith("still here");
    expect(proc.write).toHaveBeenCalledWith("input");

    // The grace timer went with the reattach rather than firing later.
    vi.advanceTimersByTime(GRACE_MS * 2);
    expect(proc.kill).not.toHaveBeenCalled();
    expect(getSessionIds()).toEqual(["terminal-1"]);
  });

  it("gives up when nothing comes back for it", () => {
    vi.useFakeTimers();
    createPty("terminal-1", "old-socket", { onData: vi.fn(), onExit: vi.fn() });
    const proc = spawned[0];
    releasePty("terminal-1", "old-socket");

    vi.advanceTimersByTime(GRACE_MS - 1);
    expect(proc.kill).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);

    expect(proc.kill).toHaveBeenCalledOnce();
    expect(getSessionIds()).toEqual([]);
    // Too late to come back for: the next asker gets told to spawn.
    expect(reattachPty("terminal-1", "new-socket", { onData: vi.fn(), onExit: vi.fn() })).toBeNull();
  });

  it("tells a reattach apart from nothing to reattach to", () => {
    vi.useFakeTimers();
    createPty("terminal-1", "old-socket", { onData: vi.fn(), onExit: vi.fn() });
    releasePty("terminal-1", "old-socket");

    // A pty that stayed quiet reattaches with an empty string, which is not
    // the same answer as "there is nothing here" — one spawns, one does not.
    expect(reattachPty("terminal-1", "new-socket", { onData: vi.fn(), onExit: vi.fn() })).toBe("");
    expect(reattachPty("terminal-2", "new-socket", { onData: vi.fn(), onExit: vi.fn() })).toBeNull();
  });

  it("will not let a late disconnect detach the pty that replaced it", () => {
    vi.useFakeTimers();
    createPty("terminal-1", "old-socket", { onData: vi.fn(), onExit: vi.fn() });
    releasePty("terminal-1", "old-socket");
    reattachPty("terminal-1", "new-socket", { onData: vi.fn(), onExit: vi.fn() });

    // The old socket's cleanup arrives after the reconnect has taken over.
    expect(releasePty("terminal-1", "old-socket")).toBe(false);
    const onData = vi.fn();
    reattachPty("terminal-1", "newer-socket", { onData, onExit: vi.fn() });
    spawned[0].emitData("x");
    // Still attached to the socket that owns it, not buffering for a ghost.
    expect(onData).not.toHaveBeenCalled();
    expect(getSessionIds()).toEqual(["terminal-1"]);
  });

  it("drops the oldest output rather than holding everything a runaway writes", () => {
    vi.useFakeTimers();
    createPty("terminal-1", "old-socket", { onData: vi.fn(), onExit: vi.fn() });
    const proc = spawned[0];
    releasePty("terminal-1", "old-socket");

    proc.emitData("a".repeat(200 * 1024));
    proc.emitData("b".repeat(200 * 1024));
    const pending = reattachPty("terminal-1", "new-socket", { onData: vi.fn(), onExit: vi.fn() }) ?? "";

    // Bounded, and it is the end that was kept: that is the part worth seeing.
    expect(pending.length).toBe(256 * 1024);
    expect(pending.endsWith("b".repeat(1000))).toBe(true);
  });

  it("stops holding a shell that exited while nobody was reading", () => {
    vi.useFakeTimers();
    const onExit = vi.fn();
    createPty("terminal-1", "old-socket", { onData: vi.fn(), onExit });
    const proc = spawned[0];
    releasePty("terminal-1", "old-socket");

    proc.emitExit(0);

    // Nothing to tell and nothing left to reattach to, so it goes now.
    expect(onExit).not.toHaveBeenCalled();
    expect(getSessionIds()).toEqual([]);
    expect(reattachPty("terminal-1", "new-socket", { onData: vi.fn(), onExit: vi.fn() })).toBeNull();
  });

  it("still kills it outright when the tab is closed", () => {
    createPty("terminal-1", "a-socket", { onData: vi.fn(), onExit: vi.fn() });
    const proc = spawned[0];

    killPty("terminal-1", "a-socket");

    expect(proc.kill).toHaveBeenCalledOnce();
    expect(getSessionIds()).toEqual([]);
  });
});

describe("a pty that manages its own persistence", () => {
  it("is killed with its socket, because holding it buys nothing", () => {
    vi.useFakeTimers();
    createPty("tmux-1", "old-socket", { persistent: true, onData: vi.fn(), onExit: vi.fn() });
    const proc = spawned[0];

    // Not held: a tmux client nobody is reading leaves tmux thinking the
    // client never left, so it repaints nothing and re-sends no modes — and
    // it keeps sizing the window to a pane that is gone.
    expect(releasePty("tmux-1", "old-socket")).toBe(false);
    expect(proc.kill).toHaveBeenCalledOnce();
    expect(getSessionIds()).toEqual([]);

    // So the next connection is told to spawn, which attaches to tmux afresh.
    expect(reattachPty("tmux-1", "new-socket", { onData: vi.fn(), onExit: vi.fn() })).toBeNull();
    // And nothing is left ticking.
    vi.advanceTimersByTime(120_000);
    expect(proc.kill).toHaveBeenCalledOnce();
  });

  it("leaves an ordinary shell its grace period", () => {
    vi.useFakeTimers();
    createPty("terminal-1", "old-socket", { onData: vi.fn(), onExit: vi.fn() });

    expect(releasePty("terminal-1", "old-socket")).toBe(true);
    expect(spawned[0].kill).not.toHaveBeenCalled();
  });
});

describe("what a detached session holds", () => {
  const CHARS = 256 * 1024;

  it("keeps everything while it is under the bound", () => {
    const held = "a".repeat(CHARS);
    expect(trimHeld(held)).toBe(held);
  });

  it("resumes on a line boundary rather than inside an escape sequence", () => {
    // Arranged so the arithmetic cut lands two characters into `\x1b[31m`: the
    // bound is measured from the end, so the sequence has to sit exactly that
    // far from it. A terminal handed the remains — `31mred` — prints the
    // parameters as text, and a severed OSC can eat the rest of the replay.
    const pad = "a".repeat(10);
    const esc = "\x1b[31m";
    const held = `${pad}${esc}red\n${"x".repeat(CHARS - 8)}\n`;
    expect(held.length - CHARS).toBe(pad.length + 2);

    const kept = trimHeld(held);

    expect(kept.startsWith("31mred")).toBe(false);
    expect(kept.startsWith("x")).toBe(true);
    expect(kept).not.toContain("\x1b");
  });

  it("falls back to the plain cut when there is no newline to cut on", () => {
    // A full-screen TUI can fill the bound without one. tmux repaints on
    // attach anyway, which is what persistent sessions are for.
    const held = "a".repeat(CHARS + 10);
    expect(trimHeld(held)).toBe("a".repeat(CHARS));
  });
});

describe("whose pty is whose", () => {
  it("keeps two accounts' identical tab ids apart", () => {
    // Session ids are tab ids out of the workspace file, so they are the
    // client's to choose and two accounts will collide on them as a matter of
    // course — both start at the same default layout.
    const alice = ptyKey("alice", "terminal-1");
    const bob = ptyKey("bob", "terminal-1");
    expect(alice).not.toBe(bob);

    const aliceData = vi.fn();
    const bobData = vi.fn();
    createPty(alice, "socket-a", { onData: aliceData, onExit: vi.fn() });
    createPty(bob, "socket-b", { onData: bobData, onExit: vi.fn() });

    // Two ptys, not one replacing the other — which is what used to happen,
    // silently killing the first shell.
    expect(getSessionIds()).toHaveLength(2);
    spawned[0].emitData("alice's output");
    expect(aliceData).toHaveBeenCalledWith("alice's output");
    expect(bobData).not.toHaveBeenCalled();
  });

  it("gives a crafted session id no way into another account's key", () => {
    // The account id is the prefix and comes from a signed cookie, never from
    // the caller. So whatever a client puts in the session id, the key it
    // produces still begins with its own account.
    for (const nasty of ["terminal-1", "../alice/terminal-1", "alice\u0000terminal-1", ""]) {
      expect(ptyKey("bob", nasty).startsWith("bob\u0000")).toBe(true);
      expect(ptyKey("bob", nasty)).not.toBe(ptyKey("alice", "terminal-1"));
    }
  });

  it("will not let one account reattach to another's held shell", () => {
    vi.useFakeTimers();
    const aliceData = vi.fn();
    createPty(ptyKey("alice", "terminal-1"), "socket-a", { onData: aliceData, onExit: vi.fn() });
    releasePty(ptyKey("alice", "terminal-1"), "socket-a");
    spawned[0].emitData("alice's build output");

    // Bob asking for the same tab id is told to spawn his own, and is handed
    // none of what alice's shell said while detached.
    expect(reattachPty(ptyKey("bob", "terminal-1"), "socket-b", { onData: vi.fn(), onExit: vi.fn() })).toBeNull();
    expect(reattachPty(ptyKey("alice", "terminal-1"), "socket-a2", { onData: vi.fn(), onExit: vi.fn() })).toBe(
      "alice's build output",
    );
  });
});

/**
 * Which is where a copy inside a CLI goes: the shims shadow the host's tools
 * only for terminals this server spawns, so it has to be this env and not the
 * process's own.
 */
describe("what a spawned terminal has on PATH", () => {
  it("finds the clipboard shims before the host's own tools", () => {
    createPty("s1", "owner", { onData: () => {}, onExit: () => {} });

    const env = vi.mocked(spawn).mock.calls.at(-1)?.[2]?.env as Record<string, string>;
    expect(env.PATH.startsWith(`${clipboardBin()}:`)).toBe(true);
    // Prepended, not replaced: the shell still needs everything else.
    expect(env.PATH).toContain(process.env.PATH ?? "");
  });
});
