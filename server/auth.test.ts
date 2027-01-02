import { createHmac } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { hostname, tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  adminCount,
  createLoginThrottle,
  findUserById,
  findUserByName,
  hashPassword,
  instanceLabel,
  isLastAdmin,
  issueToken,
  MIN_PASSWORD_LENGTH,
  newUser,
  parseCookies,
  readToken,
  SESSION_COOKIE,
  SESSION_TTL_MS,
  SITTING_TTL_MS,
  sessionCookie,
  validateInstanceName,
  validatePassword,
  validateUsername,
  verifyPassword,
} from "./auth";
import { isPublicPath } from "./auth-routes";

const SECRET = "a".repeat(64);
const UID = "u1";

describe("password hashing", () => {
  it("verifies a correct password and rejects a wrong one", () => {
    const stored = hashPassword("correct horse");
    expect(verifyPassword("correct horse", stored)).toBe(true);
    expect(verifyPassword("Correct horse", stored)).toBe(false);
    expect(verifyPassword("", stored)).toBe(false);
  });

  it("salts each hash, so the same password stores differently", () => {
    expect(hashPassword("same")).not.toBe(hashPassword("same"));
  });

  it("rejects missing or malformed stored hashes", () => {
    expect(verifyPassword("x", null)).toBe(false);
    expect(verifyPassword("x", "")).toBe(false);
    expect(verifyPassword("x", "plaintext")).toBe(false);
    expect(verifyPassword("x", "bcrypt:aa:bb")).toBe(false);
    expect(verifyPassword("x", "scrypt:aa:tooshort")).toBe(false);
  });
});

describe("validatePassword", () => {
  it("accepts a long enough password", () => {
    expect(validatePassword("hunter22")).toBeNull();
  });

  it("rejects empty, short, non-string and oversized values", () => {
    expect(validatePassword("")).toBe("Password is required");
    expect(validatePassword(undefined)).toBe("Password is required");
    expect(validatePassword(12345678)).toBe("Password is required");
    expect(validatePassword("short")).toMatch(/at least 8/);
    expect(validatePassword("x".repeat(513))).toBe("Password is too long");
  });
});

// Two blocks over `readToken`: this one is the signature and the clock, the
// one below is what the token says and whose key signed it.
describe("session tokens: signature and expiry", () => {
  /** A config holding one account, whose id is `UID`. */
  const one = (password = "hunter2x") => ({
    users: [{ ...newUser("ada", password, "admin" as const), id: UID }],
    sessionSecret: SECRET,
  });
  const ada = (config: ReturnType<typeof one>) => config.users[0];

  it("accepts a token it just issued", () => {
    const c = one();
    expect(readToken(c, issueToken(c, ada(c)))).not.toBeNull();
  });

  it("rejects a token signed under a different instance secret", () => {
    const c = one();
    const token = issueToken(c, ada(c));
    expect(readToken({ ...c, sessionSecret: "b".repeat(64) }, token)).toBeNull();
  });

  it("rejects an expired token", () => {
    const c = one();
    const token = issueToken(c, ada(c), 1_000, 5_000);
    expect(readToken(c, token, 5_000)).not.toBeNull();
    expect(readToken(c, token, 6_001)).toBeNull();
  });

  it("rejects tampered expiry, tampered signature and junk", () => {
    const c = one();
    const token = issueToken(c, ada(c), 1_000, 5_000);
    const [, signature] = token.split(".");
    expect(readToken(c, `99999999999999.${signature}`, 2_000)).toBeNull();
    expect(readToken(c, `99999999999999.1000.${UID}.${signature}`, 2_000)).toBeNull();
    expect(readToken(c, `${token}x`, 2_000)).toBeNull();
    expect(readToken(c, "", 2_000)).toBeNull();
    expect(readToken(c, undefined, 2_000)).toBeNull();
    expect(readToken(c, "nodot", 2_000)).toBeNull();
    expect(readToken(c, ".onlysig", 2_000)).toBeNull();
    expect(readToken(c, "notanumber.sig", 2_000)).toBeNull();
  });
});

