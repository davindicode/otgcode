/**
 * Human-readable byte size. One definition because three had drifted: the
 * viewer said "kB" and stopped at MB while the explorer said "KB" and went to
 * GB, so the same file could be labelled differently in two places.
 *
 * Divides by 1024 (so these are really KiB/MiB/GiB), which is what file
 * managers conventionally show.
 */
export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
}

/** How long something has been going: "4m", "3h 12m", "2d 4h". */
export function elapsed(ms: number): string {
  const mins = Math.max(0, Math.floor(ms / 60000));
  const days = Math.floor(mins / 1440);
  const hours = Math.floor((mins % 1440) / 60);
  if (days) return `${days}d ${hours}h`;
  if (hours) return `${hours}h ${mins % 60}m`;
  return `${mins}m`;
}

/** When a session began, on the clock: "6 Dec, 09:02". */
export function signedInAt(since: number): string {
  return new Date(since).toLocaleString(undefined, {
    hour: "2-digit",
    minute: "2-digit",
    day: "numeric",
    month: "short",
  });
}

/**
 * The same thing from both ends in one line: "6 Dec, 09:02 (4m online)".
 *
 * For somewhere with the width for it — the accounts list gives this a line of
 * its own. The account popup is 256px wide with a label in front of the value,
 * where this truncated, so it splits the two across two rows instead.
 */
export function signedInSince(since: number, now = Date.now()): string {
  return `${signedInAt(since)} (${elapsed(now - since)} online)`;
}
