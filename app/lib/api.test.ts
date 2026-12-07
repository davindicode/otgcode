import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { useAuthStore } from "~/stores/authStore";
import { watchForExpiredSession } from "./api";

/**
 * The watcher wraps `fetch` once per page, so the stub goes in first and the
 * watcher wraps that; each case then steers the stub rather than reinstalling.
 */
let status = 200;
/** Answer the login call differently from the rest, for the ordering cases. */
let loginStatus: number | null = null;
/** When set, a non-auth call waits on this before answering. */
let held: Promise<void> | null = null;
let installed: typeof window.fetch;

beforeAll(() => {
  window.fetch = (async (input: RequestInfo | URL) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (url.includes("/api/auth/login") && loginStatus !== null) {
      return new Response("{}", { status: loginStatus });
    }
    if (held) await held;
    return new Response(JSON.stringify({ error: "Authentication required" }), { status });
  }) as typeof fetch;
  watchForExpiredSession();
  installed = window.fetch;
});

afterEach(() => {
  status = 200;
  loginStatus = null;
  held = null;
  useAuthStore.setState({ authenticated: true });
});

const locked = () => !useAuthStore.getState().authenticated;

describe("watchForExpiredSession", () => {
  it("shows the lock screen when any API call reports an expired session", async () => {
    status = 401;
    await fetch("/api/files/list?dir=/tmp");
    expect(locked()).toBe(true);
  });

  it("leaves the response untouched, so callers are unaffected", async () => {
    status = 401;
    const res = await fetch("/api/files/list");
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "Authentication required" });
  });

  it("does not treat a refused password as an expired session", async () => {
    // /api/auth/login answers 401 for a wrong password, which is not this.
    status = 401;
    await fetch("/api/auth/login");
    expect(locked()).toBe(false);
  });

  it("ignores a 401 from somewhere that is not our own API", async () => {
    status = 401;
    await fetch("https://example.com/api/thing");
    expect(locked()).toBe(false);
  });

  it("ignores any other status", async () => {
    status = 403;
    await fetch("/api/files/list");
    expect(locked()).toBe(false);
  });

  it("ignores a 401 for a request issued before the session that is running now", async () => {
    // The workspace store queues writes and keeps them alive across a reload,
    // so one can leave under a session that has ended and be answered after a
    // different account has signed in. Its 401 means "there was no session
    // when this left", not "yours ended" — and it used to lock the screen on
    // a browser that had just signed in successfully.
    status = 401;
    let release = () => {};
    held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const stale = fetch("/api/workspace", { method: "POST" });

    loginStatus = 200;
    await fetch("/api/auth/login", { method: "POST" });
    release();
    await stale;

    expect(locked()).toBe(false);
  });

  it("still locks a late 401 when no new session started in between", async () => {
    // The same lateness, without the sign-in: this one does mean the session
    // ended, so the previous case must not be passing because of the wait.
    status = 401;
    let release = () => {};
    held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const late = fetch("/api/workspace", { method: "POST" });
    release();
    await late;

    expect(locked()).toBe(true);
  });

  it("wraps fetch only once, however many times it is called", () => {
    watchForExpiredSession();
    watchForExpiredSession();
    expect(window.fetch).toBe(installed);
  });
});