describe("parseCookies", () => {
  it("reads the session cookie out of a realistic header", () => {
    const cookies = parseCookies(`theme=dark; ${SESSION_COOKIE}=123.abc; other=1`);
    expect(cookies[SESSION_COOKIE]).toBe("123.abc");
    expect(cookies.theme).toBe("dark");
  });

  it("handles empty, missing and malformed headers", () => {
    expect(parseCookies(undefined)).toEqual({});
    expect(parseCookies("")).toEqual({});
    expect(parseCookies("novalue")).toEqual({});
    expect(parseCookies("=leadingequals")).toEqual({});
  });

  it("keeps the first occurrence of a repeated name", () => {
    expect(parseCookies("a=1; a=2").a).toBe("1");
  });
});

describe("isPublicPath", () => {
  it("allows only what the lock screen needs", () => {
    expect(isPublicPath("/")).toBe(true);
    expect(isPublicPath("/api/auth/status")).toBe(true);
    expect(isPublicPath("/api/auth/login")).toBe(true);
    expect(isPublicPath("/api/auth/logout")).toBe(true);
    expect(isPublicPath("/assets/root-abc123.css")).toBe(true);
    expect(isPublicPath("/logo-square.png")).toBe(true);
    expect(isPublicPath("/favicon.ico")).toBe(true);
  });

  it("blocks the APIs that expose the filesystem and the terminal", () => {
    expect(isPublicPath("/api/files/list")).toBe(false);
    expect(isPublicPath("/api/files/download")).toBe(false);
    expect(isPublicPath("/api/files/download-zip")).toBe(false);
    expect(isPublicPath("/api/system-info")).toBe(false);
    expect(isPublicPath("/api/terminal/cwd")).toBe(false);
    expect(isPublicPath("/socket.io/")).toBe(false);
  });

  it("offers no public way to create an account", () => {
    // There was a public /api/auth/setup for one commit, because a fresh host
    // has nobody who could be signed in to reach it. That is a page that hands
    // the admin account to whoever opens the URL first, which was tolerable
    // only while the sole entry was a random quick-tunnel hostname — and
    // OTG_HOST exists to put a fixed address in front of this. The first
    // account is seeded from the host's own shell instead.
    expect(isPublicPath("/api/auth/setup")).toBe(false);
  });

  it("blocks changing a password, and everything about other accounts", () => {
    expect(isPublicPath("/api/auth/password")).toBe(false);
    // Who else exists is not something to tell the lock screen.
    expect(isPublicPath("/api/auth/users")).toBe(false);
    expect(isPublicPath("/api/auth/users/abc123")).toBe(false);
    expect(isPublicPath("/api/auth/users/abc123/role")).toBe(false);
    expect(isPublicPath("/api/auth/users/abc123/password")).toBe(false);
  });

  it("does not let a static-looking extension smuggle a proxied path through", () => {
    expect(isPublicPath("/proxy/3000/main.js")).toBe(false);
    expect(isPublicPath("/proxy/3000/style.css")).toBe(false);
    expect(isPublicPath("/proxy/3000")).toBe(false);
    expect(isPublicPath("/proxy")).toBe(false);
  });

  it("blocks unknown paths by default", () => {
    expect(isPublicPath("/etc/passwd")).toBe(false);
    expect(isPublicPath("/whatever")).toBe(false);
  });
});

