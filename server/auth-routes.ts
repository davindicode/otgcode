import { hostname } from "node:os";
import express, { type Express, type NextFunction, type Request, type Response } from "express";
import type { Server as SocketIOServer } from "socket.io";
import {
  addAccount,
  clearedSessionCookie,
  createLoginThrottle,
  findUserById,
  findUserByName,
  hashPassword,
  hostOs,
  instanceLabel,
  isLastAdmin,
  issueToken,
  loadConfig,
  localUsername,
  RENEW_AFTER_MS,
  type Role,
  requestSession,
  requestUser,
  SESSION_TTL_MS,
  type Session,
  SITTING_TTL_MS,
  saveConfig,
  sessionCookie,
  type User,
  validateInstanceName,
  validatePassword,
  verifyPassword,
} from "./auth.js";
import { activeSessionFor } from "./presence.js";

const throttle = createLoginThrottle();

/**
 * Password checks, one at a time across the whole server.
 *
 * The backoff was a `sleep` inside each request, so a hundred attempts at once
 * each waited the same five milliseconds-to-seconds in parallel and the delay
 * bounded nothing. And `scryptSync` is deliberately expensive and blocks the
 * event loop, so that flood also starved the terminals of whoever was signed
 * in. Serialising makes the backoff a rate rather than a pause, and keeps the
 * cost of guessing to one core's worth of scrypt.
 */
let inLine: Promise<unknown> = Promise.resolve();

export function oneAtATime<T>(work: () => Promise<T>): Promise<T> {
  const turn = inLine.then(work, work);
  // The queue must not inherit a rejection, or every later attempt fails with
  // somebody else's error.
  inLine = turn.then(
    () => undefined,
    () => undefined,
  );
  return turn;
}

function sleep(ms: number): Promise<void> {
  return ms > 0 ? new Promise((resolve) => setTimeout(resolve, ms)) : Promise.resolve();
}

/**
 * Paths reachable while the app is locked. Everything needed to render and
 * submit the login form, and nothing else — no API, no proxy, no downloads.
 *
 * There is no public way to create an account. The first one is seeded from
 * the host's own command line before the server will serve anything, so there
 * is never a moment when a stranger with the URL could make one.
 */
export function isPublicPath(path: string): boolean {
  // Deny-first so a static-looking extension can't smuggle through a proxied
  // or API path (e.g. `/proxy/3000/main.js`).
  if (path.startsWith("/proxy/") || path === "/proxy") return false;
  if (path.startsWith("/socket.io")) return false;
  if (path.startsWith("/api/")) {
    return path === "/api/auth/status" || path === "/api/auth/login" || path === "/api/auth/logout";
  }

  if (path === "/") return true;
  // Build output and public/ assets that the login screen needs.
  if (path.startsWith("/assets/")) return true;
  return /\.(?:css|js|mjs|map|ico|png|jpe?g|svg|webp|gif|woff2?|ttf|otf|webmanifest)$/i.test(path);
}

/**
 * Blocks every non-public request from a caller without a session. Mounted
 * ahead of the file APIs, the proxy and the React Router handler, so gating
 * does not depend on each route remembering to check.
 *
 * There is no way to switch this off and no exemption for a host that has not
 * been set up, because that state cannot exist: the server refuses to listen
 * until an account has been seeded from its own command line.
 */
export function authGate(req: Request, res: Response, next: NextFunction): void {
  if (requestUser(req.headers.cookie)) {
    next();
    return;
  }
  if (isPublicPath(req.path)) {
    next();
    return;
  }
  res.status(401).json({ error: "Authentication required" });
}

/**
 * Admin-only routes, past the gate, so this only has to check the role.
 *
 * `action` completes "Only an admin can …", because this now guards more than
 * the accounts: updating the instance and shutting it down are admin-only for
 * the same reason, and a 403 that names the wrong one reads as a bug.
 */
export function requireAdmin(req: Request, res: Response, action = "manage accounts"): User | null {
  const user = requestUser(req.headers.cookie);
  if (!user) {
    res.status(401).json({ error: "Authentication required" });
    return null;
  }
  if (user.role !== "admin") {
    res.status(403).json({ error: `Only an admin can ${action}` });
    return null;
  }
  return user;
}

