import { describe, expect, it } from "vitest";
import { relaunchArgs, updateVerdict } from "./lifecycle";

/** A checkout that can update: on main, clean, and behind by something. */
const READY = { repo: true, launcher: true, dev: false, branch: "main", ahead: 0, dirty: 0, fetched: true };

describe("whether an instance can update itself", () => {
  it("lets a clean checkout of main through", () => {
    expect(updateVerdict(READY)).toBeNull();
  });

  it("refuses what it cannot update from", () => {
    expect(updateVerdict({ ...READY, repo: false })).toMatch(/not a git checkout/);
    expect(updateVerdict({ ...READY, launcher: false })).toMatch(/start\.sh is missing/);
    expect(updateVerdict({ ...READY, fetched: false })).toMatch(/Could not reach the remote/);
  });

  it("leaves the dev server alone", () => {
    expect(updateVerdict({ ...READY, dev: true })).toMatch(/dev server/);
  });

  // The two that a checkout somebody works in actually hits, which is the
  // normal state of the machine this runs on. Both would be destroyed by a
  // checkout and a fast-forward, so both stop it and say which it was.
  it("will not fast-forward over uncommitted work", () => {
    expect(updateVerdict({ ...READY, dirty: 4 })).toBe("4 uncommitted changes here — commit, stash or discard first.");
    expect(updateVerdict({ ...READY, dirty: 1 })).toMatch(/^1 uncommitted change /);
  });

  it("will not fast-forward off a branch of your own, and names it", () => {
    expect(updateVerdict({ ...READY, branch: "v0.3.0", ahead: 17 })).toBe(
      "This checkout is on v0.3.0, which has 17 commits main does not, so it cannot fast-forward.",
    );
    expect(updateVerdict({ ...READY, branch: null, ahead: 1 })).toBe(
      "This checkout has 1 commit main does not, so it cannot fast-forward.",
    );
  });

  // Uncommitted work is the easier of the two to act on, so it is the one
  // reported when a checkout has both.
  it("reports the uncommitted work first when a checkout has both", () => {
    expect(updateVerdict({ ...READY, branch: "v0.3.0", ahead: 17, dirty: 4 })).toMatch(/uncommitted/);
  });
});

describe("the mode the replacement comes back in", () => {
  it("keeps the tunnel out of argv when there was none", () => {
    expect(relaunchArgs(7777, false)).toEqual(["--port", "7777", "--no-tunnel"]);
  });

  it("asks for the tunnel when this instance has one", () => {
    expect(relaunchArgs(7777, true)).toEqual(["--port", "7777"]);
  });

  // --private is --no-tunnel plus an OTG_HOST that start.sh exports, so the
  // flag is all that has to be reconstructed. Passing --private as well would
  // re-default OTG_HOST to loopback, taking an instance bound to a Tailscale
  // address with --no-tunnel off the network it was reachable on.
  it("never passes --private, which the environment already carries", () => {
    expect(relaunchArgs(7777, false)).not.toContain("--private");
  });
});