describe("login throttle", () => {
  it("does not delay a first attempt", () => {
    const throttle = createLoginThrottle();
    expect(throttle.delayMs("login", 0)).toBe(0);
  });

  it("backs off exponentially and caps the delay", () => {
    const throttle = createLoginThrottle(60_000, 5_000);
    throttle.recordFailure("login", 0);
    expect(throttle.delayMs("login", 0)).toBe(100);
    throttle.recordFailure("login", 1);
    expect(throttle.delayMs("login", 1)).toBe(200);
    throttle.recordFailure("login", 2);
    expect(throttle.delayMs("login", 2)).toBe(400);
    for (let i = 0; i < 10; i++) throttle.recordFailure("login", 3);
    expect(throttle.delayMs("login", 3)).toBe(5_000);
  });

  it("forgets failures once the window lapses", () => {
    const throttle = createLoginThrottle(60_000);
    throttle.recordFailure("login", 0);
    expect(throttle.delayMs("login", 59_999)).toBe(100);
    expect(throttle.delayMs("login", 60_001)).toBe(0);
  });

  it("clears the backoff on a successful login", () => {
    const throttle = createLoginThrottle();
    throttle.recordFailure("login", 0);
    throttle.reset("login");
    expect(throttle.delayMs("login", 0)).toBe(0);
  });

  it("tracks keys independently", () => {
    const throttle = createLoginThrottle();
    throttle.recordFailure("login", 0);
    expect(throttle.delayMs("password", 0)).toBe(0);
  });
});

describe("password length rule", () => {
  it("is the same number the client shows", async () => {
    const { MIN_PASSWORD_LENGTH: clientMin } = await import("../app/lib/workspace.shared");
    expect(clientMin).toBe(MIN_PASSWORD_LENGTH);
  });
});

describe("session cookie", () => {
  it("is a session cookie, so nothing is written to disk", () => {
    const cookie = sessionCookie("123.abc");
    expect(cookie).not.toMatch(/max-age/i);
    expect(cookie).not.toMatch(/expires/i);
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("SameSite=Lax");
  });

  it("offers a short sitting and a browser-long option", () => {
    // A sitting has to outlast a page refresh but not an afternoon.
    expect(SITTING_TTL_MS).toBeGreaterThan(5 * 60 * 1000);
    expect(SITTING_TTL_MS).toBeLessThan(SESSION_TTL_MS);
  });

  it("expires a sitting token on time", () => {
    const user = newUser("ada", "hunter2x", "admin");
    const config = { users: [user], sessionSecret: SECRET };
    const token = issueToken(config, user, 0, SITTING_TTL_MS);
    expect(readToken(config, token, SITTING_TTL_MS - 1)).not.toBeNull();
    expect(readToken(config, token, SITTING_TTL_MS + 1)).toBeNull();
  });
});

describe("session tokens: what is under the signature", () => {
  const secret = "s".repeat(64);
  const ada = newUser("ada", "hunter2x", "admin");
  const bob = newUser("bob", "hunter2x", "user");
  const config = { users: [ada, bob], sessionSecret: secret };

  it("reports when the session began", () => {
    const token = issueToken(config, ada, 1_000_000, 60_000);
    expect(readToken(config, token, 1_000_001)).toEqual({
      expiresAt: 1_060_000,
      issuedAt: 1_000_000,
      userId: ada.id,
    });
  });

  it("refuses the older tokens, which named no user", () => {
    // Two parts was the oldest shape, three the 0.2.x one. Neither says who
    // the session belongs to, and a session without an account is not one
    // anything here can answer questions about. One login, once.
    const two = `${2_000_000}.${createHmac("sha256", secret).update("2000000").digest("base64url")}`;
    expect(readToken(config, two, 1_000_000)).toBeNull();
    const threePayload = "2000000.1000000";
    const three = `${threePayload}.${createHmac("sha256", secret).update(threePayload).digest("base64url")}`;
    expect(readToken(config, three, 1_000_000)).toBeNull();
  });

  it("refuses a token whose issue time was edited, since it is signed too", () => {
    const token = issueToken(config, ada, 1_000_000, 60_000);
    const [expiresAt, , userId, signature] = token.split(".");
    expect(readToken(config, `${expiresAt}.999.${userId}.${signature}`, 1_000_001)).toBeNull();
  });

  it("refuses a token whose user was swapped for somebody else", () => {
    // Doubly so now the key is derived per account: the swapped id is both
    // outside the signature and the wrong key to have signed it.
    const token = issueToken(config, ada, 1_000_000, 60_000);
    const [expiresAt, issuedAt, , signature] = token.split(".");
    expect(readToken(config, `${expiresAt}.${issuedAt}.${bob.id}.${signature}`, 1_000_001)).toBeNull();
    expect(readToken(config, token, 1_000_001)?.userId).toBe(ada.id);
  });

  it("refuses a token for an account that is gone", () => {
    const token = issueToken(config, bob, 1_000_000, 60_000);
    expect(readToken(config, token, 1_000_001)?.userId).toBe(bob.id);
    // Removal needs nothing else done to it: there is no user left to derive
    // a key from, which is also why it no longer signs anybody else out.
    expect(readToken({ ...config, users: [ada] }, token, 1_000_001)).toBeNull();
  });

  /**
   * The point of deriving the key from the password hash. A change to one
   * account's password must end that account's sessions and leave every other
   * account signed in — which rotating one instance-wide secret could not do.
   */
  it("ends only the account whose password changed", () => {
    const adaToken = issueToken(config, ada, 1_000_000, 60_000);
    const bobToken = issueToken(config, bob, 1_000_000, 60_000);

    const after = {
      ...config,
      users: [{ ...ada, passwordHash: hashPassword("hunter3") }, bob],
    };
    expect(readToken(after, adaToken, 1_000_001)).toBeNull();
    expect(readToken(after, bobToken, 1_000_001)?.userId).toBe(bob.id);
  });

  it("does not move a key when something other than the password changes", () => {
    // Promotion and demotion are not sign-outs, and used to be: the role went
    // through the same rotation as everything else.
    const token = issueToken(config, bob, 1_000_000, 60_000);
    const promoted = { ...config, users: [ada, { ...bob, role: "admin" as const }] };
    expect(readToken(promoted, token, 1_000_001)?.userId).toBe(bob.id);
  });
});

