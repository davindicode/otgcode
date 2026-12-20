import { create } from "zustand";

/**
 * Whether this instance is being replaced or stopped from inside the app.
 *
 * It lives here rather than in the Settings panel that starts it, because it
 * has to outlive that panel: Settings closes on the first click outside, and
 * an update takes about a minute during which the only thing on screen worth
 * having is what is happening to the server.
 */
interface LifecycleState {
  phase: null | "updating" | "stopped";
  setPhase: (phase: LifecycleState["phase"]) => void;
}

export const useLifecycleStore = create<LifecycleState>((set) => ({
  phase: null,
  setPhase: (phase) => set({ phase }),
}));
