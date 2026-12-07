import type { Server as SocketIOServer } from "socket.io";
import { requestUser } from "./auth.js";

/**
 * One device per account in the app at a time.
 *
 * Every device restores the same workspace file, so two of them end up using
 * the same tab ids — and creating a pty for an id that already has one kills
 * the existing pty. The first device was never told: its terminal simply went
 * dead while still looking connected. The layout, the open tabs and the
 * workspace file are all single-writer for the same reason.
 *
 * Rather than making each of those multi-device safe, the app admits one
 * device and lets another take over deliberately. Two devices on one terminal
 * is what a tmux tab is for.
 *
 * Per account rather than per machine, because that is the scope the reason
 * has: two people signed in as different accounts have their own workspace
 * file and their own pty keys, so they never collide and must not be made to
 * queue for each other. That only holds while those two things stay scoped —
 * a per-account lock over a shared workspace would be worse than one global
 * lock, since nothing would stop the collision it exists to prevent.
 */
export interface Holder {
  /** Stable per-browser id, so a refresh is not mistaken for a second device. */
  deviceId: string;
  socketId: string;
  since: number;
}

export type ClaimResult = { ok: true; displaced: string | null } | { ok: false; holder: Holder };

/** How long a displaced socket has to receive the reason before it is closed. */
const DISPLACE_GRACE_MS = 50;

/** One holder per account id. */
const holders = new Map<string, Holder>();
/** Set by `gatePresence`: the only way to tell a live holder from a stale one. */
let server: SocketIOServer | null = null;

/** Only for tests, which must not inherit another test's holders. */
export function resetPresence(): void {
  holders.clear();
}

/**
 * Admits a connection, displaces the current one, or refuses.
 *
 * An empty `deviceId` never matches, so a client that cannot identify itself
 * is treated as a separate device every time — it just has to tap through.
 */
export function claimSession(
  userId: string,
  deviceId: string,
  socketId: string,
  opts: { takeover?: boolean; now?: number } = {},
): ClaimResult {
  const now = opts.now ?? Date.now();
  const held = activeSessionFor(userId);

  if (held && held.socketId !== socketId) {
    // The same browser coming back — a refresh, a tunnel blip, a phone waking
    // up — is not a second device and must not have to ask for its own lock.
    const sameDevice = deviceId !== "" && held.deviceId === deviceId;
    if (!sameDevice && !opts.takeover) return { ok: false, holder: held };
    const displaced = held.socketId;
    holders.set(userId, { deviceId, socketId, since: now });
    return { ok: true, displaced };
  }

  holders.set(userId, { deviceId, socketId, since: now });
  return { ok: true, displaced: null };
}

/** Frees the lock, if this socket is the one holding it. */
export function releaseSession(socketId: string): void {
  for (const [userId, held] of holders) {
    if (held.socketId === socketId) holders.delete(userId);
  }
}

/**
 * The device holding this account's session, a stale holder dropped first.
 *
 * A holder is released when its socket disconnects, which Socket.IO is
 * reliable about — but this lock is the only way into the app, so it does not
 * get to depend on that: a holder whose socket is no longer on the server is
 * gone, and nobody should have to wait for it or take it over. The handshake
 * asks, and so does `/api/auth/status`, which is why the check lives here
 * rather than in either of them.
 */
export function activeSessionFor(userId: string): Holder | null {
  const held = holders.get(userId);
  if (!held) return null;
  if (server && !server.sockets.sockets.has(held.socketId)) {
    holders.delete(userId);
    return null;
  }
  return held;
}

/**
 * Mounted after the auth gate: who else is connected is not something to tell
 * a client that hasn't logged in.
 */
export function gatePresence(io: SocketIOServer): void {
  server = io;
  io.use((socket, next) => {
    // Past `gateSocketIO`, so there is a user; belt and braces because the
    // lock is keyed by it and an unkeyed holder would be a shared one.
    const user = requestUser(socket.handshake.headers.cookie);
    if (!user) {
      next(new Error("unauthorized"));
      return;
    }

    const auth = socket.handshake.auth ?? {};
    const raw = typeof auth.deviceId === "string" ? auth.deviceId : "";
    const deviceId = /^[\w-]{1,64}$/.test(raw) ? raw : "";

    const result = claimSession(user.id, deviceId, socket.id, { takeover: auth.takeover === true });

    if (!result.ok) {
      const err = new Error("busy") as Error & { data?: unknown };
      err.data = { since: result.holder.since };
      next(err);
      return;
    }

    if (result.displaced) {
      const old = io.sockets.sockets.get(result.displaced);
      if (old) {
        // Say why before closing, so the other device shows "taken over"
        // instead of reconnecting straight into a fight for the same lock.
        old.emit("displaced");
        setTimeout(() => old.disconnect(true), DISPLACE_GRACE_MS);
      }
    }

    socket.on("disconnect", () => releaseSession(socket.id));
    next();
  });
}
