import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { act, useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const apiPost = vi.fn();
vi.mock("~/lib/api", () => ({ apiPost: (...args: unknown[]) => apiPost(...args) }));

const { default: TmuxPicker } = await import("~/components/TmuxPicker");
const { useTabsStore } = await import("~/stores/tabsStore");

type Answer = { sessions: unknown[]; version: string | null };

/** Hands out a promise plus the lever that settles it, so the listing can be held open. */
function deferred<T>() {
  let settle!: (v: T) => void;
  let fail!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    settle = res;
    fail = rej;
  });
  return { promise, settle, fail };
}

/** Renders the picker with its listing still out, and the lever to answer it. */
async function open() {
  const held = deferred<Answer>();
  global.fetch = vi.fn(async () => ({ json: () => held.promise })) as never;
  const view = render(<TmuxPicker onClose={() => {}} />);
  // The picker reconciles tab names before it lists, so let that microtask run.
  await act(async () => {});
  return { ...view, held };
}

beforeEach(() => {
  cleanup();
  apiPost.mockReset();
  apiPost.mockResolvedValue({ ok: true });
  useTabsStore.setState({ tabs: [] });
});

/** The picker as its only caller mounts it: closing it takes it off the page. */
function Host() {
  const [open, setOpen] = useState(true);
  return open ? <TmuxPicker onClose={() => setOpen(false)} /> : null;
}

/** Lists one session, then opens its kill dialog. */
async function openKillDialog() {
  global.fetch = vi.fn(async () => ({
    json: async () => ({ sessions: [{ name: "work", windows: 2, attached: false, id: "$1" }], version: "3.6a" }),
  })) as never;
  render(<Host />);
  await screen.findByText("work");
  await act(async () => {
    await userEvent.click(screen.getByLabelText("Kill session work"));
  });
}

describe("TmuxPicker, while the listing is still out", () => {
  it("spins rather than reporting tmux missing", async () => {
    const { container } = await open();

    expect(container.querySelector(".spinner")).toBeInTheDocument();
    // The bug: "not installed" is what an absent version means, and an absent
    // version was also what not having asked yet looked like.
    expect(screen.queryByText(/not installed/)).not.toBeInTheDocument();
  });

  it("says tmux is missing once the server has actually said so", async () => {
    const { held } = await open();

    await act(async () => {
      held.settle({ sessions: [], version: null });
    });

    await waitFor(() => expect(screen.getByText(/not installed/)).toBeInTheDocument());
    // Nothing to name a session for, so the row that starts one goes away.
    expect(screen.queryByPlaceholderText(/New session name/)).not.toBeInTheDocument();
  });

  it("blames the request, not tmux, when it fails", async () => {
    const { held } = await open();

    await act(async () => {
      held.fail(new Error("offline"));
      await held.promise.catch(() => {});
    });

    await waitFor(() => expect(screen.getByText(/Could not list tmux sessions/)).toBeInTheDocument());
    expect(screen.queryByText(/not installed/)).not.toBeInTheDocument();
  });
});

describe("killing a session from the picker", () => {
  it("asks tmux, rather than closing the picker and dropping the request", async () => {
    await openKillDialog();
    expect(screen.getByRole("dialog", { name: "Kill work?" })).toBeInTheDocument();

    await act(async () => {
      await userEvent.click(screen.getByRole("button", { name: "Kill session" }));
    });

    // The dialog used to sit inside the picker's dismiss-on-mousedown scrim, so
    // pressing Kill unmounted the picker — and the portal with it — before the
    // click landed. Nothing was sent and nothing said so.
    await waitFor(() => expect(apiPost).toHaveBeenCalledWith("/api/tmux/sessions", { op: "kill", name: "work" }));
  });

  it("still closes the picker on a press outside its panel", async () => {
    await openKillDialog();
    await act(async () => {
      await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    });

    // The scrim is what the picker dismisses on, and cancelling must not have
    // taken that with it.
    await act(async () => {
      await userEvent.click(document.querySelector(".scrim") as HTMLElement);
    });
    expect(screen.queryByRole("dialog", { name: "Attach to a tmux session" })).not.toBeInTheDocument();
  });
});
