import { useEffect, useRef, useState } from "react";
import { elapsed, signedInAt } from "~/lib/format";
import { useAuthStore } from "~/stores/authStore";
import ChangePasswordDialog from "./ChangePasswordDialog";

function Row({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-1">
      <span className="shrink-0 text-[11px] text-ink-faint">{label}</span>
      <span className="min-w-0 truncate text-right text-[11px] text-ink">{value}</span>
    </div>
  );
}

/**
 * Who you are on the host, and how to stop being signed in.
 *
 * Split out of Settings, which is for how the app behaves. Signing out is not
 * a preference — it ends the thing you are doing — and the shell runs as a
 * particular user, which is worth being able to check without opening a
 * settings page to find it.
 *
 * Your own password is here for the same reason, and because this is the one
 * place every account has — AccountsPanel is the admin's list of other people.
 */
export default function AccountPopup({ onClose }: { onClose: () => void }) {
  const account = useAuthStore((s) => s.account);
  const osUser = useAuthStore((s) => s.osUser);
  const host = useAuthStore((s) => s.host);
  const since = useAuthStore((s) => s.since);
  const logout = useAuthStore((s) => s.logout);
  const [changing, setChanging] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);

  // So the elapsed time is right the whole time the popup is open, rather than
  // frozen at whatever it was when it opened.
  const [, tick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => tick((n) => n + 1), 30000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // The dialog portals out of this panel and closes on Escape itself, so
      // handling it here too would shut both with one press.
      if (e.key === "Escape" && !changing) onClose();
    };
    const onDown = (e: MouseEvent) => {
      if (changing) return;
      const target = e.target as Element | null;
      if (target?.closest("[data-header-panel-trigger]")) return;
      if (panelRef.current && !panelRef.current.contains(target as Node)) onClose();
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("mousedown", onDown);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("mousedown", onDown);
    };
  }, [onClose, changing]);

  return (
    <div
      ref={panelRef}
      role="dialog"
      aria-label="Account"
      className="glass absolute right-2 top-8 z-50 w-64 max-w-[calc(100vw-1rem)] overflow-hidden rounded-panel"
    >
      <div className="flex items-center justify-between border-b border-line px-3 py-2">
        <span className="text-xs font-medium text-ink-muted">Account</span>
        <button onClick={onClose} className="text-ink-faint transition-colors hover:text-ink" aria-label="Close">
          <svg className="h-3.5 w-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
          </svg>
        </button>
      </div>

      <div className="px-3 py-2">
        <Row
          label="Signed in as"
          value={
            <span className="font-mono">
              {account?.name || "unknown"}
              {account?.role === "admin" && <span className="ml-1 text-blue-400">admin</span>}
            </span>
          }
        />
        {/* The two are different things and used to be one row. An account is
            who you signed in as; the OS user is who your shell runs as, and
            every account shares that one. */}
        <Row label="Shell runs as" value={<span className="font-mono">{osUser || "unknown"}</span>} />
        {host && <Row label="Host" value={<span className="font-mono">{host}</span>} />}
        {/* Two rows: the one line both facts used to share ran past the right
            edge of a 256px panel and truncated. The accounts list, which has a
            whole line for it, still carries them together. */}
        {since !== null && (
          <>
            <Row label="Signed in since" value={signedInAt(since)} />
            <Row label="Online for" value={elapsed(Date.now() - since)} />
          </>
        )}
      </div>

      <div className="space-y-1.5 border-t border-line px-3 py-2">
        <button
          type="button"
          onClick={logout}
          className="relief w-full rounded-control px-2.5 py-1.5 text-xs text-ink-muted transition-colors hover:text-ink"
        >
          Sign out
        </button>
        {account && (
          <button
            type="button"
            onClick={() => setChanging(true)}
            className="relief w-full rounded-control px-2.5 py-1.5 text-xs text-ink-muted transition-colors hover:text-ink"
          >
            Change password
          </button>
        )}
      </div>

      {changing && account && <ChangePasswordDialog target={account} mine onClose={() => setChanging(false)} />}
    </div>
  );
}