/**
 * Issue a fresh session for a user and attach it to the response. `stay`
 * chooses how long it lives; the cookie is always a session cookie.
 *
 * Reads the config itself rather than taking one, because the only caller that
 * matters here runs after a password change — and the key the new token has
 * to be signed with is the one that write just created.
 */
function grantSession(req: Request, res: Response, userId: string, stay: boolean): void {
  const config = loadConfig();
  const user = findUserById(config, userId);
  if (!user) return;
  const ttl = stay ? SESSION_TTL_MS : SITTING_TTL_MS;
  res.setHeader("Set-Cookie", sessionCookie(issueToken(config, user, Date.now(), ttl), arrivedOverHttps(req)));
}

/**
 * How long to make the session that replaces the one a password change killed.
 *
 * Read off the old token rather than assumed: "stay signed in" was unticked
 * for a reason, and re-granting for thirty days because somebody changed their
 * password would quietly undo that choice. Must be read before the write,
 * while the cookie still verifies.
 */
function staysSignedIn(req: Request): boolean {
  const session = requestSession(req.headers.cookie);
  return !!session && session.expiresAt - session.issuedAt > SITTING_TTL_MS;
}

/**
 * Whether this request reached us over HTTPS, for the cookie's `Secure`.
 *
 * `x-forwarded-proto` is believed only from loopback, which is where
 * `cloudflared` and any local reverse proxy connect from; anyone else claiming
 * it is on a network where the header is theirs to forge.
 */
function arrivedOverHttps(req: Request): boolean {
  if (req.protocol === "https") return true;
  const peer = req.socket.remoteAddress ?? "";
  if (peer !== "127.0.0.1" && peer !== "::1" && peer !== "::ffff:127.0.0.1") return false;
  return (
    String(req.headers["x-forwarded-proto"] ?? "")
      .split(",")[0]
      .trim()
      .toLowerCase() === "https"
  );
}

/**
 * Slide a session's deadline forward, at most once every `RENEW_AFTER_MS`.
 *
 * Only reached when the client says this request came from somebody using the
 * app — see `active` on the status route. A renewal keeps the length the
 * session was granted with, so "stay signed in" still means a deadline nobody
 * walking away from the machine will reach, and leaving it unticked still
 * means locking after half an hour of nothing happening.
 *
 * Returns the deadline now in force, renewed or not, so the caller can tell
 * the client when it is.
 */
function renewIfDue(req: Request, res: Response, session: Session, now = Date.now()): number {
  if (now - session.issuedAt < RENEW_AFTER_MS) return session.expiresAt;
  const config = loadConfig();
  const user = findUserById(config, session.userId);
  if (!user) return session.expiresAt;
  const ttl = staysSignedIn(req) ? SESSION_TTL_MS : SITTING_TTL_MS;
  res.setHeader("Set-Cookie", sessionCookie(issueToken(config, user, now, ttl), arrivedOverHttps(req)));
  return now + ttl;
}

/** What a caller is allowed to know about an account: never the hash. */
function publicUser(u: User) {
  return { id: u.id, name: u.name, role: u.role, createdAt: u.createdAt };
}

