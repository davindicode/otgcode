import { createHmac, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { homedir, hostname, release, userInfo } from "node:os";
import { join } from "node:path";

// OTG Code hands whoever reaches it a shell as the launching user, so an
// account is the only thing standing between a leaked tunnel URL and that
// shell. Config lives outside the repo so it survives updates and is never
// committed.
const CONFIG_DIR = process.env.OTG_CONFIG_DIR || join(homedir(), ".otgcode");
const CONFIG_FILE = join(CONFIG_DIR, "config.json");

export const SESSION_COOKIE = "otg_session";
/**
 * How long a granted session stays valid.
 *
 * Both are session cookies — nothing is written to disk, so closing the
 * browser always ends the session. The difference is what happens while it is
 * open: STAY lasts the browsing session, SITTING expires soon enough that
 * coming back later asks again.
 */
export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
export const SITTING_TTL_MS = 30 * 60 * 1000;

/**
 * How stale a session has to be before using the app renews it.
 *
 * Both TTLs are absolute from the moment the token was issued, so a sitting
 * session used to end mid-sentence thirty minutes after signing in, however
 * busy the half hour had been. Renewing slides that deadline forward, which
 * turns it into what it was always meant to be: an inactivity timeout.
 *
 * Not on every request, because a renewal is a new cookie on the response and
 * the app makes a lot of requests. Five minutes is short enough that the
 * deadline is never more than five minutes out of date, and long enough that
 * the cookie is rewritten twelve times an hour at worst.
 */
export const RENEW_AFTER_MS = 5 * 60 * 1000;
/**
 * Eight, not six: what is behind this is a shell on a URL anyone can reach.
 * Existing passwords are not invalidated — nothing re-checks them — so this
 * only applies to the next one set.
 */
export const MIN_PASSWORD_LENGTH = 8;

const SCRYPT_KEYLEN = 64;
const SALT_BYTES = 16;
const SECRET_BYTES = 32;
const USER_ID_BYTES = 8;

/**
 * What an account may do *to the app*, which is not the same as what it may do
 * to the machine.
 *
 * Every account runs its terminals as the one OS user that launched the
 * server, so both roles have that user's whole filesystem, its ssh keys and
 * its signed-in CLI tokens. The role decides who can add and remove accounts;
 * it is not a sandbox, and DOCS.md says so in those words.
 */
export type Role = "admin" | "user";

export interface User {
  /** Random and stable: a rename must not invalidate a live session. */
  id: string;
  name: string;
  role: Role;
  /** `scrypt:<saltHex>:<keyHex>` — never null, because an account is a login. */
  passwordHash: string;
  createdAt: number;
}

/**
 * The host kinds anything in this app varies by. Mirrored in `authStore`,
 * which re-declares the status payload the way it does every other field of
 * it rather than reaching across the server boundary for a four-word union.
 */
export type HostOs = "linux" | "wsl" | "macos" | "windows";

export interface AuthConfig {
  users: User[];
  /**
   * What this instance calls itself on the lock screen, for telling two of
   * them apart.
   *
   * Three states, because all three are wanted. Absent means nobody has
   * chosen, and the hostname is used. A string is that string. An empty string
   * is a deliberate choice to show nothing at all, which matters because this
   * is the one label rendered *before* anyone signs in — the OS username was
   * removed from there precisely so a stranger with the URL is not handed an
   * ssh target, and an admin who feels the same about the hostname can clear
   * this.
   */
  instanceName?: string;
  /**
   * Root HMAC key for session tokens. Never rotated: each account's tokens are
   * signed with a key derived from this *and* that account's password hash, so
   * invalidation is per account rather than instance-wide. See `sessionKey`.
   */
  sessionSecret: string;
}

/** 1–40 printable characters on one line, or "" to show nothing. */
export function validateInstanceName(name: unknown): string | null {
  if (typeof name !== "string") return "Name must be text";
  if (name.length > 40) return "Name must be 40 characters or fewer";
  // Control characters would land in the login page's markup and in log lines.
  // biome-ignore lint/suspicious/noControlCharactersInRegex: rejecting them is the point
  if (/[\x00-\x1f\x7f]/.test(name)) return "Name cannot contain control characters";
  return null;
}

/**
 * The name to show, resolving the absent case to the hostname.
 *
 * Deliberately not stored at first run: storing the hostname would make a
 * later rename of the machine silently disagree with what the login screen
 * says, and nobody would know which was which.
 */
export function instanceLabel(config: AuthConfig): string {
  if (typeof config.instanceName === "string") return config.instanceName;
  try {
    return hostname();
  } catch {
    return "";
  }
}

function emptyConfig(): AuthConfig {
  return { users: [], sessionSecret: randomBytes(SECRET_BYTES).toString("hex") };
}

/** A stored user, or null if the entry is not one. */
function readUser(raw: unknown): User | null {
  const u = raw as Partial<User>;
  if (!u || typeof u.id !== "string" || !u.id) return null;
  if (typeof u.name !== "string" || !u.name) return null;
  if (typeof u.passwordHash !== "string" || !u.passwordHash) return null;
  return {
    id: u.id,
    name: u.name,
    role: u.role === "admin" ? "admin" : "user",
    passwordHash: u.passwordHash,
    createdAt: typeof u.createdAt === "number" ? u.createdAt : 0,
  };
}

let cached: AuthConfig | null = null;
/** The file's mtime when the cache was filled; 0 when there was no file. */
let cachedStamp = 0;

/** Only for tests, which write a config file and then need it read again. */
export function resetConfigCache(): void {
  cached = null;
  cachedStamp = 0;
}

/** The file's modification time, or 0 if it is not there to stat. */
function stamp(): number {
  try {
    return statSync(CONFIG_FILE).mtimeMs;
  } catch {
    return 0;
  }
}

/** Where the accounts live, for the CLI that may have to offer to delete it. */
export function configFile(): string {
  return CONFIG_FILE;
}

/**
 * A config file that exists and cannot be used.
 *
 * Thrown rather than worked around, because every caller that is not the
 * startup CLI must fail closed: there is no safe reading of "a login may or
 * may not be required". One kind of error on purpose — what the file is
 * missing changes the sentence in `detail` and nothing a caller does.
 */
export class ConfigError extends Error {
  constructor(readonly detail: string) {
    super(`Could not read ${CONFIG_FILE}: ${detail}`);
    this.name = "ConfigError";
  }
}

function fail(detail: string): never {
  throw new ConfigError(detail);
}

/**
 * The accounts, the instance label and the session secret.
 *
 * Cached against the file's mtime rather than for the life of the process,
 * because this module exists more than once: `server/index.ts` imports it as
 * Node ESM, while the React Router routes that need `requestUser` get it
 * through the Vite SSR build, and each copy has its own module state. A cache
 * that never looked at the file again meant that a password change — which
 * moves that account's signing key, see `sessionKey` — left the other copy
 * verifying against the hash it read first. The
 * symptom was `/api/workspace` answering 401 to a session every other route
 * accepted, which the client reads as an expiry and shows the lock screen
 * for. `pnpm user password` on the host had the same effect on the running
 * server.
 *
 * ponytail: mtime, so two writes inside the same millisecond from different
 * processes would still be missed. Per-request `readFileSync` instead if that
 * ever stops being theoretical.
 */
export function loadConfig(): AuthConfig {
  const current = stamp();
  if (cached && current === cachedStamp) return cached;
  cachedStamp = current;
  let parsed: Partial<AuthConfig>;
  try {
    if (!existsSync(CONFIG_FILE)) {
      // No file at all is the genuine first run. Nothing is served from this
      // state either: the startup CLI seeds an account before the port opens.
      cached = emptyConfig();
      return cached;
    }
    parsed = JSON.parse(readFileSync(CONFIG_FILE, "utf-8")) as Partial<AuthConfig>;
  } catch (err) {
    // Fail closed, loudly. This used to fall back to no password, which meant
    // a config file that existed but would not parse — truncated by a full
    // disk, a power cut mid-write, a half-finished sync — silently turned
    // authentication off and left the tunnel URL as the only thing in front of
    // a shell. Nor did it look like anything was wrong: the file exists, so
    // `isConfigured` stayed true and the app never asked for an account to be
    // made either. There is no safe reading of "a login may or may not be
    // required", and this is the one file that decides.
    fail(`it cannot be parsed — ${(err as Error).message}`);
  }

  // Refused rather than ignored, and that distinction is the whole point:
  // ignoring it would leave `users` empty, an empty list means unconfigured,
  // and unconfigured means the gate is inert — so a file this module cannot
  // read would reopen a machine that had a login, with the tunnel already up.
  // Refusing turns a silent unlocking into a message.
  if (!Array.isArray(parsed.users)) fail("it holds no accounts.");

  const users = parsed.users.map(readUser).filter((u): u is User => u !== null);
  if (users.length !== parsed.users.length) fail("an account in it has no name, id or password.");

  cached = {
    users,
    // Leniently, unlike everything else in this file: a bad label is not a
    // reason to refuse to start, because it decides nothing about access.
    ...(typeof parsed.instanceName === "string" && !validateInstanceName(parsed.instanceName)
      ? { instanceName: parsed.instanceName }
      : {}),
    sessionSecret:
      typeof parsed.sessionSecret === "string" && parsed.sessionSecret.length >= 32
        ? parsed.sessionSecret
        : randomBytes(SECRET_BYTES).toString("hex"),
  };
  return cached;
}

export function saveConfig(next: AuthConfig): void {
  mkdirSync(CONFIG_DIR, { recursive: true, mode: 0o700 });
  writeFileSync(CONFIG_FILE, `${JSON.stringify(next, null, 2)}\n`, { mode: 0o600 });
  try {
    // Re-assert perms: writeFileSync's mode is ignored for an existing file.
    chmodSync(CONFIG_FILE, 0o600);
  } catch {
    // Best effort — Windows and some mounts don't support POSIX modes.
  }
  cached = next;
  // From the file just written, so the next read does not re-parse it — and,
  // more to the point, so a copy that reads after this one does.
  cachedStamp = stamp();
}

export function localUsername(): string {
  try {
    return userInfo().username;
  } catch {
    return "unknown";
  }
}

/**
 * Which kind of host this is, for the few things that differ by it.
 *
 * The *host*, never the browser: a keyboard button writes bytes straight into
 * a pty here, so no terminal on the phone gets a say in what they mean. What
 * varies is what the program on this machine binds, and which of these
 * commands exist on it.
 *
 * WSL answers for itself rather than as Linux, because the CLIs that vary
 * their keys treat it as its own platform — the terminals Windows ships
 * cannot send everything X11 can.
 */
export function hostOs(): HostOs {
  if (process.platform === "darwin") return "macos";
  if (process.platform === "win32") return "windows";
  return release().toLowerCase().includes("microsoft") ? "wsl" : "linux";
}

// ---------------------------------------------------------------------------
// Accounts
// ---------------------------------------------------------------------------

/** Names are matched case-insensitively, so `Dave` and `dave` are one account. */
export function sameName(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase();
}

export function findUserByName(config: AuthConfig, name: string): User | undefined {
  return config.users.find((u) => sameName(u.name, name));
}

export function findUserById(config: AuthConfig, id: string): User | undefined {
  return config.users.find((u) => u.id === id);
}

/** Null when acceptable, otherwise the reason it was rejected. */
export function validateUsername(name: unknown): string | null {
  if (typeof name !== "string" || name.length === 0) return "Username is required";
  if (!/^[a-z0-9][a-z0-9._-]{1,31}$/i.test(name)) {
    return "Use 2–32 characters: letters, numbers, dot, dash or underscore, starting with a letter or number";
  }
  return null;
}

export function newUser(name: string, password: string, role: Role): User {
  return {
    id: randomBytes(USER_ID_BYTES).toString("hex"),
    name,
    role,
    passwordHash: hashPassword(password),
    createdAt: Date.now(),
  };
}

/**
 * Add an account to a config, or say why not.
 *
 * Shared by the CLI that seeds the first one and the admin UI that adds the
 * rest, because every rule here is one both have to apply: the name has to be
 * usable and unused, the password has to be long enough, and the first account
 * on a host is an admin whatever was asked for — somebody has to be able to
 * add the second.
 *
 * Returns a new config rather than mutating: the caller decides whether to
 * save it, and `saveConfig` is the only thing that writes.
 */
export function addAccount(
  config: AuthConfig,
  name: unknown,
  password: unknown,
  role: Role = "user",
): { error: string } | { config: AuthConfig; user: User } {
  const badName = validateUsername(name);
  if (badName) return { error: badName };
  if (findUserByName(config, name as string)) return { error: "That username is taken" };
  const badPassword = validatePassword(password);
  if (badPassword) return { error: badPassword };

  const user = newUser(name as string, password as string, config.users.length === 0 ? "admin" : role);
  return { config: { ...config, users: [...config.users, user] }, user };
}

export function adminCount(config: AuthConfig): number {
  return config.users.filter((u) => u.role === "admin").length;
}

/**
 * Whether this change would leave nobody able to manage accounts.
 *
 * Checked for removal and for demotion both, because they arrive by different
 * routes and the end state is the same: a config whose accounts can never be
 * changed again without editing the file by hand.
 */
export function isLastAdmin(config: AuthConfig, userId: string): boolean {
  const user = findUserById(config, userId);
  return !!user && user.role === "admin" && adminCount(config) === 1;
}

// ---------------------------------------------------------------------------
// Password hashing
// ---------------------------------------------------------------------------

export function hashPassword(password: string): string {
  const salt = randomBytes(SALT_BYTES);
  const key = scryptSync(password, salt, SCRYPT_KEYLEN);
  return `scrypt:${salt.toString("hex")}:${key.toString("hex")}`;
}

export function verifyPassword(password: string, stored: string | null): boolean {
  if (!stored) return false;
  const [scheme, saltHex, keyHex] = stored.split(":");
  if (scheme !== "scrypt" || !saltHex || !keyHex) return false;
  let expected: Buffer;
  try {
    expected = Buffer.from(keyHex, "hex");
  } catch {
    return false;
  }
  if (expected.length !== SCRYPT_KEYLEN) return false;
  const actual = scryptSync(password, Buffer.from(saltHex, "hex"), SCRYPT_KEYLEN);
  return timingSafeEqual(actual, expected);
}

/** Null when acceptable, otherwise the reason it was rejected. */
export function validatePassword(password: unknown): string | null {
  if (typeof password !== "string" || password.length === 0) return "Password is required";
  if (password.length < MIN_PASSWORD_LENGTH) return `Password must be at least ${MIN_PASSWORD_LENGTH} characters`;
  if (password.length > 512) return "Password is too long";
  return null;
}

// ---------------------------------------------------------------------------
// Session tokens — stateless `<expiry>.<issued>.<userId>.<hmac>`
// ---------------------------------------------------------------------------

function sign(payload: string, secret: string): string {
  return createHmac("sha256", secret).update(payload).digest("base64url");
}

export interface Session {
  expiresAt: number;
  issuedAt: number;
  userId: string;
}

/**
 * The HMAC key one account's tokens are signed with.
 *
 * The instance secret bound to that account's current password hash, which is
 * what makes a sign-out land on one account instead of all of them: changing a
 * password changes the hash, so every token signed under the old one stops
 * verifying — and nobody else's key moved. Removing an account needs nothing
 * at all, since `readToken` has no user to derive a key from.
 *
 * It replaces rotating the instance secret, which was the cheap way to be sure
 * a cookie stopped working and signed every other device out as the price. The
 * same construction is what Django's session auth hash does.
 */
function sessionKey(config: AuthConfig, user: User): string {
  return createHmac("sha256", config.sessionSecret).update(`${user.id}.${user.passwordHash}`).digest("base64url");
}

/**
 * `<expiresAt>.<issuedAt>.<userId>.<hmac>`, signed over all three.
 *
 * The user id is in the token rather than looked up from a server-side session
 * table because there is no table — the cookie is the session. It is covered
 * by the signature for the obvious reason: without that, editing one character
 * would be enough to become somebody else.
 */
export function issueToken(config: AuthConfig, user: User, now = Date.now(), ttlMs = SESSION_TTL_MS): string {
  const payload = `${now + ttlMs}.${now}.${user.id}`;
  return `${payload}.${sign(payload, sessionKey(config, user))}`;
}

/**
 * The session a token describes, or null if it names nobody who still exists,
 * was signed under a password that has since changed, has been tampered with,
 * or has expired.
 *
 * The user is looked up before the signature is checked, because the key is
 * derived from that user's password hash. A token for an account that is gone
 * is refused here rather than by a separate existence check at each caller.
 *
 * Exactly four parts. A shorter token — an older shape, which named no user —
 * is refused rather than accepted with the user unknown: the cost of the
 * stricter rule is one login, once.
 */
export function readToken(config: AuthConfig, token: string | undefined | null, now = Date.now()): Session | null {
  if (!token) return null;
  const parts = token.split(".");
  if (parts.length !== 4) return null;

  const [expiresAt, issuedAt, userId, signature] = parts;
  if (!signature || !userId) return null;
  if (!/^\d+$/.test(expiresAt) || !/^\d+$/.test(issuedAt)) return null;

  const user = findUserById(config, userId);
  if (!user) return null;

  const expected = Buffer.from(sign(`${expiresAt}.${issuedAt}.${userId}`, sessionKey(config, user)));
  const actual = Buffer.from(signature);
  if (expected.length !== actual.length) return null;
  if (!timingSafeEqual(expected, actual)) return null;

  if (Number(expiresAt) <= now) return null;
  return { expiresAt: Number(expiresAt), issuedAt: Number(issuedAt), userId };
}

// ---------------------------------------------------------------------------
// Cookies
// ---------------------------------------------------------------------------

export function parseCookies(header: string | undefined | null): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(";")) {
    const eq = part.indexOf("=");
    if (eq < 1) continue;
    const name = part.slice(0, eq).trim();
    if (!name || name in out) continue;
    try {
      out[name] = decodeURIComponent(part.slice(eq + 1).trim());
    } catch {
      out[name] = part.slice(eq + 1).trim();
    }
  }
  return out;
}

