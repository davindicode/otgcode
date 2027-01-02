import { create } from "zustand";
import { deviceId } from "~/lib/deviceId";
import { hasSocket } from "~/lib/socket";
import { usePresenceStore } from "./presenceStore";

export type Role = "admin" | "user";

/**
 * Which kind of host the server runs on, for the handful of keys and commands
 * that differ by it. "linux" until the status call answers, which is the right
 * guess to draw on: it is what every other host is a variation of here.
 */
export type HostOs = "linux" | "wsl" | "macos" | "windows";

export interface Account {
  id: string;
  name: string;
  role: Role;
  createdAt: number;
  /** Only present in the admin listing: whether a device is connected now. */
  online?: boolean;
  onlineSince?: number | null;
}

interface AuthState {
  /** False until the first /api/auth/status response lands. */
  loaded: boolean;
  authenticated: boolean;
  /** The signed-in account, or null. */
  account: Account | null;
  /**
   * The OS user the server runs as — which every account's terminals run as
   * too, whatever its role. Shown so the two are never conflated.
   */
  osUser: string;
  /** The host it runs on, to tell two OTGCode tabs apart. */
  host: string;
  /** What it runs on — `hostOs` on the server says why this is here. */
  hostOs: HostOs;
  /** When this session began, if there is one that says. */
  since: number | null;
  /**
   * What this instance calls itself on the lock screen. Readable before
   * signing in — it is a label an admin chose, not the OS username that used
   * to be shown there. Empty means show nothing.
   */
  instanceName: string;
  /**
   * A live socket was already open when the session was invalidated, so the
   * page has to reload after unlocking to rebuild terminal state cleanly.
   */
  needsReload: boolean;

  /**
   * Re-read the session. `active` says a person has used this tab since the
   * last time it said so, which is what slides an inactivity deadline forward
   * — see `startActivityBeat`.
   */
  refresh: (active?: boolean) => Promise<void>;
  login: (username: string, password: string, staySignedIn: boolean) => Promise<string | null>;
  logout: () => Promise<void>;
  /**
   * Set an account's password. `currentPassword` is required for your own and
   * for another admin's; an admin setting a normal account's does not send one.
   * See `needsCurrentPassword` on the server, which decides it for real.
   */
  setPassword: (id: string, newPassword: string, currentPassword?: string) => Promise<string | null>;
  lock: () => void;
  /** Admin only: rename this instance. "" shows nothing on the lock screen. */
  setInstanceName: (name: string) => Promise<string | null>;

  // Admin only. Each resolves to an error message, or null on success.
  listUsers: () => Promise<{ users: Account[] } | { error: string }>;
  createUser: (username: string, password: string, role: Role) => Promise<string | null>;
  deleteUser: (id: string) => Promise<string | null>;
  setUserRole: (id: string, role: Role) => Promise<string | null>;
}

