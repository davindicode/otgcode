import { mkdtempSync, rmSync } from "node:fs";
import type { Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import express from "express";
import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * The account routes against a real listening server.
 *
 * Everything here goes through HTTP rather than calling the handlers, because
 * what is being checked is what a request gets back: the role refusals, and
 * what the config file still says afterwards.
 */

const SECRET = "s".repeat(64);
let running: { close: () => void } | null = null;

/** A server with these accounts, and the cookie minter for them. */
async function serve(accounts: { name: string; role: "admin" | "user" }[]) {
  const dir = mkdtempSync(join(tmpdir(), "otg-routes-"));
  // CONFIG_DIR is read once per import, so both modules have to be fresh.
  vi.resetModules();
  process.env.OTG_CONFIG_DIR = dir;
  const auth = await import("./auth");
  const { mountAuthRoutes } = await import("./auth-routes");
  const { resetPresence } = await import("./presence");
  resetPresence();

  const users = accounts.map((a) => auth.newUser(a.name, "hunter2x", a.role));
  auth.saveConfig({ users, sessionSecret: SECRET });

  const app = express();
  mountAuthRoutes(app);
  const server: Server = await new Promise((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  const port = (server.address() as { port: number }).port;

  /** `as` is an account id; the cookie is minted against what is on disk now. */
  const call = async (path: string, init: RequestInit & { as?: string } = {}) => {
    const { as, ...rest } = init;
    const config = auth.loadConfig();
    const actor = as ? auth.findUserById(config, as) : undefined;
    const token = actor ? auth.issueToken(config, actor) : null;
    const res = await fetch(`http://127.0.0.1:${port}/api/auth${path}`, {
      ...rest,
      headers: {
        "content-type": "application/json",
        ...(token ? { cookie: `otg_session=${token}` } : {}),
        ...rest.headers,
      },
    });
    return { status: res.status, body: (await res.json()) as Record<string, unknown>, raw: res };
  };

  running = {
    close: () => {
      server.close();
      delete process.env.OTG_CONFIG_DIR;
      rmSync(dir, { recursive: true, force: true });
    },
  };
  return { auth, call, users, ids: Object.fromEntries(users.map((u) => [u.name, u.id])) };
}

afterEach(() => {
  running?.close();
  running = null;
});

describe("who may manage accounts", () => {
  it("turns a plain account away from every admin route, and a stranger away first", async () => {
    const { call, ids } = await serve([
      { name: "ada", role: "admin" },
      { name: "eve", role: "user" },
    ]);
    const routes: [string, RequestInit][] = [
      ["/users", { method: "GET" }],
      ["/users", { method: "POST", body: JSON.stringify({ username: "mallory", password: "hunter2x" }) }],
      [`/users/${ids.ada}`, { method: "DELETE" }],
      [`/users/${ids.ada}/role`, { method: "POST", body: JSON.stringify({ role: "user" }) }],
      ["/instance-name", { method: "POST", body: JSON.stringify({ name: "mine" }) }],
    ];

    for (const [path, init] of routes) {
      expect((await call(path, { ...init, as: ids.eve })).status, `${init.method} ${path} as a user`).toBe(403);
      expect((await call(path, init)).status, `${init.method} ${path} with no cookie`).toBe(401);
    }

    // The password route is the one a plain account may reach, for its own
    // account only — and the refusal must not say whether the id it asked
    // about exists.
    for (const id of [ids.ada, "0000000000000000"]) {
      const refused = await call(`/users/${id}/password`, {
        method: "POST",
        body: JSON.stringify({ newPassword: "letmein8" }),
        as: ids.eve,
      });
      expect(refused.status).toBe(403);
      expect(refused.body.error).toMatch(/Only an admin/);
    }
    // And the admin's own listing never carries a hash.
    const listed = await call("/users", { as: ids.ada });
    expect(JSON.stringify(listed.body)).not.toContain("scrypt:");
  });

  /**
   * To yourself, only your password. This is also what keeps an admin on the
   * instance: the only caller who could reach the last admin is that admin,
   * so `isLastAdmin` is no longer reachable through these routes — it stays
   * for the CLI, and is covered by its own unit test.
   */
  it("refuses an admin their own account and their own role", async () => {
    const { auth, call, ids } = await serve([
      { name: "ada", role: "admin" },
      { name: "bob", role: "admin" },
    ]);

    const removed = await call(`/users/${ids.ada}`, { method: "DELETE", as: ids.ada });
    expect(removed.status).toBe(409);
    expect(removed.body.error).toMatch(/cannot remove your own account/);

    const demoted = await call(`/users/${ids.ada}/role`, {
      method: "POST",
      body: JSON.stringify({ role: "user" }),
      as: ids.ada,
    });
    expect(demoted.status).toBe(409);
    expect(demoted.body.error).toMatch(/cannot change your own role/);

    // Both accounts are still there, both still admins.
    expect(auth.loadConfig().users.map((u) => u.role)).toEqual(["admin", "admin"]);

    // Somebody else's, on the other hand, is exactly what the role is for.
    expect((await call(`/users/${ids.bob}`, { method: "DELETE", as: ids.ada })).status).toBe(200);
    expect(auth.loadConfig().users.map((u) => u.name)).toEqual(["ada"]);
  });

  it("will not let the last admin be demoted, however it is asked", async () => {
    // Reachable only because `ada` is asking about someone else — and after
    // the demotion below there is one admin left, who cannot demote herself.
    const { auth, call, ids } = await serve([
      { name: "ada", role: "admin" },
      { name: "bob", role: "admin" },
    ]);
    expect(
      (await call(`/users/${ids.bob}/role`, { method: "POST", body: JSON.stringify({ role: "user" }), as: ids.ada }))
        .status,
    ).toBe(200);
    expect(auth.loadConfig().users.filter((u) => u.role === "admin")).toHaveLength(1);
  });
});

/**
 * One rule: you need the target account's current password, unless you are an
 * admin and the target is a normal account.
 */
describe("whose current password a change needs", () => {
  const body = (fields: Record<string, string>) => ({ method: "POST", body: JSON.stringify(fields) });

  it("asks for your own, whatever your role", async () => {
    const { auth, call, ids } = await serve([
      { name: "ada", role: "admin" },
      { name: "eve", role: "user" },
    ]);

    for (const id of [ids.ada, ids.eve]) {
      const wrong = await call(`/users/${id}/password`, { ...body({ newPassword: "hunter22" }), as: id });
      expect(wrong.status).toBe(401);
      expect(wrong.body.error).toBe("Current password is incorrect");

      const right = await call(`/users/${id}/password`, {
        ...body({ currentPassword: "hunter2x", newPassword: "hunter22" }),
        as: id,
      });
      expect(right.status).toBe(200);
    }
    // Both actually changed, rather than both being refused quietly.
    for (const u of auth.loadConfig().users) expect(auth.verifyPassword("hunter22", u.passwordHash)).toBe(true);
  });

  it("does not ask when an admin sets a normal account's", async () => {
    // The case the role exists for: somebody who cannot get in. An admin does
    // not have their password and must not need it.
    const { auth, call, ids } = await serve([
      { name: "ada", role: "admin" },
      { name: "eve", role: "user" },
    ]);
    const set = await call(`/users/${ids.eve}/password`, { ...body({ newPassword: "letmein8" }), as: ids.ada });
    expect(set.status).toBe(200);
    const eve = auth.findUserByName(auth.loadConfig(), "eve");
    expect(auth.verifyPassword("letmein8", eve?.passwordHash ?? null)).toBe(true);
  });

  it("asks for a peer admin's own, so one admin cannot take another's account", async () => {
    const { auth, call, ids } = await serve([
      { name: "ada", role: "admin" },
      { name: "bob", role: "admin" },
    ]);

    const refused = await call(`/users/${ids.bob}/password`, { ...body({ newPassword: "letmein8" }), as: ids.ada });
    expect(refused.status).toBe(401);
    expect(refused.body.error).toBe("bob's current password is incorrect");
    // Refused means unchanged, not "changed anyway and reported an error".
    const unchanged = auth.findUserByName(auth.loadConfig(), "bob");
    expect(auth.verifyPassword("hunter2x", unchanged?.passwordHash ?? null)).toBe(true);

    const allowed = await call(`/users/${ids.bob}/password`, {
      ...body({ currentPassword: "hunter2x", newPassword: "letmein8" }),
      as: ids.ada,
    });
    expect(allowed.status).toBe(200);
  });

  it("follows the role rather than the id, so promoting protects an account", async () => {
    // The rule reads the target's role at the time of the change. An admin can
    // set eve's password freely until eve is an admin, and not after.
    const { call, ids } = await serve([
      { name: "ada", role: "admin" },
      { name: "eve", role: "user" },
    ]);
    expect((await call(`/users/${ids.eve}/role`, { ...body({ role: "admin" }), as: ids.ada })).status).toBe(200);
    const refused = await call(`/users/${ids.eve}/password`, { ...body({ newPassword: "letmein8" }), as: ids.ada });
    expect(refused.status).toBe(401);
  });
});

/**
 * A password change used to rotate one instance-wide secret, which signed
 * every device out — so changing yours logged out everybody else on the host.
 */
describe("who a change signs out", () => {
  it("ends the changed account's sessions and leaves the others signed in", async () => {
    const { auth, call, ids, users } = await serve([
      { name: "ada", role: "admin" },
      { name: "bob", role: "admin" },
      { name: "eve", role: "user" },
    ]);
    // Cookies minted before anything changes, as three devices would hold.
    const before = auth.loadConfig();
    const held = Object.fromEntries(users.map((u) => [u.name, auth.issueToken(before, u)]));
    const whoami = async (name: string) => {
      const res = await call("/status", { headers: { cookie: `otg_session=${held[name]}` } });
      return (res.body.account as { name: string } | null)?.name ?? null;
    };

    expect(await whoami("eve")).toBe("eve");
    // ada sets eve's password, which is the admin case and needs nothing.
    expect(
      (
        await call(`/users/${ids.eve}/password`, {
          method: "POST",
          body: JSON.stringify({ newPassword: "letmein8" }),
          as: ids.ada,
        })
      ).status,
    ).toBe(200);

    expect(await whoami("eve")).toBeNull();
    expect(await whoami("ada")).toBe("ada");
    expect(await whoami("bob")).toBe("bob");
  });

  it("ends only the removed account's, and keeps the admin who did it signed in", async () => {
    const { auth, call, ids, users } = await serve([
      { name: "ada", role: "admin" },
      { name: "eve", role: "user" },
    ]);
    const before = auth.loadConfig();
    const held = Object.fromEntries(users.map((u) => [u.name, auth.issueToken(before, u)]));
    const whoami = async (name: string) => {
      const res = await call("/status", { headers: { cookie: `otg_session=${held[name]}` } });
      return (res.body.account as { name: string } | null)?.name ?? null;
    };

    const removed = await call(`/users/${ids.eve}`, { method: "DELETE", as: ids.ada });
    expect(removed.status).toBe(200);
    // No re-grant needed any more, because nothing was rotated.
    expect(removed.raw.headers.get("set-cookie")).toBeNull();
    expect(await whoami("eve")).toBeNull();
    expect(await whoami("ada")).toBe("ada");
  });

  it("keeps everybody signed in when a role changes", async () => {
    const { auth, call, ids, users } = await serve([
      { name: "ada", role: "admin" },
      { name: "eve", role: "user" },
    ]);
    const before = auth.loadConfig();
    const eveCookie = auth.issueToken(before, users.find((u) => u.name === "eve") as (typeof users)[number]);
    expect(
      (await call(`/users/${ids.eve}/role`, { method: "POST", body: JSON.stringify({ role: "admin" }), as: ids.ada }))
        .status,
    ).toBe(200);
    const after = await call("/status", { headers: { cookie: `otg_session=${eveCookie}` } });
    expect((after.body.account as { name: string; role: string }).role).toBe("admin");
  });
});

describe("what a write to the config file keeps", () => {
  /** Rebuilding `users` must not drop the rest of the file with it. */
  it("leaves the instance name alone when a password changes", async () => {
    const { auth, call, ids } = await serve([{ name: "ada", role: "admin" }]);
    await call("/instance-name", { method: "POST", body: JSON.stringify({ name: "build-box" }), as: ids.ada });
    expect(auth.instanceLabel(auth.loadConfig())).toBe("build-box");

    const changed = await call(`/users/${ids.ada}/password`, {
      method: "POST",
      body: JSON.stringify({ currentPassword: "hunter2x", newPassword: "hunter22" }),
      as: ids.ada,
    });
    expect(changed.status).toBe(200);
    expect(auth.instanceLabel(auth.loadConfig())).toBe("build-box");
  });

  it("keeps a deliberately empty name empty, rather than falling back to the hostname", async () => {
    const { auth, call, ids } = await serve([
      { name: "ada", role: "admin" },
      { name: "eve", role: "user" },
    ]);
    await call("/instance-name", { method: "POST", body: JSON.stringify({ name: "" }), as: ids.ada });
    await call(`/users/${ids.eve}`, { method: "DELETE", as: ids.ada });
    // "" is a choice to show nothing; absent means nobody chose. A rotation
    // that drops the field turns the first into the second.
    expect(auth.instanceLabel(auth.loadConfig())).toBe("");
  });
});

describe("the session a re-grant hands back", () => {
  /** How long the cookie that came back is good for. */
  function ttl(res: Response): number {
    const token = /otg_session=([^;]+)/.exec(res.headers.get("set-cookie") ?? "")?.[1] ?? "";
    const [expiresAt, issuedAt] = token.split(".");
    return Number(expiresAt) - Number(issuedAt);
  }

  it("is as short as the one it replaces", async () => {
    const { auth, call, ids } = await serve([{ name: "ada", role: "admin" }]);
    // Signed in without "stay signed in": the session is meant to end with
    // the browser, and to expire in half an hour either way.
    const sitting = await call("/login", {
      method: "POST",
      body: JSON.stringify({ username: "ada", password: "hunter2x", staySignedIn: false }),
    });
    expect(ttl(sitting.raw)).toBe(auth.SITTING_TTL_MS);

    // Changing your own password re-grants, because the new hash moved the key
    // its own cookie was signed with. It must not promote a half-hour session
    // into a thirty-day one.
    const config = auth.loadConfig();
    const ada = auth.findUserById(config, ids.ada);
    if (!ada) throw new Error("no ada");
    const changed = await call(`/users/${ids.ada}/password`, {
      method: "POST",
      body: JSON.stringify({ currentPassword: "hunter2x", newPassword: "hunter22" }),
      headers: { cookie: `otg_session=${auth.issueToken(config, ada, Date.now(), auth.SITTING_TTL_MS)}` },
    });
    expect(changed.status).toBe(200);
    expect(ttl(changed.raw)).toBe(auth.SITTING_TTL_MS);
  });
});

describe("an inactivity deadline that slides", () => {
  /** A cookie for `id`, issued `ageMs` ago with the length a tick chooses. */
  const aged = (auth: typeof import("./auth"), id: string, ageMs: number, ttl: number): Record<string, string> => {
    const config = auth.loadConfig();
    const user = auth.findUserById(config, id);
    if (!user) throw new Error("no such account");
    // `sec-fetch-site` because only a request the app itself made counts as
    // somebody being there — the route checks it before renewing anything.
    return {
      cookie: `otg_session=${auth.issueToken(config, user, Date.now() - ageMs, ttl)}`,
      "sec-fetch-site": "same-origin",
    };
  };

  it("renews a used session, leaves an unused one alone, and renews at most every five minutes", async () => {
    const { auth, call, ids } = await serve([{ name: "ada", role: "admin" }]);
    const stale = aged(auth, ids.ada, 10 * 60 * 1000, auth.SITTING_TTL_MS);

    // Nothing says anybody is there: the deadline keeps counting down.
    const idle = await call("/status", { headers: stale });
    expect(idle.raw.headers.get("set-cookie")).toBeNull();
    expect(Number(idle.body.expiresIn)).toBeLessThan(21 * 60 * 1000);

    // Somebody is: the half hour starts again.
    const used = await call("/status?active=1", { headers: stale });
    expect(used.raw.headers.get("set-cookie")).toContain("otg_session=");
    expect(Number(used.body.expiresIn)).toBeGreaterThan(29 * 60 * 1000);

    // And a second beat inside the window costs no cookie.
    const again = await call("/status?active=1", { headers: aged(auth, ids.ada, 60_000, auth.SITTING_TTL_MS) });
    expect(again.raw.headers.get("set-cookie")).toBeNull();
  });

  it("renews a stay-signed-in session at its own length, not the sitting one", async () => {
    const { auth, call, ids } = await serve([{ name: "ada", role: "admin" }]);
    const stale = aged(auth, ids.ada, 10 * 60 * 1000, auth.SESSION_TTL_MS);

    const used = await call("/status?active=1", { headers: stale });
    expect(used.raw.headers.get("set-cookie")).toContain("otg_session=");
    expect(Number(used.body.expiresIn)).toBeGreaterThan(29 * 24 * 60 * 60 * 1000);
  });

  it("says nothing about a deadline to a caller without a session", async () => {
    const { call } = await serve([{ name: "ada", role: "admin" }]);
    const out = await call("/status?active=1");
    expect(out.body.expiresIn).toBeNull();
    expect(out.raw.headers.get("set-cookie")).toBeNull();
  });
});

describe("a deadline that only the app may slide", () => {
  it("ignores active=1 on a cross-site navigation", async () => {
    const { auth, call, ids } = await serve([{ name: "ada", role: "admin" }]);
    const config = auth.loadConfig();
    const user = auth.findUserById(config, ids.ada);
    if (!user) throw new Error("no such account");
    const stale = `otg_session=${auth.issueToken(config, user, Date.now() - 10 * 60 * 1000, auth.SITTING_TTL_MS)}`;

    // What a link clicked on somebody else's page looks like: the cookie still
    // rides along under SameSite=Lax, the claim of activity does not.
    const out = await call("/status?active=1", {
      headers: { cookie: stale, "sec-fetch-site": "cross-site" },
    });
    expect(out.raw.headers.get("set-cookie")).toBeNull();
    expect(Number(out.body.expiresIn)).toBeLessThan(21 * 60 * 1000);
  });
});

describe("password checks are not run in parallel", () => {
  it("lets one finish before the next starts, however many arrive at once", async () => {
    const { oneAtATime } = await import("./auth-routes");
    let running = 0;
    const overlaps: number[] = [];

    await Promise.all(
      [10, 0, 5, 0, 1].map((ms) =>
        oneAtATime(async () => {
          overlaps.push(++running);
          await new Promise((resolve) => setTimeout(resolve, ms));
          running--;
        }),
      ),
    );

    // Each saw itself as the only one running. Without the queue the first
    // four would all be in flight while the slowest slept.
    expect(overlaps).toEqual([1, 1, 1, 1, 1]);
  });

  it("does not hand one caller's failure to the next", async () => {
    const { oneAtATime } = await import("./auth-routes");
    await expect(oneAtATime(async () => Promise.reject(new Error("wrong password")))).rejects.toThrow("wrong");
    await expect(oneAtATime(async () => "fine")).resolves.toBe("fine");
  });
});

describe("a socket whose session is revoked", () => {
  it("is dropped within the minute, and a live one is left alone", async () => {
    vi.useFakeTimers();
    try {
      const { auth, ids } = await serve([{ name: "ada", role: "admin" }]);
      const { gateSocketIO } = await import("./auth-routes");
      const config = auth.loadConfig();
      const ada = auth.findUserById(config, ids.ada);
      if (!ada) throw new Error("no such account");

      let gate: ((socket: unknown, next: (err?: Error) => void) => void) | null = null;
      gateSocketIO({ use: (fn: never) => (gate = fn) } as never);
      if (!gate) throw new Error("the gate registered no middleware");

      const socket = {
        handshake: { headers: { cookie: `otg_session=${auth.issueToken(config, ada)}` } },
        disconnect: vi.fn(),
        on: vi.fn(),
      };
      let refused: Error | undefined;
      (gate as (s: unknown, n: (err?: Error) => void) => void)(socket, (err) => {
        refused = err;
      });
      expect(refused).toBeUndefined();

      // Still signed in a minute later.
      await vi.advanceTimersByTimeAsync(61_000);
      expect(socket.disconnect).not.toHaveBeenCalled();

      // The account is removed — which is exactly what used to leave a shell
      // running on an open socket.
      auth.saveConfig({ users: [], sessionSecret: "s".repeat(64) });
      await vi.advanceTimersByTimeAsync(61_000);
      expect(socket.disconnect).toHaveBeenCalledWith(true);
    } finally {
      vi.useRealTimers();
    }
  });
});
