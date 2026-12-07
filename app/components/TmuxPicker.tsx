import { useCallback, useEffect, useRef, useState } from "react";
import { apiPost } from "~/lib/api";
import { errorMessage } from "~/lib/errors";
import { useTabsStore } from "~/stores/tabsStore";
import { useToastStore } from "~/stores/toastStore";
import ConfirmDialog from "./ConfirmDialog";

interface TmuxSession {
  name: string;
  windows: number;
  attached: boolean;
  /** tmux's own id, carried into the tab so a rename cannot lose it. */
  id?: string;
}

/**
 * What the server has said, if it has said anything yet.
 *
 * One value with the question in it, because the absent `version` that means
 * "no tmux on this host" and the absent one that means "nobody has asked yet"
 * used to be the same `null`. The absent-tmux branch is tested first, so for
 * as long as the listing took the popup said tmux was not installed — the
 * loading branch under it could not be reached. A failed request is its own
 * answer too: it is not news about tmux.
 */
type Listing =
  | { state: "loading" }
  | { state: "failed"; message?: string }
  | { state: "ready"; sessions: TmuxSession[]; version: string | null };

/**
 * Picks the tmux session a new tab attaches to.
 *
 * Shown before the tab exists, because a tmux tab *is* its session: it spawns
 * tmux rather than a shell, so a reconnect re-attaches instead of dropping you
 * into a bare shell outside it.
 */
