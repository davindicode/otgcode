import { useEffect, useRef, useState } from "react";
import { MAX_FONT_SIZE, MIN_FONT_SIZE } from "~/lib/constants";
import { useSplitRoom } from "~/lib/useSplitRoom";
import type { PaneCount } from "~/lib/workspace.shared";
import { useAuthStore } from "~/stores/authStore";
import { type PaneIndex, useTabsStore } from "~/stores/tabsStore";
import { useTerminalStore } from "~/stores/terminalStore";
import { useToastStore } from "~/stores/toastStore";
import { useWorkspaceStore } from "~/stores/workspaceStore";
import AccountsPanel from "./AccountsPanel";
import HostPanel from "./HostPanel";

/** `description` is for a section whose controls need one. Most do not. */
function Section({ title, description, children }: { title: string; description?: string; children: React.ReactNode }) {
  return (
    <div className="px-3 py-3">
      <h3 className="text-xs font-medium text-ink-muted">{title}</h3>
      {description && <p className="mt-0.5 text-[11px] leading-relaxed text-ink-faint">{description}</p>}
      <div className="mt-3">{children}</div>
    </div>
  );
}

function FontRow({ label, value, onChange }: { label: string; value: number; onChange: (n: number) => void }) {
  const step = (delta: number) => onChange(Math.min(MAX_FONT_SIZE, Math.max(MIN_FONT_SIZE, value + delta)));
  const button = (delta: number, symbol: string, aria: string) => (
    <button
      type="button"
      onClick={() => step(delta)}
      disabled={delta < 0 ? value <= MIN_FONT_SIZE : value >= MAX_FONT_SIZE}
      aria-label={aria}
      className="relief rounded-control px-2 py-0.5 text-xs text-ink-muted hover:text-ink"
    >
      {symbol}
    </button>
  );
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="text-[11px] text-ink-dim">{label}</span>
      <div className="flex items-center gap-1">
        {button(-1, "\u2212", `Decrease ${label}`)}
        <span className="w-7 text-center text-xs tabular-nums text-ink">{value}</span>
        {button(1, "+", `Increase ${label}`)}
      </div>
    </div>
  );
}

/** Display preferences. Saved to the workspace file the moment they change. */
function Appearance() {
  const theme = useWorkspaceStore((s) => s.theme);
  const setTheme = useWorkspaceStore((s) => s.setTheme);
  const fontSize = useTerminalStore((s) => s.fontSize);
  const setFontSize = useTerminalStore((s) => s.setFontSize);
  const editorFontSize = useWorkspaceStore((s) => s.editorFontSize);
  const setEditorFontSize = useWorkspaceStore((s) => s.setEditorFontSize);

  const themeButton = (value: "dark" | "light", label: string, icon: React.ReactNode) => (
    <button
      type="button"
      onClick={() => setTheme(value)}
      aria-pressed={theme === value}
      className={`flex flex-1 items-center justify-center gap-1.5 rounded-control px-2 py-1.5 text-xs font-medium transition-colors ${
        theme === value ? "bg-hover text-ink" : "text-ink-dim hover:text-ink"
      }`}
    >
      {icon}
      {label}
    </button>
  );

  return (
    <div className="space-y-3">
      <div className="flex gap-1 rounded-control border border-line bg-raised p-1">
        {themeButton(
          "dark",
          "Dark",
          <svg className="h-3.5 w-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}>
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              d="M20.354 15.354A9 9 0 018.646 3.646 9.003 9.003 0 0012 21a9.003 9.003 0 008.354-5.646z"
            />
          </svg>,
        )}
        {themeButton(
          "light",
          "Light",
          <svg className="h-3.5 w-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}>
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              d="M12 3v1m0 16v1m9-9h-1M4 12H3m15.364 6.364l-.707-.707M6.343 6.343l-.707-.707m12.728 0l-.707.707M6.343 17.657l-.707.707M16 12a4 4 0 11-8 0 4 4 0 018 0z"
            />
          </svg>,
        )}
      </div>

      <FontRow label="Terminal font size" value={fontSize} onChange={setFontSize} />
      <FontRow label="Editor font size" value={editorFontSize} onChange={setEditorFontSize} />

      <Layout />
      <InstanceNameRow />
    </div>
  );
}

/**
 * One pane or two side by side, and — when there is only room to draw one of
 * the two — which of them is on screen.
 *
 * Neither switch asks first. Collapsing the split gathers both panes' tabs
 * into the one that is left rather than closing any of them, so there is
 * nothing to lose and nothing to warn about; splitting again starts them all
 * on the left, which a drag puts right.
 *
 * Split is offered on a phone too, where it cannot be drawn. Not because two
 * columns would be any use there, but because the state is reachable anyway:
 * set the split on a laptop and the same workspace opens on the phone already
 * in it. One control that always behaves the same way beats a control that is
 * there on one device and missing on another.
 */
