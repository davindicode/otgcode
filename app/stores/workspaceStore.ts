import { create } from "zustand";
import {
  type CustomCommand,
  DEFAULT_EDITOR_FONT_SIZE,
  DEFAULT_FONT_SIZE,
  DEFAULT_SPLIT,
  MAX_SPLIT,
  MIN_SPLIT,
  type PaneCount,
  type SlashCommand,
  type Theme,
  type Workspace,
} from "~/lib/workspace.shared";
import { useAuthStore } from "~/stores/authStore";

/**
 * Mirrors the workspace file on the host. Layout and open tabs live there
 * rather than in browser storage, so a refresh, a reconnect, or opening the
 * tunnel on another device restores the same workspace.
 */
interface WorkspaceState {
  loaded: boolean;
  theme: Theme;
  fontSize: number;
  editorFontSize: number;
  customCommands: CustomCommand[];
  hiddenCommands: string[];
  customSlash: SlashCommand[];
  hiddenSlash: string[];
  /** How many panes the user asked for; a narrow screen still draws one. */
  panes: PaneCount;
  /** The left pane's share of the width, as a fraction between the clamps. */
  split: number;
  restored: Workspace | null;

  hydrate: () => Promise<void>;
  setTheme: (theme: Theme) => void;
  setFontSize: (size: number) => void;
  setEditorFontSize: (size: number) => void;
  setPanes: (panes: PaneCount) => void;
  setSplit: (split: number) => void;
  addCommand: (command: CustomCommand) => void;
  /** Remove a custom command, or hide a built-in one. */
  removeCommand: (label: string, isCustom: boolean) => void;
  restoreCommand: (label: string) => void;
  /** Slash commands are scoped per coding CLI: claude's set is not codex's. */
  addSlash: (command: SlashCommand) => void;
  removeSlash: (vendor: string, label: string, isCustom: boolean) => void;
  restoreSlash: (vendor: string, label: string) => void;
  /** Persist the current tab strip. */
  saveTabs: (patch: Pick<Workspace, "tabs" | "activeIds" | "focusedPane">) => void;
}

// Dragging a divider fires continuously; batch writes so the disk sees one.
const WRITE_DELAY_MS = 600;
let pending: Partial<Workspace> = {};
let timer: ReturnType<typeof setTimeout> | null = null;

/**
 * Where a write that failed waits for the next load.
 *
 * A session can lapse while the app still looks signed in — the socket stays
 * authenticated from its handshake, so nothing notices until a request answers
 * 401 — and the lock screen then forces a reload. Patches queued in that
 * window used to be cleared before the request and their failure swallowed, so
 * the tabs, split and theme from it were simply gone: hydrate read the copy on
 * the host, which had never received them.
 *
 * `sessionStorage` because the lifetime wanted is exactly this tab's: per tab,
 * survives the reload, emptied when the tab closes. It holds the account it
 * was written under, since the reload may be followed by somebody else signing
 * in on the same tab, and their workspace is not the place to replay it.
 */
const PENDING_KEY = "otg.workspace.pending";

function accountId(): string {
  return useAuthStore.getState().account?.id ?? "";
}

function stash(patch: Partial<Workspace>): void {
  try {
    sessionStorage.setItem(PENDING_KEY, JSON.stringify({ for: accountId(), patch }));
  } catch {
    // Private mode or a full quota: the in-memory copy is still there, and a
    // later write in this tab still carries it.
  }
}

/** Reads the stash and clears it: a patch is replayed once or not at all. */
function takeStash(): Partial<Workspace> {
  try {
    const raw = sessionStorage.getItem(PENDING_KEY);
    sessionStorage.removeItem(PENDING_KEY);
    if (!raw) return {};
    const held = JSON.parse(raw) as { for?: string; patch?: Partial<Workspace> };
    if (held.for !== accountId()) return {};
    return held.patch ?? {};
  } catch {
    return {};
  }
}

/** Hold on to a write that did not land, without losing a newer one. */
function keep(body: Partial<Workspace>): void {
  // Anything queued since the request went out describes a later state, so it
  // wins over the same key in the one coming back.
  pending = { ...body, ...pending };
  stash(pending);
}

function queue(patch: Partial<Workspace>) {
  pending = { ...pending, ...patch };
  if (timer) clearTimeout(timer);
  timer = setTimeout(flush, WRITE_DELAY_MS);
}

function flush() {
  if (timer) {
    clearTimeout(timer);
    timer = null;
  }
  const body = pending;
  pending = {};
  if (Object.keys(body).length === 0) return;
  fetch("/api/workspace", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    // Survives the request outliving the page on a refresh or tab close.
    keepalive: true,
  })
    .then((res) => {
      // A failed write must not disturb the UI — but it must not be silently
      // discarded either, which is what `keep` is for.
      if (!res.ok) keep(body);
    })
    .catch(() => keep(body));
}