async function send(path: string, method: string, body?: unknown): Promise<string | null> {
  try {
    const res = await fetch(path, {
      method,
      headers: { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (res.ok) return null;
    const data = (await res.json().catch(() => null)) as { error?: string } | null;
    return data?.error || `Request failed (${res.status})`;
  } catch {
    return "Could not reach the server";
  }
}

const post = (path: string, body: unknown) => send(path, "POST", body);

/**
 * Lock when the session ends, rather than when something next asks the server.
 *
 * The socket authenticates once, at its handshake, so an expired session is
 * invisible to it: the app went on looking signed in, and the first thing to
 * notice was whichever request happened next — often a file being saved, which
 * is the worst moment to find out. The server says how long is left, so the
 * browser can be the one that notices on time.
 */
let expiryTimer: ReturnType<typeof setTimeout> | null = null;

/** `setTimeout` tops out near 25 days; a 30-day session is woken in hops. */
const MAX_HOP_MS = 60 * 60 * 1000;

function lockAt(deadline: number | null): void {
  if (expiryTimer) clearTimeout(expiryTimer);
  expiryTimer = null;
  if (deadline === null) return;
  const wait = Math.max(0, Math.min(deadline - Date.now(), MAX_HOP_MS));
  expiryTimer = setTimeout(() => {
    if (Date.now() >= deadline) useAuthStore.getState().lock();
    else lockAt(deadline);
  }, wait);
}

export const useAuthStore = create<AuthState>((set, get) => ({
  loaded: false,
  // Starts false, unlike the version of this that had an optional password: a
  // login is now always required, so assuming otherwise would flash the app
  // shell over APIs that are all going to answer 401.
  authenticated: false,
  account: null,
  osUser: "",
  hostOs: "linux",
  host: "",
  since: null,
  instanceName: "",
  needsReload: false,

  refresh: async (active = false) => {
    try {
      // The device id goes along so the server can tell this browser coming
      // back from a second device holding the session — the same distinction
      // the socket handshake makes.
      const res = await fetch(
        `/api/auth/status?deviceId=${encodeURIComponent(deviceId())}${active ? "&active=1" : ""}`,
      );
      const data = (await res.json()) as {
        authenticated: boolean;
        account?: Account | null;
        osUser?: string;
        hostOs?: HostOs;
        host?: string;
        since?: number | null;
        instanceName?: string;
        busySince?: number | null;
        expiresIn?: number | null;
      };
      set({
        loaded: true,
        authenticated: data.authenticated,
        account: data.account ?? null,
        osUser: data.osUser || "",
        hostOs: data.hostOs ?? "linux",
        host: data.host || "",
        since: typeof data.since === "number" ? data.since : null,
        instanceName: typeof data.instanceName === "string" ? data.instanceName : "",
      });

      // A duration, not a timestamp, so the two clocks never have to agree.
      lockAt(typeof data.expiresIn === "number" ? Date.now() + data.expiresIn : null);

      // Another device holding this account's session outranks everything else
      // on this screen. Only answered once signed in: before that the server
      // does not know which account to report on, and asking it by name would
      // tell a stranger which names exist. `displaced` is left alone — only
      // the socket that lost the session can resolve that one.
      const presence = usePresenceStore.getState();
      if (typeof data.busySince === "number") presence.setBusy(data.busySince);
      else if (presence.status === "busy") presence.clear();
    } catch {
      // The status endpoint is unreachable. Nothing here can be improved by
      // guessing: `loaded` goes true so the spinner stops, and whatever was
      // known about the session is left as it was. On a first load that means
      // the lock screen, which is the honest answer when a login is required
      // and we cannot tell whether there is one.
      set({ loaded: true });
    }
  },

  login: async (username, password, staySignedIn) => {
    const error = await post("/api/auth/login", { username, password, staySignedIn });
    if (error) return error;
    // Re-read rather than setting `authenticated` by hand: the session that
    // just started is the only thing that knows when it started, and which
    // account it belongs to.
    await get().refresh();
    return null;
  },

  logout: async () => {
    await post("/api/auth/logout", {});
    // Full reload: the terminal sockets and every panel's state belong to the
    // session that just ended.
    window.location.reload();
  },

  setPassword: async (id, newPassword, currentPassword) => {
    const error = await post(`/api/auth/users/${encodeURIComponent(id)}/password`, { currentPassword, newPassword });
    if (error) return error;
    // Only your own change hands back a new cookie, and only your own moves
    // what `since` should say. Re-reading either way costs one request and
    // keeps the caller from having to know which case it was in.
    await get().refresh();
    return null;
  },

  lock: () => {
    lockAt(null);
    if (!get().authenticated) return;
    set({ authenticated: false, needsReload: hasSocket() });
  },

  setInstanceName: async (name) => {
    const error = await post("/api/auth/instance-name", { name });
    if (error) return error;
    await get().refresh();
    return null;
  },

  listUsers: async () => {
    try {
      const res = await fetch("/api/auth/users");
      const data = (await res.json()) as { users?: Account[]; error?: string };
      if (!res.ok || !data.users) return { error: data.error || `Request failed (${res.status})` };
      return { users: data.users };
    } catch {
      return { error: "Could not reach the server" };
    }
  },

  createUser: (username, password, role) => post("/api/auth/users", { username, password, role }),

  // Signs out only the account that was removed: its cookie names an id the
  // server can no longer find. Nobody else's session is touched.
  deleteUser: (id) => send(`/api/auth/users/${encodeURIComponent(id)}`, "DELETE"),

  setUserRole: (id, role) => post(`/api/auth/users/${encodeURIComponent(id)}/role`, { role }),
}));