describe("accounts", () => {
  const config = (users: ReturnType<typeof newUser>[]) => ({ users, sessionSecret: SECRET });

  it("matches a name without caring about case, so Dave and dave are one account", () => {
    const c = config([newUser("Dave", "hunter2x", "admin")]);
    expect(findUserByName(c, "dave")?.name).toBe("Dave");
    expect(findUserByName(c, "DAVE")?.name).toBe("Dave");
    expect(findUserByName(c, "dav")).toBeUndefined();
  });

  it("gives each account an id that a rename cannot change", () => {
    const a = newUser("ada", "hunter2x", "admin");
    const b = newUser("ada", "hunter2x", "admin");
    // Two accounts made from the same name are still two accounts.
    expect(a.id).not.toBe(b.id);
    expect(a.id).toMatch(/^[0-9a-f]{16}$/);
    const renamed = { ...a, name: "ada2" };
    expect(findUserById(config([renamed]), a.id)?.name).toBe("ada2");
  });

  it("rejects usernames that are not usable as one", () => {
    expect(validateUsername(undefined)).toMatch(/required/);
    expect(validateUsername("")).toMatch(/required/);
    expect(validateUsername("a")).toMatch(/2–32/);
    expect(validateUsername("x".repeat(33))).toMatch(/2–32/);
    expect(validateUsername(".leading")).toMatch(/2–32/);
    expect(validateUsername("has space")).toMatch(/2–32/);
    expect(validateUsername("has/slash")).toMatch(/2–32/);
    expect(validateUsername(123)).toMatch(/required/);
    // And accepts the ordinary ones.
    for (const name of ["ada", "ada.lovelace", "ada-l", "ada_l", "a1", "A".repeat(32)]) {
      expect(validateUsername(name), name).toBeNull();
    }
  });

  it("knows when removing or demoting someone would leave nobody in charge", () => {
    const solo = newUser("ada", "hunter2x", "admin");
    const second = newUser("bob", "hunter2x", "admin");
    const plain = newUser("eve", "hunter2x", "user");

    expect(isLastAdmin(config([solo, plain]), solo.id)).toBe(true);
    // Not the last once there are two of them.
    expect(isLastAdmin(config([solo, second]), solo.id)).toBe(false);
    // A plain account is never the last admin, whatever else is there.
    expect(isLastAdmin(config([solo, plain]), plain.id)).toBe(false);
    expect(isLastAdmin(config([solo]), "nobody")).toBe(false);
    expect(adminCount(config([solo, second, plain]))).toBe(2);
  });
});

