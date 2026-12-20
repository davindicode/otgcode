import { useEffect, useState } from "react";
import { useLifecycleStore } from "~/stores/lifecycleStore";

/** What the server last wrote about the update it is running. */
interface Progress {
  phase: "updating" | "restarting" | "done" | "failed";
  detail: string;
  at: number;
}

/**
 * Give up on an update that has said nothing for this long.
 *
 * Longer than the server's own budget for the same wait, so that when both
 * run out it is the server's account of what went wrong that is on screen
 * rather than this one, which knows only that nothing came back.
 */
const UPDATE_TIMEOUT_MS = 12 * 60 * 1000;

/**
 * What is on screen while the server is being replaced or stopped.
 *
 * Above `ConnectionGate`, deliberately: the socket does drop in the middle of
 * an update, and "Connecting…" over a restart the person asked for reads as a
 * fault. It polls the progress file rather than the update check — the check
 * runs `git fetch`, and a fetch every two seconds in the same checkout the
 * update is fast-forwarding is a race for `index.lock`.
 */
export default function LifecycleOverlay() {
  const phase = useLifecycleStore((s) => s.phase);
  const setPhase = useLifecycleStore((s) => s.setPhase);
  const [progress, setProgress] = useState<Progress | null>(null);
  const [reachable, setReachable] = useState(true);
  const [silent, setSilent] = useState(false);

  useEffect(() => {
    if (phase !== "updating") return;
    const startedAt = Date.now();
    let cancelled = false;

    const poll = async () => {
      try {
        const res = await fetch("/api/updates/progress", { cache: "no-store" });
        if (!res.ok) throw new Error("not ok");
        const next = (await res.json()) as Partial<Progress>;
        if (cancelled) return;
        setReachable(true);
        if (next.phase) setProgress(next as Progress);
        // The server answering again *and* the update reporting itself done is
        // both halves of "it worked": the old server also answers, right up
        // until the launcher takes the port off it.
        if (next.phase === "done") {
          window.setTimeout(() => window.location.reload(), 800);
        }
      } catch {
        // Expected, for the seconds the port belongs to nobody.
        if (!cancelled) setReachable(false);
      }
      if (!cancelled && Date.now() - startedAt > UPDATE_TIMEOUT_MS) setSilent(true);
    };

    poll();
    const timer = window.setInterval(poll, 2000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [phase]);

  if (!phase) return null;

  const failed = progress?.phase === "failed" || silent;
  const title = phase === "stopped" ? "OTG Code has stopped" : failed ? "The update did not finish" : "Updating";
  const detail =
    phase === "stopped"
      ? "Start it again from a terminal on the host: ./start.sh"
      : failed
        ? (progress?.detail ?? "Nothing has come back. Look at ~/.otgcode/update.log on the host.")
        : reachable
          ? (progress?.detail ?? "Starting")
          : "Restarting — the port is between servers";

  return (
    <div className="scrim fixed inset-0 z-[300] flex items-center justify-center px-4" role="status" aria-live="polite">
      <div className="flex max-w-sm flex-col items-center gap-4 glass rounded-panel px-8 py-6 text-center">
        {phase === "updating" && !failed && <div className="spinner" aria-hidden="true" />}
        <div className="space-y-1">
          <p className="text-sm font-medium text-ink-muted">{title}</p>
          <p className="text-[11px] leading-relaxed text-ink-faint">{detail}</p>
        </div>
        {phase === "updating" && !failed && (
          <p className="text-[10px] text-ink-ghost">
            This takes about a minute. Leave this tab open — it comes back on its own.
          </p>
        )}
        {failed && (
          <button
            type="button"
            onClick={() => setPhase(null)}
            className="relief rounded-control px-2 py-0.5 text-[11px] text-ink-muted transition-colors hover:text-ink"
          >
            Close
          </button>
        )}
      </div>
    </div>
  );
}
