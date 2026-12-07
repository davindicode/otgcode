import { useAuthStore } from "~/stores/authStore";

/** Same-origin API path for whatever `fetch` was handed, or "" if it isn't one. */
function apiPath(input: RequestInfo | URL): string {
  const raw = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  try {
    const url = new URL(raw, window.location.origin);
    return url.origin === window.location.origin ? url.pathname : "";
  } catch {
    return "";
  }
}

let watching = false;

/**
 * Which session a request was issued under.
 *
 * A 401 only means "your session ended" for the session that made the
 * request. One issued before a sign-in — a queued workspace write, a poll
 * still in flight — answers 401 because there was no session yet, and that
 * answer can arrive after the new session has started. It then locked a
 * browser that had just signed in successfully, which is reproducible: sign
 * out and back in on a browser that had the app open.
 *
 * Counted here rather than announced by the login call site, because this is
 * already the one place that watches every response: a session beginning and
 * a session ending are the same question asked of the same traffic.
 */
let sessionEpoch = 0;

/**
 * Shows the lock screen when the session expires, wherever that is noticed.
 *
 * The socket stays authenticated from its handshake, so an expiry is only ever
 * visible to HTTP — and it used to surface as a toast reading "Authentication
 * required" in the middle of an app that still looked signed in. The session
 * can lapse between any two requests, from any of the twenty-odd places that
 * make them, and a call site added later would forget to handle it. So this
 * watches responses once, centrally, instead.
 *
 * The response is passed through untouched, so no caller behaves differently.
 * `/api/auth/` is exempt: a refused password is a 401 that means "wrong
 * password", not "your session ended".
 */
export function watchForExpiredSession(): void {
  if (watching || typeof window === "undefined") return;
  watching = true;

  const original = window.fetch.bind(window);
  window.fetch = async (input, init) => {
    const issuedUnder = sessionEpoch;
    const response = await original(input, init);
    const path = apiPath(input);
    if (response.ok && path === "/api/auth/login") sessionEpoch++;
    if (response.status === 401 && issuedUnder === sessionEpoch) {
      if (path.startsWith("/api/") && !path.startsWith("/api/auth/")) {
        useAuthStore.getState().lock();
      }
    }
    return response;
  };
}

/**
 * POST JSON to one of our own API routes, throwing the server's own message.
 *
 * Every route answers a failure with `{ error }` — but a failure that never
 * reached the route (a 405, an SSR crash, a proxy refusing the body) answers
 * with HTML and no `error` field at all. Checking only `data.error`, which
 * every call site used to do by hand, read those as success.
 */
export async function apiPost<T = unknown>(path: string, body: unknown): Promise<T> {
  const res = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data: unknown = await res.json().catch(() => null);
  const error = data && typeof data === "object" && "error" in data ? String((data as { error: unknown }).error) : "";
  if (error) throw new Error(error);
  if (!res.ok) throw new Error(`Request failed (${res.status})`);
  return data as T;
}
