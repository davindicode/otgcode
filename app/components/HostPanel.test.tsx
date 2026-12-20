import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { default: HostPanel } = await import("~/components/HostPanel");
const { useAuthStore } = await import("~/stores/authStore");
const { useLifecycleStore } = await import("~/stores/lifecycleStore");

const ADMIN = { id: "aa", name: "root", role: "admin" as const, createdAt: 0 };
const USER = { ...ADMIN, id: "bb", name: "ada", role: "user" as const };

/** What the check would answer for a checkout sitting behind main. */
const BEHIND = { commit: "aaa1111", branch: "main", latest: "bbb2222", behind: 3, ahead: 0, dirty: 0, blocked: null };

let posted: string[];

function answerWith(status: Record<string, unknown>) {
  global.fetch = vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === "POST") {
      posted.push(url);
      return { ok: true, status: 202, json: async () => ({ started: true }) };
    }
    return { ok: true, json: async () => status };
  }) as never;
}

beforeEach(() => {
  cleanup();
  posted = [];
  useAuthStore.setState({ account: ADMIN });
  useLifecycleStore.setState({ phase: null });
  answerWith(BEHIND);
});

describe("updating the instance from Settings", () => {
  it("is not there at all for a normal account", () => {
    useAuthStore.setState({ account: USER });
    const { container } = render(<HostPanel />);
    expect(container).toBeEmptyDOMElement();
  });

  it("says how far behind main it is, and offers the update", async () => {
    render(<HostPanel />);
    await userEvent.click(screen.getByRole("button", { name: "Check for updates" }));
    expect(await screen.findByText("3 commits behind main (bbb2222).")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Update" })).toBeInTheDocument();
  });

  /**
   * The state the machine this runs on is usually in. Saying "up to date"
   * there would be a lie in both directions: there is nothing to fetch, and
   * nothing in the checkout is on main either.
   */
  it("explains a working checkout rather than offering it an update", async () => {
    answerWith({
      commit: "ccc3333",
      branch: "v0.3.0",
      latest: "ddd4444",
      behind: 0,
      ahead: 17,
      dirty: 4,
      blocked: "4 uncommitted changes here — commit, stash or discard first.",
    });
    render(<HostPanel />);
    await userEvent.click(screen.getByRole("button", { name: "Check for updates" }));

    expect(await screen.findByText(/4 uncommitted changes here/)).toBeInTheDocument();
    expect(screen.getByText(/ccc3333 — on v0.3.0, 17 ahead of main, 4 uncommitted/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Update" })).not.toBeInTheDocument();
  });

  // The overlay says so while it is on screen; this is for the admin who had
  // Settings closed at the time and is told nothing otherwise.
  it("reports an update that failed while nobody was watching", async () => {
    answerWith({
      ...BEHIND,
      behind: 0,
      progress: { phase: "failed", detail: "The new build did not come up (exit 1)." },
    });
    render(<HostPanel />);
    await userEvent.click(screen.getByRole("button", { name: "Check for updates" }));
    expect(await screen.findByText("The new build did not come up (exit 1).")).toBeInTheDocument();
  });

  it("asks before replacing the server, then hands the screen to the overlay", async () => {
    render(<HostPanel />);
    await userEvent.click(screen.getByRole("button", { name: "Check for updates" }));
    await userEvent.click(await screen.findByRole("button", { name: "Update" }));

    // Nothing has been asked of the server yet — the dialog is the gate.
    expect(posted).toEqual([]);
    const dialog = screen.getByRole("dialog", { name: "Update and restart?" });
    await userEvent.click(within(dialog).getByRole("button", { name: "Update" }));

    expect(posted).toEqual(["/api/updates"]);
    expect(useLifecycleStore.getState().phase).toBe("updating");
  });

  it("stops the instance only after asking, and says so on screen", async () => {
    render(<HostPanel />);
    await userEvent.click(screen.getByRole("button", { name: "Stop OTG Code" }));
    expect(posted).toEqual([]);

    await userEvent.click(screen.getByRole("button", { name: "Stop" }));
    expect(posted).toEqual(["/api/shutdown"]);
    expect(useLifecycleStore.getState().phase).toBe("stopped");
  });
});