// Last in the file on purpose: these swap the module out for a fresh copy, so
// anything after them would be testing a different instance than it imported.
describe("the one file that decides who may reach a shell", () => {
  /** A fresh config dir with this file in it, and a module that reads it. */
  async function withConfig(contents: string | null) {
    const dir = mkdtempSync(join(tmpdir(), "otg-auth-"));
    if (contents !== null) writeFileSync(join(dir, "config.json"), contents);
    // CONFIG_DIR is read once, at import, so the module has to be reloaded.
    vi.resetModules();
    process.env.OTG_CONFIG_DIR = dir;
    const auth = await import("./auth");
    return {
      auth,
      done: () => {
        delete process.env.OTG_CONFIG_DIR;
        rmSync(dir, { recursive: true, force: true });
      },
    };
  }

  it("notices a password change another copy of itself performed", async () => {
    // This module exists twice in a running server: `server/index.ts` imports
    // it as Node ESM, while the React Router routes that call `requestUser`
    // get it through the Vite SSR build. Each copy has its own module state,
    // so a cache held for the life of the process left the other copy signing
    // against the password hash it happened to read first. `/api/workspace`
    // then answered 401 to a session every other route accepted, and the
    // client reads a 401 as an expiry and shows the lock screen.
    const first = await withConfig(null);
    const user = first.auth.newUser("ada", "hunter2x", "admin");
    const before = { users: [user], sessionSecret: SECRET };
    first.auth.saveConfig(before);

    vi.resetModules();
    const second = await import("./auth");
    // Reading through the second copy is what fills its cache.
    const old = first.auth.issueToken(before, user);
    expect(second.requestUser(`${SESSION_COOKIE}=${old}`)?.name).toBe("ada");

    const changed = {
      ...before,
      users: [{ ...user, passwordHash: first.auth.hashPassword("hunter3") }],
    };
    first.auth.saveConfig(changed);

    const reissued = first.auth.issueToken(changed, changed.users[0]);
    expect(second.requestUser(`${SESSION_COOKIE}=${reissued}`)?.name).toBe("ada");
    // And the old cookie is no longer anybody, in both copies.
    expect(second.requestUser(`${SESSION_COOKIE}=${old}`)).toBeNull();
    first.done();
  });

  it("refuses to answer when the file will not parse", async () => {
    // Truncated mid-write: valid prefix, no closing brace.
    const { auth, done } = await withConfig('{"users":[{"id":"a","name":"ada"');
    expect(() => auth.loadConfig()).toThrow(/Could not read/);
    // The one that matters: the old fallback made this a plain "yes, you are
    // authenticated" for a caller with no cookie at all, with a log line as
    // the only sign.
    expect(() => auth.requestUser(undefined)).toThrow();
    done();
  });

  it("refuses a config with no accounts in it, rather than ignoring it", async () => {
    // A file holding a password and no users array. Ignoring it would read as
    // "nobody has set this up", an empty account list means unconfigured, and
    // unconfigured means no login is asked for — so a file this module cannot
    // read would quietly open a machine whose tunnel is already up. Refusing
    // turns that into a message.
    const { auth, done } = await withConfig(
      `{"passwordEnabled":true,"passwordHash":"scrypt:aa:bb","sessionSecret":"${"s".repeat(64)}"}`,
    );
    expect(() => auth.loadConfig()).toThrow(/holds no accounts/);
    expect(() => auth.requestUser(undefined)).toThrow();
    done();
  });

  it("refuses a config whose account is missing a password", async () => {
    // Half-written by hand, or edited by someone who thought a blank password
    // meant no password. An account is a login; there is no other kind.
    const { auth, done } = await withConfig('{"users":[{"id":"a","name":"ada","role":"admin"}]}');
    expect(() => auth.loadConfig()).toThrow(/no name, id or password/);
    done();
  });

  it("does not refuse to start over a bad instance name", async () => {
    // Everything else in this file fails closed. This one field decides
    // nothing about access, so a junk value is dropped and the hostname used
    // rather than locking the owner out of their own machine over a label.
    const { auth, done } = await withConfig(
      `{"users":[{"id":"a","name":"ada","role":"admin","passwordHash":"scrypt:aa:bb"}],"instanceName":"two\\nlines"}`,
    );
    expect(() => auth.loadConfig()).not.toThrow();
    expect(auth.loadConfig().instanceName).toBeUndefined();
    expect(auth.instanceLabel(auth.loadConfig())).toBe(hostname());
    done();
  });

  it("keeps a good instance name, including a blank one", async () => {
    const named = await withConfig(
      `{"users":[{"id":"a","name":"ada","role":"admin","passwordHash":"scrypt:aa:bb"}],"instanceName":"workbench"}`,
    );
    expect(named.auth.instanceLabel(named.auth.loadConfig())).toBe("workbench");
    named.done();

    const blank = await withConfig(
      `{"users":[{"id":"a","name":"ada","role":"admin","passwordHash":"scrypt:aa:bb"}],"instanceName":""}`,
    );
    expect(blank.auth.instanceLabel(blank.auth.loadConfig())).toBe("");
    blank.done();
  });

  it("treats no file at all as a genuine first run", async () => {
    const { auth, done } = await withConfig(null);
    expect(auth.loadConfig().users).toEqual([]);
    // And nobody is signed in. The server does not reach this state with the
    // port open — the startup CLI seeds the first account before it listens.
    expect(auth.requestUser(undefined)).toBeNull();
    done();
  });

  it("reads back an account it wrote, and will not be fooled by a forged cookie", async () => {
    const { auth, done } = await withConfig(null);
    const user = auth.newUser("ada", "hunter2x", "admin");
    auth.saveConfig({ users: [user], sessionSecret: SECRET });
    expect(auth.loadConfig().users).toHaveLength(1);

    const stored = auth.loadConfig();
    expect(auth.requestUser(`${SESSION_COOKIE}=${auth.issueToken(stored, user)}`)?.name).toBe("ada");
    // A signature over a different instance secret, and a well-formed token
    // for an account that is not there, are both nobody.
    const elsewhere = { ...stored, sessionSecret: "z".repeat(64) };
    expect(auth.requestUser(`${SESSION_COOKIE}=${auth.issueToken(elsewhere, user)}`)).toBeNull();
    const ghost = auth.newUser("ghost", "hunter2x", "user");
    expect(auth.requestUser(`${SESSION_COOKIE}=${auth.issueToken({ ...stored, users: [ghost] }, ghost)}`)).toBeNull();
    done();
  });
});

