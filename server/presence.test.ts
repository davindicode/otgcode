import type { Server as SocketIOServer } from "socket.io";
import { describe, expect, it } from "vitest";
import { activeSessionFor, claimSession, gatePresence, releaseSession, resetPresence } from "./presence";

/** The lock is module state, so each case starts from an empty one. */
const reset = resetPresence;
/** Every case below is one account unless it says otherwise. */
const U = "user-1";
const activeSession = () => activeSessionFor(U);

describe("claimSession", () => {
  it("admits the first device", () => {
    reset();
    expect(claimSession(U, "phone", "s1")).toEqual({ ok: true, displaced: null });
    expect(activeSession()?.deviceId).toBe("phone");
  });

  it("refuses a second device and says who has it", () => {
    reset();
    claimSession(U, "phone", "s1", { now: 1000 });
    const result = claimSession(U, "laptop", "s2");
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.holder).toMatchObject({ deviceId: "phone", since: 1000 });
    // The refused connection must not have taken the lock.
    expect(activeSession()?.socketId).toBe("s1");
  });

  it("lets the same device reclaim without asking", () => {
    reset();
    claimSession(U, "phone", "s1");
    // A refresh or a dropped tunnel: new socket, same browser.
    expect(claimSession(U, "phone", "s2")).toEqual({ ok: true, displaced: "s1" });
    expect(activeSession()?.socketId).toBe("s2");
  });

  it("hands the lock over when a second device insists", () => {
    reset();
    claimSession(U, "phone", "s1");
    expect(claimSession(U, "laptop", "s2", { takeover: true })).toEqual({ ok: true, displaced: "s1" });
    expect(activeSession()?.deviceId).toBe("laptop");
  });

  it("treats a device that cannot identify itself as a new one each time", () => {
    reset();
    claimSession(U, "", "s1");
    // Two blank ids must not match each other, or private windows would
    // silently displace one another.
    expect(claimSession(U, "", "s2").ok).toBe(false);
  });

  it("frees the lock only for the socket that holds it", () => {
    reset();
    claimSession(U, "phone", "s1");
    releaseSession("someone-else");
    expect(activeSession()?.socketId).toBe("s1");
    releaseSession("s1");
    expect(activeSession()).toBeNull();
    // And then anyone may take it.
    expect(claimSession(U, "laptop", "s2")).toEqual({ ok: true, displaced: null });
  });
});

describe("two accounts in the app at once", () => {
  it("do not queue for each other", () => {
    reset();
    // The whole reason for the lock is a shared workspace file and colliding
    // pty keys, and two accounts share neither. Making the second person wait
    // for the first would be a queue with nothing behind it.
    expect(claimSession("alice", "phone", "s1")).toEqual({ ok: true, displaced: null });
    expect(claimSession("bob", "laptop", "s2")).toEqual({ ok: true, displaced: null });
    expect(activeSessionFor("alice")?.socketId).toBe("s1");
    expect(activeSessionFor("bob")?.socketId).toBe("s2");
  });

  it("still each admit one device, and take over only their own", () => {
    reset();
    claimSession("alice", "phone", "s1");
    claimSession("bob", "laptop", "s2");

    // Alice's second device is refused, and refusing it does not touch Bob.
    expect(claimSession("alice", "tablet", "s3").ok).toBe(false);
    expect(activeSessionFor("bob")?.socketId).toBe("s2");

    // And a takeover displaces only the socket belonging to that account.
    expect(claimSession("alice", "tablet", "s3", { takeover: true })).toEqual({ ok: true, displaced: "s1" });
    expect(activeSessionFor("bob")?.socketId).toBe("s2");
  });

  it("release independently, by socket", () => {
    reset();
    claimSession("alice", "phone", "s1");
    claimSession("bob", "laptop", "s2");
    releaseSession("s1");
    expect(activeSessionFor("alice")).toBeNull();
    expect(activeSessionFor("bob")?.socketId).toBe("s2");
  });
});

describe("a holder whose socket is no longer on the server", () => {
  /** Enough of a Socket.IO server to answer the liveness check. */
  function connected(has: (id: string) => boolean) {
    gatePresence({ use: () => {}, sockets: { sockets: { has } } } as unknown as SocketIOServer);
  }

  it("is dropped rather than left holding the app shut", () => {
    reset();
    connected((id) => id !== "s1");
    claimSession(U, "phone", "s1");

    // The disconnect handler never ran — a crash, a missed event — and the
    // lock is the only way in, so the stale holder cannot be taken at its
    // word. This is also what `/api/auth/status` leans on: a gate shown to
    // the next device has to be about a device that is actually there.
    expect(activeSession()).toBeNull();
    expect(claimSession(U, "laptop", "s2")).toEqual({ ok: true, displaced: null });

    connected(() => true);
  });
});