function Layout() {
  const panes = useWorkspaceStore((s) => s.panes);
  const setPanes = useWorkspaceStore((s) => s.setPanes);
  const hasRoom = useSplitRoom();
  const focusedPane = useTabsStore((s) => s.focusedPane);
  const focusPane = useTabsStore((s) => s.focusPane);
  const pick = <T,>(value: T, current: T, onPick: (v: T) => void, label: string) => (
    <button
      type="button"
      onClick={() => onPick(value)}
      aria-pressed={current === value}
      className={`rounded-control px-2.5 py-0.5 text-xs transition-colors ${
        current === value ? "bg-hover text-ink" : "text-ink-dim hover:text-ink"
      }`}
    >
      {label}
    </button>
  );

  const row = (label: string, controls: React.ReactNode) => (
    <div className="flex items-center justify-between gap-3">
      <span className="text-[11px] text-ink-dim">{label}</span>
      <div className="flex items-center gap-1 rounded-control border border-line bg-raised p-0.5">{controls}</div>
    </div>
  );

  return (
    <>
      {row(
        "Panes",
        <>
          {pick(1 as PaneCount, panes, setPanes, "Single")}
          {pick(2 as PaneCount, panes, setPanes, "Split")}
        </>,
      )}
      {/* Only when the split is wanted but cannot be drawn: with both panes on
          screen there is nothing to choose, and with one pane there is no
          other pane to choose between. */}
      {panes === 2 &&
        !hasRoom &&
        row(
          "Showing",
          <>
            {pick(0 as PaneIndex, focusedPane, focusPane, "Left")}
            {pick(1 as PaneIndex, focusedPane, focusPane, "Right")}
          </>,
        )}
    </>
  );
}

/**
 * What this instance calls itself on the lock screen.
 *
 * Admin only, because everyone who opens the URL sees it — rendered as nothing
 * for anyone else rather than shown disabled. One row in Appearance: it is a
 * label, and it had a section, a description, a hint about the hostname and a
 * hint about emptiness, for a field whose whole behaviour is visible the
 * moment you clear it.
 */
function InstanceNameRow() {
  const account = useAuthStore((s) => s.account);
  const instanceName = useAuthStore((s) => s.instanceName);
  const setInstanceName = useAuthStore((s) => s.setInstanceName);
  const showToast = useToastStore((s) => s.show);

  const [draft, setDraft] = useState(instanceName);
  const [busy, setBusy] = useState(false);

  // The field follows the server until it is edited, so opening Settings after
  // somebody else renamed it does not show a stale value.
  useEffect(() => {
    setDraft(instanceName);
  }, [instanceName]);

  if (account?.role !== "admin") return null;

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || draft === instanceName) return;
    setBusy(true);
    const message = await setInstanceName(draft.trim());
    setBusy(false);
    if (message) {
      showToast(message, "error");
      return;
    }
    showToast(draft.trim() ? `Now called "${draft.trim()}"` : "Name cleared", "info");
  };

  return (
    <div>
      <form onSubmit={save} className="flex items-center justify-between gap-2">
        <span className="shrink-0 text-[11px] text-ink-dim">Instance name</span>
        <input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          maxLength={40}
          placeholder="Show nothing"
          disabled={busy}
          className="field min-w-0 flex-1 px-2 py-0.5 text-[11px]"
          aria-label="Instance name"
        />
        <button
          type="submit"
          disabled={busy || draft === instanceName}
          className="relief shrink-0 rounded-control px-2 py-0.5 text-[11px] text-ink-muted transition-colors hover:text-ink disabled:opacity-40"
        >
          Save
        </button>
      </form>
      <p className="mt-1 text-[10px] text-ink-ghost">Shown on the lock screen, before sign-in.</p>
    </div>
  );
}

/**
 * Whether a popup opened from inside this panel is on screen.
 *
 * It portals into `document.body` — see Dialog — so every mousedown and
 * Escape in it is "outside" this panel, which closed Settings and unmounted
 * the popup before the click it was submitting with could land. The popup
 * marks its scrim; the two dismissals below stand down while it is there.
 */
const popupOpen = (): boolean => !!document.querySelector("[data-modal]");

export default function SettingsModal({ onClose }: { onClose: () => void }) {
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !popupOpen()) onClose();
    };
    document.addEventListener("keydown", handler);
    return () => document.removeEventListener("keydown", handler);
  }, [onClose]);

  // Anchored under the cog rather than a centred overlay, so the trigger stays
  // visible and highlighted while the panel is open (and stays clickable to
  // toggle it back off).
  useEffect(() => {
    const handler = (e: MouseEvent) => {
      const target = e.target as Element | null;
      if (target?.closest("[data-header-panel-trigger]")) return;
      if (popupOpen()) return;
      if (panelRef.current && !panelRef.current.contains(target as Node)) onClose();
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, [onClose]);

  return (
    <div
      ref={panelRef}
      role="dialog"
      aria-label="Settings"
      className="absolute right-2 top-8 z-50 flex max-h-[min(26rem,calc(100vh-4rem))] w-80 max-w-[calc(100vw-1rem)] flex-col overflow-hidden glass rounded-panel"
    >
      <div className="flex shrink-0 items-center justify-between border-b border-line px-3 py-2">
        <span className="text-xs font-medium text-ink-muted">Settings</span>
        <button onClick={onClose} className="text-ink-faint transition-colors hover:text-ink" aria-label="Close">
          <svg className="h-3.5 w-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
          </svg>
        </button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto divide-y divide-line/60">
        <Section title="Appearance">
          <Appearance />
        </Section>

        <AccountsPanel />

        {/* Last, so the two buttons that act on the host rather than on your
            own session are at the bottom and behind an admin check. */}
        <HostPanel />
      </div>
    </div>
  );
}