export default function TmuxPicker({ onClose }: { onClose: () => void }) {
  const openTmux = useTabsStore((s) => s.openTmux);
  const syncTmuxNames = useTabsStore((s) => s.syncTmuxNames);
  const closeTmuxTabs = useTabsStore((s) => s.closeTmuxTabs);
  const showToast = useToastStore((s) => s.show);

  const [listing, setListing] = useState<Listing>({ state: "loading" });
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  /** The session whose X was tapped. Killing one ends its processes for good. */
  const [killing, setKilling] = useState<string | null>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    // A tab whose session was renamed from inside tmux still holds the old
    // name, and attaching by that name would open a second tab for a session
    // already on screen. Reconcile before listing.
    await syncTmuxNames();
    try {
      const res = await fetch("/api/tmux/sessions");
      const data = (await res.json()) as { sessions?: TmuxSession[]; version: string | null; error?: string };
      // An empty host answers with no sessions; a host we could not read
      // answers with an error, and the two must not look the same here.
      if (data.error || !data.sessions) setListing({ state: "failed", message: data.error });
      else setListing({ state: "ready", sessions: data.sessions, version: data.version });
    } catch {
      setListing({ state: "failed" });
    }
    // Not back to `loading` on the way in: a re-list after a kill keeps the
    // sessions on screen until the new ones arrive, and `busy` holds the taps.
  }, [syncTmuxNames]);

  useEffect(() => {
    load();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [load, onClose]);

  const attach = (session: string, tmuxSessionId?: string) => {
    openTmux(session, { tmuxSessionId });
    onClose();
  };

  const create = () => {
    const trimmed = name.trim();
    if (!trimmed) return;
    // `tmux new -A` creates the session if it doesn't exist, so attaching is
    // the only operation this needs.
    attach(trimmed);
  };

  const kill = async (session: string) => {
    setBusy(true);
    try {
      try {
        await apiPost("/api/tmux/sessions", { op: "kill", name: session });
      } catch (err: unknown) {
        showToast(errorMessage(err, "Could not kill the session"));
        return;
      }
      // The session is gone, so any tab attached to it has nothing to show.
      closeTmuxTabs(session);
      await load();
    } finally {
      setBusy(false);
    }
  };

  const valid = /^[\w.@-]{1,64}$/.test(name.trim());

  return (
    <>
      {/* Beside the scrim, not inside it.

          A React event bubbles up the component tree, not the DOM, so a portal
          does not take the dialog out of the handler below: mousedown on Kill
          reached it, the target was not in `panelRef` — the dialog renders into
          `document.body` — and the picker unmounted, taking the portal with it
          before the click on Kill could land. The session was never asked to
          die, and nothing said so. As a sibling there is no handler above it to
          reach. */}
      {killing && (
        <ConfirmDialog
          title={`Kill ${killing}?`}
          body="Every window and process in the session ends. This cannot be undone, and any tab attached to it closes."
          confirmLabel="Kill session"
          danger
          onConfirm={() => {
            const name = killing;
            setKilling(null);
            kill(name);
          }}
          onCancel={() => setKilling(null)}
        />
      )}
      <div
        className="scrim fixed inset-0 z-[160] flex items-center justify-center px-4"
        onMouseDown={(e) => {
          if (!panelRef.current?.contains(e.target as Node)) onClose();
        }}
      >
        <div
          ref={panelRef}
          role="dialog"
          aria-label="Attach to a tmux session"
          className="glass flex max-h-[min(26rem,calc(100vh-4rem))] w-full max-w-xs flex-col overflow-hidden rounded-panel"
        >
          <div className="flex shrink-0 items-center justify-between border-b border-line px-3 py-2">
            <span className="text-xs font-medium text-ink-muted">
              tmux session
              {listing.state === "ready" && listing.version && (
                <span className="ml-1 font-mono text-[10px] text-ink-ghost">v{listing.version}</span>
              )}
            </span>
            <button onClick={onClose} className="text-ink-faint transition-colors hover:text-ink" aria-label="Close">
              <svg className="h-3.5 w-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto p-3">
            {listing.state === "loading" ? (
              <div className="flex items-center justify-center py-4">
                <span className="spinner spinner-sm" aria-hidden="true" />
              </div>
            ) : listing.state === "failed" ? (
              <p className="text-[11px] text-yellow-400">
                {listing.message || "Could not list tmux sessions."} Close this and try again.
              </p>
            ) : listing.version === null ? (
              <p className="text-[11px] text-yellow-400">tmux is not installed. Install it via your package manager.</p>
            ) : listing.sessions.length === 0 ? (
              <p className="text-[11px] text-ink-faint">No sessions yet. Name one below to start it.</p>
            ) : (
              <div className="flex flex-wrap gap-1">
                {listing.sessions.map((s) => (
                  <span key={s.name} className="relief flex items-center rounded-control">
                    <button
                      onClick={() => attach(s.name, s.id)}
                      disabled={busy}
                      title={`Attach to ${s.name}`}
                      className="py-0.5 pl-2 pr-1 text-[11px] text-ink-muted hover:text-ink"
                    >
                      <span className="font-medium">{s.name}</span>
                      <span className="ml-1.5 text-ink-faint">{s.windows}w</span>
                      {s.attached && <span className="ml-1 text-green-400">•</span>}
                    </button>
                    <button
                      onClick={() => setKilling(s.name)}
                      disabled={busy}
                      className="py-0.5 pl-0.5 pr-1.5 text-ink-ghost transition-colors hover:text-red-400"
                      title={`Kill ${s.name} and close its tab`}
                      aria-label={`Kill session ${s.name}`}
                    >
                      <svg className="h-3 w-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                      </svg>
                    </button>
                  </span>
                ))}
              </div>
            )}
          </div>

          {/* Hidden only once tmux is known to be missing: while the listing is
            still out, a name typed into it is a session `tmux new -A` can make
            — and a footer that appears late moves everything above it. */}
          {!(listing.state === "ready" && listing.version === null) && (
            <div className="flex shrink-0 items-center gap-2 border-t border-line px-3 py-2">
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && valid && create()}
                placeholder="New session name…"
                className="field min-w-0 flex-1 px-2 py-1 text-[11px]"
              />
              <button
                onClick={create}
                disabled={!valid || busy}
                className="relief-accent shrink-0 rounded-control px-2 py-1 text-[11px] text-white disabled:bg-control disabled:text-ink-faint"
              >
                Create
              </button>
            </div>
          )}
        </div>
      </div>
    </>
  );
}