describe("the name on the lock screen", () => {
  it("falls back to the hostname when nobody has chosen one", () => {
    // Absent, not empty: the hostname is resolved at read time rather than
    // stored, so renaming the machine does not leave the login page
    // disagreeing with it.
    expect(instanceLabel({ users: [], sessionSecret: SECRET })).toBe(hostname());
  });

  it("tells an unset name apart from a deliberately blank one", () => {
    // Blank is a real choice: this label is the one thing rendered before
    // anyone signs in, and an admin who does not want the hostname there
    // needs a way to show nothing at all.
    expect(instanceLabel({ users: [], sessionSecret: SECRET, instanceName: "" })).toBe("");
    expect(instanceLabel({ users: [], sessionSecret: SECRET, instanceName: "workbench" })).toBe("workbench");
  });

  it("rejects a name that would not survive being rendered or logged", () => {
    expect(validateInstanceName("workbench")).toBeNull();
    expect(validateInstanceName("")).toBeNull();
    expect(validateInstanceName("x".repeat(40))).toBeNull();
    expect(validateInstanceName("x".repeat(41))).toMatch(/40 characters/);
    expect(validateInstanceName("two\nlines")).toMatch(/control characters/);
    expect(validateInstanceName("bell\x07")).toMatch(/control characters/);
    expect(validateInstanceName(42)).toMatch(/must be text/);
  });
});
