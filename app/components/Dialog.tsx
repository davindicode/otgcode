import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";

/**
 * A short form in a popup: a password to set, an account to add.
 *
 * ConfirmDialog is for a yes/no about something already named. This is for the
 * ones that need typing, and it exists because the alternative kept being a
 * form unfolding inside Settings — which pushes everything below it down the
 * panel as you type, and leaves the list you came to read somewhere else.
 *
 * Through a portal into `document.body`, like ConfirmDialog, for two reasons.
 * `.glass` carries `backdrop-filter`, which makes a containing block for a
 * fixed-position child: nested, this centred itself inside the 20rem settings
 * panel and was clipped by its `overflow-hidden` rather than covering the
 * screen. And a panel that closes on an outside mousedown counts its own
 * nested overlay as inside itself, so Escape and a tap on the scrim would
 * close both at once.
 *
 * The scrim is marked `data-modal` so such a panel can tell this is open and
 * leave its own dismissal alone. See SettingsModal.
 */
export default function Dialog({
  title,
  note,
  submitLabel,
  busy,
  canSubmit = true,
  error,
  onSubmit,
  onCancel,
  children,
}: {
  title: string;
  /** What submitting costs. Left out where the title says it all. */
  note?: string;
  submitLabel: string;
  busy?: boolean;
  canSubmit?: boolean;
  /** Shown above the buttons. Toasts are fine too; this is for a field-level no. */
  error?: string | null;
  onSubmit: () => void;
  onCancel: () => void;
  children: React.ReactNode;
}) {
  const formRef = useRef<HTMLFormElement>(null);

  useEffect(() => {
    // Not while a request is out: cancelling then would leave the caller
    // waiting on a result nobody is going to read.
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy) onCancel();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [busy, onCancel]);

  return createPortal(
    <div
      data-modal
      className="scrim fixed inset-0 z-[200] flex items-center justify-center px-4"
      onMouseDown={(e) => {
        if (!busy && !formRef.current?.contains(e.target as Node)) onCancel();
      }}
    >
      <form
        ref={formRef}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="glass w-full max-w-xs rounded-panel p-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (!busy && canSubmit) onSubmit();
        }}
      >
        <h2 className="text-sm font-medium text-ink">{title}</h2>
        {note && <p className="mt-1.5 text-[11px] leading-relaxed text-ink-faint">{note}</p>}

        <div className="mt-3 space-y-2">{children}</div>

        {error && (
          <p role="alert" className="mt-2 text-[11px] text-red-400">
            {error}
          </p>
        )}

        <div className="mt-4 flex items-center gap-2">
          <button
            type="submit"
            disabled={busy || !canSubmit}
            className="relief-accent flex items-center gap-1.5 rounded-control px-2.5 py-1 text-xs font-medium text-white disabled:bg-control disabled:text-ink-faint"
          >
            {busy && <span className="spinner spinner-sm" aria-hidden="true" />}
            {submitLabel}
          </button>
          <button
            type="button"
            onClick={onCancel}
            disabled={busy}
            className="rounded-control border border-line px-2.5 py-1 text-xs text-ink-muted transition-colors hover:text-ink disabled:opacity-50"
          >
            Cancel
          </button>
        </div>
      </form>
    </div>,
    document.body,
  );
}