if (typeof window !== "undefined") {
  // Don't lose the last drag or tab change on the way out.
  window.addEventListener("pagehide", flush);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") flush();
  });
}

// Matches the .theme-transition duration in app.css.
const THEME_FADE_MS = 260;
let fadeTimer: ReturnType<typeof setTimeout> | null = null;

/**
 * Swap the theme behind a short cross-fade. The transition class only lives
 * for the length of the swap — leaving it on would delay every hover and
 * active state in the app by the same amount.
 */
function applyTheme(theme: Theme): void {
  const root = document.documentElement;
  root.classList.add("theme-transition");
  root.classList.toggle("light", theme === "light");
  root.classList.toggle("dark", theme === "dark");

  // Re-toggling mid-fade restarts the window rather than cutting it short.
  if (fadeTimer) clearTimeout(fadeTimer);
  fadeTimer = setTimeout(() => {
    root.classList.remove("theme-transition");
    fadeTimer = null;
  }, THEME_FADE_MS);
}

export const useWorkspaceStore = create<WorkspaceState>((set, get) => ({
  loaded: false,
  theme: "dark",
  fontSize: DEFAULT_FONT_SIZE,
  editorFontSize: DEFAULT_EDITOR_FONT_SIZE,
  customCommands: [],
  hiddenCommands: [],
  customSlash: [],
  hiddenSlash: [],
  panes: 1,
  split: DEFAULT_SPLIT,
  restored: null,

  hydrate: async () => {
    // What the last load of this tab could not save, applied over the host's
    // copy and written back — see PENDING_KEY.
    const unsaved = takeStash();
    try {
      const res = await fetch("/api/workspace");
      if (!res.ok) throw new Error("unavailable");
      const data = { ...((await res.json()) as Workspace), ...unsaved };
      set({
        loaded: true,
        theme: data.theme,
        fontSize: data.fontSize,
        editorFontSize: data.editorFontSize,
        customCommands: data.customCommands,
        hiddenCommands: data.hiddenCommands,
        customSlash: data.customSlash,
        hiddenSlash: data.hiddenSlash,
        panes: data.panes,
        split: data.split,
        restored: data,
      });
      if (Object.keys(unsaved).length > 0) queue(unsaved);
    } catch {
      set({ loaded: true });
      // The host is unreachable, not uninterested: keep the patch for the load
      // after this one rather than spending it here.
      if (Object.keys(unsaved).length > 0) keep(unsaved);
    }
  },

  setTheme: (theme) => {
    set({ theme });
    applyTheme(theme);
    queue({ theme });
  },

  setFontSize: (size) => {
    set({ fontSize: size });
    queue({ fontSize: size });
  },

  setEditorFontSize: (size) => {
    set({ editorFontSize: size });
    queue({ editorFontSize: size });
  },

  setPanes: (panes) => {
    set({ panes });
    queue({ panes });
  },

  setSplit: (split) => {
    const clamped = Math.min(MAX_SPLIT, Math.max(MIN_SPLIT, split));
    set({ split: clamped });
    queue({ split: clamped });
  },

  addCommand: (command) => {
    const customCommands = [...get().customCommands.filter((c) => c.label !== command.label), command];
    set({ customCommands });
    queue({ customCommands });
  },

  removeCommand: (label, isCustom) => {
    if (isCustom) {
      const customCommands = get().customCommands.filter((c) => c.label !== label);
      set({ customCommands });
      queue({ customCommands });
      return;
    }
    if (get().hiddenCommands.includes(label)) return;
    const hiddenCommands = [...get().hiddenCommands, label];
    set({ hiddenCommands });
    queue({ hiddenCommands });
  },

  restoreCommand: (label) => {
    const hiddenCommands = get().hiddenCommands.filter((l) => l !== label);
    set({ hiddenCommands });
    queue({ hiddenCommands });
  },

  addSlash: (command) => {
    const customSlash = [
      ...get().customSlash.filter((c) => !(c.vendor === command.vendor && c.label === command.label)),
      command,
    ];
    set({ customSlash });
    queue({ customSlash });
  },

  removeSlash: (vendor, label, isCustom) => {
    if (isCustom) {
      const customSlash = get().customSlash.filter((c) => !(c.vendor === vendor && c.label === label));
      set({ customSlash });
      queue({ customSlash });
      return;
    }
    const key = `${vendor}:${label}`;
    if (get().hiddenSlash.includes(key)) return;
    const hiddenSlash = [...get().hiddenSlash, key];
    set({ hiddenSlash });
    queue({ hiddenSlash });
  },

  restoreSlash: (vendor, label) => {
    const key = `${vendor}:${label}`;
    const hiddenSlash = get().hiddenSlash.filter((k) => k !== key);
    set({ hiddenSlash });
    queue({ hiddenSlash });
  },

  saveTabs: (patch) => queue(patch),
}));
