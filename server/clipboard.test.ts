import { spawnSync } from "node:child_process";
import { spawn } from "node-pty";
import { describe, expect, it } from "vitest";
import { clipboardBin } from "./pty-manager.js";

/**
 * The shims through a real pty, because the whole point of them is the
 * terminal they write to: `/dev/tty` only exists for a process with one, and a
 * mock cannot have one.
 */
function run(command: string): Promise<string> {
  return new Promise((resolve) => {
    const proc = spawn("/bin/sh", ["-c", command], {
      name: "xterm-256color",
      cols: 80,
      rows: 24,
      cwd: "/tmp",
      // No TMUX, the same way `terminalEnv` drops it: a machine that runs its
      // tests from inside tmux would otherwise have the shim hand the copy to
      // that session instead of to this pty.
      env: {
        ...process.env,
        TMUX: undefined,
        PATH: `${clipboardBin()}:${process.env.PATH ?? ""}`,
      } as unknown as Record<string, string>,
    });
    let out = "";
    proc.onData((d) => {
      out += d;
    });
    proc.onExit(() => resolve(out));
  });
}

const hasTmux = spawnSync("tmux", ["-V"], { stdio: "ignore" }).status === 0;

/** What this host's tmux server has `set-clipboard` set to, if anything. */
const clipboardOption = () => spawnSync("tmux", ["show", "-sv", "set-clipboard"], { encoding: "utf-8" }).stdout.trim();

/** `ESC ] 52 ; c ; <base64> BEL`, which is what the browser is listening for. */
const osc52 = (text: string) => `\x1b]52;c;${Buffer.from(text).toString("base64")}\x07`;

describe("the clipboard shims", () => {
  it("turns a pbcopy into the sequence the browser copies from", async () => {
    expect(await run("printf 'sk-ant-api03-xyz' | pbcopy")).toContain(osc52("sk-ant-api03-xyz"));
  });

  it("answers to every name a CLI reaches for, and ignores which selection", async () => {
    expect(await run("printf hi | xclip -selection clipboard")).toContain(osc52("hi"));
    expect(await run("printf hi | xsel --clipboard --input")).toContain(osc52("hi"));
    expect(await run("printf hi | wl-copy")).toContain(osc52("hi"));
  });

  it("takes wl-copy's text from its arguments too", async () => {
    expect(await run("wl-copy hello there")).toContain(osc52("hello there"));
  });

  it("refuses to be read, rather than answering with nothing", async () => {
    const out = await run("xclip -selection clipboard -o; echo status=$?");
    expect(out).not.toContain("\x1b]52;");
    expect(out).toContain("will not read the clipboard");
    expect(out).toContain("status=1");
  });
});

/**
 * tmux is the terminal a program inside it writes to, and it keeps an
 * application's sequence to itself unless `set-clipboard` is `on` — measured,
 * against its default of `external`. So the shim asks tmux to do the sending
 * rather than writing the sequence and hoping it travels.
 */
describe("the shims inside tmux", () => {
  it.skipIf(!hasTmux)("get the copy out through tmux, with tmux left as it was", async () => {
    const session = `otg-clip-${process.pid}`;
    const before = clipboardOption();
    const out = await run(
      `tmux kill-session -t ${session} 2>/dev/null; ` +
        `tmux new -s ${session} '/bin/sh -c "printf through-tmux | pbcopy; sleep 1"'`,
    );
    // tmux sends it with no selection named, which is the same sequence.
    expect(out).toContain(`]52;;${Buffer.from("through-tmux").toString("base64")}`);
    // And without reaching for `set-clipboard`, which is somebody else's
    // setting on a tmux server this app does not own.
    expect(clipboardOption()).toBe(before);
    spawnSync("tmux", ["kill-session", "-t", session], { stdio: "ignore" });
  });
});
