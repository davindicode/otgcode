import { useState } from "react";
import { useAuthStore } from "~/stores/authStore";
import { useLifecycleStore } from "~/stores/lifecycleStore";
import { useToastStore } from "~/stores/toastStore";
import ConfirmDialog from "./ConfirmDialog";

/** What `GET /api/updates` says about this checkout against `main`. */
interface UpdateStatus {
  commit: string;
  branch: string | null;
  latest: string | null;
  behind: number;
  ahead: number;
  dirty: number;
  blocked: string | null;
  /** The last attempt, so one that failed while nobody watched still says so. */
  progress: { phase: string; detail: string } | null;
}

/**
 * Updating and stopping the application, for an admin.
 *
 * Admin-only for the same reason the accounts are: everything here acts on the
 * host rather than on your own session — one of them runs code fetched from a
 * remote as the launching user, the other takes the server away from everyone
 * signed in. The version rows in System Info stay visible to everybody; these
 * two buttons are the part that is not theirs to press.
 *
 * Nothing here is checked on a timer. An instance that updated itself
 * unattended is a machine that changes under you mid-sentence.
 */
export default function HostPanel() {
  const account = useAuthStore((s) => s.account);
  const setPhase = useLifecycleStore((s) => s.setPhase);
  const showToast = useToastStore((s) => s.show);

  const [status, setStatus] = useState<UpdateStatus | null>(null);
  const [checking, setChecking] = useState(false);
  const [confirming, setConfirming] = useState<"update" | "shutdown" | null>(null);

  if (account?.role !== "admin") return null;

  const check = async () => {
    setChecking(true);
    try {
      const res = await fetch("/api/updates", { cache: "no-store" });
      const body = (await res.json()) as UpdateStatus & { error?: string };
      if (!res.ok) {
        showToast(body.error ?? "Could not check for updates", "error");
        return;
      }
      setStatus(body);
    } catch {
      showToast("Could not reach the server", "error");
    } finally {
      setChecking(false);
    }
  };

  const apply = async () => {
    setConfirming(null);
    try {
      const res = await fetch("/api/updates", { method: "POST" });
      const body = (await res.json()) as { error?: string };
      if (!res.ok) {
        showToast(body.error ?? "Could not start the update", "error");
        return;
      }
      // From here the overlay owns the screen: this panel is about to be
      // closed by the first tap outside it, and the server is about to go.
      setPhase("updating");
    } catch {
      showToast("Could not reach the server", "error");
    }
  };

  const shutdown = async () => {
    setConfirming(null);
    try {
      await fetch("/api/shutdown", { method: "POST" });
    } catch {
      // It was on its way out; a dropped response is the expected ending.
    }
    setPhase("stopped");
  };

  const summary = () => {
    if (!status) return null;
    if (status.blocked) return status.blocked;
    if (status.behind === 0) return `Up to date — main is at ${status.latest ?? status.commit}.`;
    return `${status.behind} commit${status.behind === 1 ? "" : "s"} behind main${
      status.latest ? ` (${status.latest})` : ""
    }.`;
  };

  // Said under the summary rather than in it: on a checkout somebody works in,
  // this is the difference between "up to date" and "up to date, and nothing
  // you have done here is on main".
  const aside = () => {
    if (!status) return null;
    const parts: string[] = [];
    if (status.branch) parts.push(`on ${status.branch}`);
    if (status.ahead > 0) parts.push(`${status.ahead} ahead of main`);
    if (status.dirty > 0) parts.push(`${status.dirty} uncommitted`);
    return parts.length > 0 ? `${status.commit} — ${parts.join(", ")}` : status.commit;
  };

  const canUpdate = !!status && !status.blocked && status.behind > 0;

  return (
    <div className="px-3 py-3">
      <h3 className="text-xs font-medium text-ink-muted">Application</h3>

      <div className="mt-3 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <span className="shrink-0 text-[11px] text-ink-dim">Updates</span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={check}
              disabled={checking}
              className="relief rounded-control px-2 py-0.5 text-[11px] text-ink-muted transition-colors hover:text-ink disabled:opacity-40"
            >
              {checking ? "Checking…" : "Check for updates"}
            </button>
            {canUpdate && (
              <button
                type="button"
                onClick={() => setConfirming("update")}
                className="relief rounded-control px-2 py-0.5 text-[11px] text-blue-400 transition-colors hover:text-blue-300"
              >
                Update
              </button>
            )}
          </div>
        </div>

        {status && (
          <div className="space-y-0.5">
            <p className="text-[11px] leading-relaxed text-ink-muted">{summary()}</p>
            <p className="font-mono text-[10px] text-ink-ghost">{aside()}</p>
            {/* An update that failed while this was closed is otherwise only in
                a log file nobody has been told about. */}
            {status.progress?.phase === "failed" && (
              <p className="text-[11px] leading-relaxed text-red-400/80">{status.progress.detail}</p>
            )}
          </div>
        )}

        <div className="flex items-center justify-between gap-2 border-t border-line/60 pt-2">
          <span className="shrink-0 text-[11px] text-ink-dim">Shut down</span>
          <button
            type="button"
            onClick={() => setConfirming("shutdown")}
            className="relief rounded-control px-2 py-0.5 text-[11px] text-red-400/80 transition-colors hover:text-red-400"
          >
            Stop OTG Code
          </button>
        </div>
      </div>

      {confirming === "update" && (
        <ConfirmDialog
          title="Update and restart?"
          body={
            <>
              Fast-forwards this checkout to <span className="font-mono">main</span>, rebuilds and restarts on the same
              port. Everyone signed in loses their terminals for about a minute; tmux tabs survive. The tunnel URL does
              not change.
            </>
          }
          confirmLabel="Update"
          onConfirm={apply}
          onCancel={() => setConfirming(null)}
        />
      )}
      {confirming === "shutdown" && (
        <ConfirmDialog
          title="Stop OTG Code?"
          body="The server and its tunnel both stop. Nobody can reach this instance again until someone starts it from a terminal on the host."
          confirmLabel="Stop"
          danger
          onConfirm={shutdown}
          onCancel={() => setConfirming(null)}
        />
      )}
    </div>
  );
}
