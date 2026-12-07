// Copy text to the clipboard, with a fallback for insecure contexts / older
// mobile browsers where the async Clipboard API is unavailable. Normally
// called within a user gesture (e.g. a click handler); OSC 52 is the
// exception, which is why this reports whether the copy actually landed
// rather than failing quietly.
export function copyText(text: string): Promise<boolean> {
  if (navigator.clipboard?.writeText) {
    return navigator.clipboard.writeText(text).then(
      () => true,
      () => fallbackCopy(text),
    );
  }
  return Promise.resolve(fallbackCopy(text));
}

/**
 * The text an OSC 52 sequence puts on the clipboard, or null for one this
 * browser will not act on.
 *
 * `ESC ] 52 ; <selection> ; <base64> BEL` is how a program asks the terminal
 * it is talking to — this browser, not the machine the program runs on — to
 * copy something.
 *
 * A `?` payload is the other direction: a program asking to be told what is
 * already on the clipboard. Refused, and refused by name rather than left to
 * the base64 decode failing on it, because that is a policy and not an
 * accident — the host is on the far side of a tunnel and has no business
 * reading what you copied somewhere else.
 */
export function osc52Text(data: string): string | null {
  const semi = data.indexOf(";");
  if (semi === -1) return null;
  const payload = data.slice(semi + 1);
  if (payload === "?" || payload === "") return null;
  try {
    // atob gives one char per byte; the bytes are UTF-8, so they have to be
    // decoded as such or anything non-ASCII arrives mangled.
    return new TextDecoder().decode(Uint8Array.from(atob(payload), (c) => c.charCodeAt(0)));
  } catch {
    return null;
  }
}

/** True if the text reached the clipboard, as far as the browser will say. */
function fallbackCopy(text: string): boolean {
  const ta = document.createElement("textarea");
  ta.value = text;
  ta.style.position = "fixed";
  ta.style.opacity = "0";
  document.body.appendChild(ta);
  ta.focus();
  ta.select();
  let ok = false;
  try {
    ok = document.execCommand("copy");
  } catch {
    /* nothing more we can do */
  }
  ta.remove();
  return ok;
}