/**
 * A session cookie: no Max-Age, so the browser keeps it in memory only and
 * drops it when it closes. Refreshes and new tabs still work; a persisted
 * cookie would leave a shell reachable for weeks on an unlocked device.
 *
 * `Secure` is deliberately omitted: the same server is reached over https
 * through the Cloudflare tunnel and over plain http on localhost, and a Secure
 * cookie would never be stored in the localhost case.
 */
/**
 * `secure` when the request that asks for the cookie arrived over HTTPS.
 *
 * Not unconditional: the default mode binds the LAN over plain HTTP, and a
 * `Secure` cookie would simply never be sent back there — the app would ask
 * for a password and then not remember the answer. Through the quick tunnel
 * every request is HTTPS, which is the case worth protecting, so the attribute
 * follows the scheme rather than being set once at build time.
 */
export function sessionCookie(token: string, secure = false): string {
  return `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax${secure ? "; Secure" : ""}`;
}

export function clearedSessionCookie(secure = false): string {
  return `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure ? "; Secure" : ""}`;
}

/** The account this request is signed in as, or null. */
export function requestUser(cookieHeader: string | undefined | null): User | null {
  const config = loadConfig();
  const session = readToken(config, parseCookies(cookieHeader)[SESSION_COOKIE]);
  return session ? (findUserById(config, session.userId) ?? null) : null;
}

