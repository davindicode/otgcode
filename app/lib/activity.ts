import { useAuthStore } from "~/stores/authStore";

/**
 * Tells the server this tab is being used, so the session's deadline slides.
 *
 * What counts is a person touching the tab — a key, a tap, a scroll, or
 * bringing it back to the front. Not requests: most of the work here happens
 * over the terminal socket, where the server sees no requests at all, and
 * several panels poll in the background, which would keep an abandoned tab
 * signed in forever. Between those two the only honest source is the input
 * the browser already sees.
 *
 * One beat every five minutes at most, and only if something happened since
 * the last one, so an idle tab sends nothing and a busy one sends twelve
 * requests an hour. The server renews on no more than the same cadence —
 * `RENEW_AFTER_MS` — so a beat that arrives early is read and answered
 * without a new cookie.
 */
const BEAT_EVERY_MS = 5 * 60 * 1000;

/** Passive: none of these handlers ever call `preventDefault`. */
const INPUT_EVENTS = ["pointerdown", "keydown", "wheel", "touchstart"] as const;

let lastInput = 0;
let lastBeat = 0;
let started = false;

function beatIfUsed(): void {
  if (lastInput <= lastBeat) return;
  if (Date.now() - lastBeat < BEAT_EVERY_MS) return;
  lastBeat = Date.now();
  void useAuthStore.getState().refresh(true);
}

/** Starts once per page; calling it again is a no-op. */
export function startActivityBeat(): void {
  if (started || typeof window === "undefined") return;
  started = true;

  const noticed = () => {
    lastInput = Date.now();
  };
  for (const event of INPUT_EVENTS) {
    window.addEventListener(event, noticed, { passive: true, capture: true });
  }
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "visible") return;
    // Coming back to the tab is the one case worth a beat straight away: the
    // session may be minutes from ending, and the next scheduled check is up
    // to a minute off.
    noticed();
    beatIfUsed();
  });

  // A minute is the resolution of "has anything happened"; the five-minute
  // floor above is what decides whether it turns into a request.
  setInterval(beatIfUsed, 60_000);
}