export function mountAuthRoutes(app: Express): void {
  const router = express.Router();
  router.use(express.json({ limit: "16kb" }));

  router.get("/status", (req, res) => {
    const user = requestUser(req.headers.cookie);
    const session = requestSession(req.headers.cookie);
    // `active=1` means a person has touched this tab since it last said so —
    // typing in a terminal included, which is traffic the server never sees as
    // a request. Without it a session would expire under someone mid-session;
    // with it on every request instead, a tab polling in the background would
    // keep one alive forever.
    // Same-origin only: a renewal triggered by a link somebody clicked is not
    // this tab being used, and `SameSite=Lax` sends the cookie on a top-level
    // navigation. It extends nothing an attacker does not already hold, but the
    // flag means "a person is here", so it answers to the app alone.
    const used = req.query.active === "1" && req.get("sec-fetch-site") === "same-origin";
    const expiresAt = session && used ? renewIfDue(req, res, session) : (session?.expiresAt ?? null);
    // Who holds this user's app session. Only answerable once we know who is
    // asking: before sign-in there is no account to ask about, and taking a
    // username here to look one up would tell a stranger which names exist and
    // which are online. The socket handshake refuses a second device and the
    // client offers takeover there, which is where the lock is enforced anyway.
    const held = user ? activeSessionFor(user.id) : null;
    const device = typeof req.query.deviceId === "string" ? req.query.deviceId : "";

    res.json({
      // No `configured`: the server does not listen without an account, so
      // there is no state the client could usefully be told about.
      authenticated: !!user,
      account: user ? publicUser(user) : null,
      // Only once signed in. These name the machine and the OS account whose
      // shell is behind this URL, and a stranger who has the URL and no
      // password should not be handed the username to go and attack. The lock
      // screen does not need them: it has one job, and the tunnel hostname
      // already tells the owner which instance they opened.
      osUser: user ? localUsername() : null,
      host: user ? hostname() : null,
      // Which keys and which shell commands this host understands — see
      // `hostOs`. Behind the sign-in with the rest of them: it narrows what
      // the machine is.
      hostOs: user ? hostOs() : null,
      // Shown before sign-in, on purpose: it is how you tell two instances
      // apart on a phone with several tabs open. It is a label an admin
      // chooses, not the OS username that used to be here — and it can be
      // cleared to show nothing. See `instanceLabel`.
      instanceName: instanceLabel(loadConfig()),
      since: session?.issuedAt ?? null,
      // How long this session has left, rather than when it ends: a duration
      // needs no agreement between the host's clock and the browser's.
      expiresIn: expiresAt === null ? null : Math.max(0, expiresAt - Date.now()),
      busySince: held && !(device !== "" && held.deviceId === device) ? held.since : null,
    });
  });

  router.post("/login", async (req, res) => {
    const config = loadConfig();
    if (config.users.length === 0) {
      res.status(409).json({ error: "This instance has no account yet" });
      return;
    }

    const { username, password, staySignedIn } = (req.body ?? {}) as {
      username?: unknown;
      password?: unknown;
      staySignedIn?: unknown;
    };
    // One bucket, not one per name: per-name buckets would let a stranger
    // discover which names exist by watching which ones start to stall. And
    // one attempt at a time across the server, so the wait is a rate — see
    // `oneAtATime`.
    const user = await oneAtATime(async () => {
      await sleep(throttle.delayMs("login"));
      const found = typeof username === "string" ? findUserByName(config, username) : undefined;
      // The same answer either way, and the same work either way — a missing
      // account must not come back faster than a wrong password, or the timing
      // tells you which names are real.
      const hash = found?.passwordHash ?? null;
      const ok = typeof password === "string" && verifyPassword(password, hash) && !!found;
      if (!ok || !found) {
        throttle.recordFailure("login");
        return null;
      }
      throttle.reset("login");
      return found;
    });

    if (!user) {
      res.status(401).json({ error: "Incorrect username or password" });
      return;
    }

    grantSession(req, res, user.id, staySignedIn === true);
    res.json({ ok: true, user: publicUser(user) });
  });

  router.post("/logout", (req, res) => {
    res.setHeader("Set-Cookie", clearedSessionCookie(arrivedOverHttps(req)));
    res.json({ ok: true });
  });

  // -------------------------------------------------------------------------
  // Account management. Admin only apart from your own password, and bounded
  // by three rules.
  //
  // To change an account's password you need that account's current password,
  // unless you are an admin and it is a normal account. One sentence, and all
  // three cases fall out of it: your own always asks (so a borrowed cookie
  // cannot lock you out of your own account), a normal account an admin can
  // simply set (the case the role exists for — somebody who cannot get in),
  // and a peer admin's is protected, because managing accounts is not the same
  // thing as being able to take one over.
  //
  // To yourself, only your password: an admin cannot remove or demote their
  // own account. Both are one tap from locking yourself out of the thing you
  // are holding, neither has any undo from inside the app, and neither is
  // needed — another admin can do it, and `pnpm user remove` on the host can
  // do it when nobody else is left. Dropping your own role buys nothing here
  // either, since every account's shell is the same OS user whatever its role.
  //
  // And the last admin is protected from removal and demotion, which the
  // first rule now implies for every path through these routes — the only
  // caller who could reach the last admin is that admin. It stays as the
  // backstop the CLI still needs, and because an invariant worth having is
  // worth stating where it is enforced.
  // -------------------------------------------------------------------------

  /**
   * Whether this password change has to prove it knows the target's current
   * one. See the rules above.
   */
  function needsCurrentPassword(me: User, target: User): boolean {
    return me.id === target.id || target.role === "admin";
  }

  /** Null when this is somebody else, otherwise why it is refused. */
  function notYourself(me: User, target: User, verb: "remove" | "demote"): string | null {
    if (me.id !== target.id) return null;
    return verb === "remove"
      ? "You cannot remove your own account — another admin can, or `pnpm user remove` on the host"
      : "You cannot change your own role — another admin can";
  }

  router.get("/users", (req, res) => {
    if (!requireAdmin(req, res)) return;
    // Who is actually connected, which only an admin is told. `activeSessionFor`
    // drops a holder whose socket has gone, so this cannot report someone as
    // online because a disconnect event was missed.
    res.json({
      users: loadConfig().users.map((u) => {
        const held = activeSessionFor(u.id);
        return { ...publicUser(u), online: !!held, onlineSince: held?.since ?? null };
      }),
    });
  });

  /** The name on the lock screen. Admin only, since everyone sees it. */
  router.post("/instance-name", (req, res) => {
    if (!requireAdmin(req, res)) return;
    const { name } = (req.body ?? {}) as { name?: unknown };
    const invalid = validateInstanceName(name);
    if (invalid) {
      res.status(400).json({ error: invalid });
      return;
    }
    const config = loadConfig();
    saveConfig({ ...config, instanceName: (name as string).trim() });
    res.json({ ok: true, instanceName: instanceLabel(loadConfig()) });
  });

  router.post("/users", (req, res) => {
    if (!requireAdmin(req, res)) return;
    const { username, password, role } = (req.body ?? {}) as {
      username?: unknown;
      password?: unknown;
      role?: unknown;
    };
    const result = addAccount(loadConfig(), username, password, role === "admin" ? "admin" : "user");
    if ("error" in result) {
      res.status(result.error === "That username is taken" ? 409 : 400).json({ error: result.error });
      return;
    }
    // No secret rotation: adding an account does not invalidate anyone else's
    // session, and signing everybody out to add a teammate would be rude.
    saveConfig(result.config);
    res.json({ ok: true, user: publicUser(result.user) });
  });

  router.delete("/users/:id", (req, res) => {
    const me = requireAdmin(req, res);
    if (!me) return;
    const config = loadConfig();
    const target = findUserById(config, req.params.id);
    if (!target) {
      res.status(404).json({ error: "No such account" });
      return;
    }
    const refusal = notYourself(me, target, "remove");
    if (refusal) {
      res.status(409).json({ error: refusal });
      return;
    }
    if (isLastAdmin(config, target.id)) {
      res.status(409).json({ error: "This is the only admin — make someone else an admin first" });
      return;
    }
    // Nothing to invalidate by hand and nobody else to sign out: the removed
    // account's cookie names an id that `readToken` can no longer find a user
    // for, which is the whole of it.
    saveConfig({ ...config, users: config.users.filter((u) => u.id !== target.id) });
    res.json({ ok: true });
  });

  router.post("/users/:id/role", (req, res) => {
    const me = requireAdmin(req, res);
    if (!me) return;
    const { role } = (req.body ?? {}) as { role?: unknown };
    if (role !== "admin" && role !== "user") {
      res.status(400).json({ error: "Role must be admin or user" });
      return;
    }
    const config = loadConfig();
    const target = findUserById(config, req.params.id);
    if (!target) {
      res.status(404).json({ error: "No such account" });
      return;
    }
    const refusal = notYourself(me, target, "demote");
    if (refusal) {
      res.status(409).json({ error: refusal });
      return;
    }
    if (role === "user" && isLastAdmin(config, target.id)) {
      res.status(409).json({ error: "This is the only admin — make someone else an admin first" });
      return;
    }
    saveConfig({
      ...config,
      users: config.users.map((u) => (u.id === target.id ? { ...u, role: role as Role } : u)),
    });
    res.json({ ok: true });
  });

  /**
   * Set an account's password — your own, or another account's as an admin.
   *
   * One route for all three cases, because they differ only in whose current
   * password `needsCurrentPassword` asks for. Two routes meant the self case
   * and the admin case each had their own copy of the hash-and-save, and the
   * rule about peer admins had nowhere to live that both could see.
   *
   * Only this account is signed out, wherever it is signed in: the new hash
   * moves its signing key and nobody else's. See `sessionKey`.
   */
  router.post("/users/:id/password", async (req, res) => {
    const me = requestUser(req.headers.cookie);
    if (!me) {
      res.status(401).json({ error: "Authentication required" });
      return;
    }
    // Decided on the id, before the account is looked up: a plain account
    // asking about somebody else gets the same answer whether or not that id
    // exists, so this cannot be used to enumerate them.
    if (me.id !== req.params.id && me.role !== "admin") {
      res.status(403).json({ error: "Only an admin can change another account's password" });
      return;
    }

    const config = loadConfig();
    const target = findUserById(config, req.params.id);
    if (!target) {
      res.status(404).json({ error: "No such account" });
      return;
    }

    const { currentPassword, newPassword } = (req.body ?? {}) as {
      currentPassword?: unknown;
      newPassword?: unknown;
    };

    if (needsCurrentPassword(me, target)) {
      // The same backoff as the login form, and for the same reason: this
      // answers whether a guess at a password was right, so without it an
      // admin could sit here and work out a peer admin's. One shared bucket,
      // so guessing at several accounts does not get several budgets.
      // Behind the gate, so not a way in — but the same scrypt on the same
      // event loop, so it waits its turn with the logins.
      const proved = await oneAtATime(async () => {
        await sleep(throttle.delayMs("password"));
        return typeof currentPassword === "string" && verifyPassword(currentPassword, target.passwordHash);
      });
      if (!proved) {
        throttle.recordFailure("password");
        res.status(401).json({
          error:
            me.id === target.id ? "Current password is incorrect" : `${target.name}'s current password is incorrect`,
        });
        return;
      }
      throttle.reset("password");
    }

    const invalid = validatePassword(newPassword);
    if (invalid) {
      res.status(400).json({ error: invalid });
      return;
    }

    const stay = staysSignedIn(req);
    saveConfig({
      ...config,
      users: config.users.map((u) =>
        u.id === target.id ? { ...u, passwordHash: hashPassword(newPassword as string) } : u,
      ),
    });
    // Only when it was your own: every other session this request holds is
    // still signed under a key that did not move.
    if (me.id === target.id) grantSession(req, res, me.id, stay);
    res.json({ ok: true });
  });

  app.use("/api/auth", router);
}