/** The session itself, for the parts of the UI that show when it began. */
export function requestSession(cookieHeader: string | undefined | null): Session | null {
  const config = loadConfig();
  return readToken(config, parseCookies(cookieHeader)[SESSION_COOKIE]);
}

// ---------------------------------------------------------------------------
// Login throttling — a quick-tunnel URL is public, so unbounded guessing at a
// user-chosen password is the realistic attack.
//
// This slows failures down instead of locking the account out. Every request
// arrives from cloudflared as 127.0.0.1, so per-IP buckets can't be separated
// and the client-supplied `cf-connecting-ip` is spoofable — a hard lockout
// would therefore let an attacker shut the real user out of their own machine.
// A backoff that always still checks the password can't be abused that way,
// and combined with scrypt's cost it caps guessing at a few tries a minute.
// ---------------------------------------------------------------------------

const ATTEMPT_WINDOW_MS = 15 * 60 * 1000;
const MAX_BACKOFF_MS = 5000;

export interface LoginThrottle {
  /** How long to stall this attempt before answering. */
  delayMs: (key: string, now?: number) => number;
  recordFailure: (key: string, now?: number) => void;
  reset: (key: string) => void;
}

export function createLoginThrottle(windowMs = ATTEMPT_WINDOW_MS, maxDelayMs = MAX_BACKOFF_MS): LoginThrottle {
  const failures = new Map<string, { count: number; expiresAt: number }>();

  const current = (key: string, now: number) => {
    const entry = failures.get(key);
    if (!entry) return null;
    if (entry.expiresAt <= now) {
      failures.delete(key);
      return null;
    }
    return entry;
  };

  return {
    delayMs: (key, now = Date.now()) => {
      const entry = current(key, now);
      if (!entry) return 0;
      // 100ms, 200ms, 400ms, ... capped.
      return Math.min(2 ** (entry.count - 1) * 100, maxDelayMs);
    },
    recordFailure: (key, now = Date.now()) => {
      const entry = current(key, now);
      if (entry) {
        entry.count += 1;
        entry.expiresAt = now + windowMs;
      } else {
        failures.set(key, { count: 1, expiresAt: now + windowMs });
      }
    },
    reset: (key) => {
      failures.delete(key);
    },
  };
}
