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

/**
 * When a session began and how long ago, in one line: "6 Dec, 09:02 (4m
 * online)".
 *
 * Two rows before, one saying "4m" and the other "6 Dec, 09:02", which is the
 * same fact told twice — and in the accounts list it would have been two rows
 * per person. The clock time answers "was that me this morning?"; the elapsed
 * part answers "is that still going?", and neither is worth its own row.
 */
export function signedInSince(since: number, now = Date.now()): string {
  const at = new Date(since).toLocaleString(undefined, {
    hour: "2-digit",
    minute: "2-digit",
    day: "numeric",
    month: "short",
  });
  return `${at} (${elapsed(now - since)} online)`;
}