/**
 * Reject socket connections without a valid session. Without this the login
 * screen would be cosmetic — the terminal is driven entirely over Socket.IO.
 */
/**
 * How often a connected socket's credential is checked again.
 *
 * The handshake's cookie is all a socket ever has, read once when it connects
 * — so revoking a session used to miss the one channel that holds a shell: a
 * password change, and even deleting the account, left every open socket
 * working until it happened to drop. HTTP was refused immediately and the
 * terminal carried on.
 *
 * A minute is the resolution of "you are no longer signed in", which is the
 * same order as noticing it in the browser, and it costs one config read per
 * connected socket — and there are as many of those as there are open tabs.
 */
const RECHECK_EVERY_MS = 60_000;

export function gateSocketIO(io: SocketIOServer): void {
  io.use((socket, next) => {
    if (!requestUser(socket.handshake.headers.cookie)) {
      next(new Error("unauthorized"));
      return;
    }

    // Dropping the socket is the whole fix: the client reconnects by itself,
    // and the handshake decides what that means. A session that was renewed
    // in the meantime comes straight back with the cookie the browser holds
    // now; one that was revoked is refused with "unauthorized", which is
    // already what puts the lock screen up.
    const timer = setInterval(() => {
      if (requestUser(socket.handshake.headers.cookie)) return;
      clearInterval(timer);
      socket.disconnect(true);
    }, RECHECK_EVERY_MS);
    socket.on("disconnect", () => clearInterval(timer));

    next();
  });
}
