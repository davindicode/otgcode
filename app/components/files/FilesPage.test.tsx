import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import { act } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const apiPost = vi.fn();
vi.mock("~/lib/api", () => ({ apiPost: (...args: unknown[]) => apiPost(...args) }));

const { default: FilesPage } = await import("~/components/files/FilesPage");
const { useFileStore } = await import("~/stores/fileStore");
const { useToastStore } = await import("~/stores/toastStore");

const ENTRY = { name: "big", isDirectory: true, size: 0, modified: "", permissions: "drwxr-xr-x" };
const SIBLINGS = ["one", "two", "three"].map((name) => ({ ...ENTRY, name }));

/** Hands out a promise plus the lever that settles it, so a request can be held open. */
function deferred<T>() {
  let settle!: (v: T) => void;
  let fail!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    settle = res;
    fail = rej;
  });
  return { promise, settle, fail };
}

async function setup() {
  const id = useFileStore.getState().createSession("files-test", "Explorer", "/tmp");
  const view = render(<FilesPage sessionId={id} />);
  // The first render reads the directory; wait for the row it produces.
  await screen.findByText("big");
  return view;
}

/** Select everything, then walk the group menu to its delete dialog. */
async function openGroupDeleteDialog(count: number) {
  await act(async () => {
    screen.getByText("Select").click();
  });
  await act(async () => {
    screen.getByText("All").click();
  });
  await act(async () => {
    screen.getByTitle("Actions on selected").click();
  });
  await act(async () => {
    within(screen.getByRole("menu")).getByText("Delete").click();
  });
  return screen.getByRole("heading", { name: `Delete ${count} items` }).parentElement as HTMLElement;
}

/** Walk the row's menu to the delete dialog, the way a tap does. */
async function openDeleteDialog() {
  await act(async () => {
    screen.getByLabelText("Actions for big").click();
  });
  await act(async () => {
    screen.getByText("Delete").click();
  });
  return screen.getByRole("heading", { name: "Delete" }).parentElement as HTMLElement;
}

beforeEach(() => {
  cleanup();
  apiPost.mockReset();
  useFileStore.setState({ sessions: {} });
  useToastStore.setState({ toasts: [] });
  global.fetch = vi.fn(async () => ({ json: async () => ({ dir: "/tmp", entries: [ENTRY] }) })) as never;
});

describe("FilesPage", () => {
  /** The row for `big`, so its busy state can be read off it. */
  const row = () => screen.getByText("big").closest("[data-entry-dir]") as HTMLElement;

  it("spins the row it is deleting and leaves the rest of the explorer alone", async () => {
    const held = deferred<void>();
    apiPost.mockReturnValue(held.promise);
    await setup();
    const dialog = await openDeleteDialog();

    await act(async () => {
      within(dialog).getByRole("button", { name: "Delete" }).click();
    });

    // The button that asked for it is gone, so it cannot be pressed twice; the
    // row says what is happening to it; and nothing else is taken away, which
    // is the whole point — a recursive delete can run for a long time.
    expect(screen.queryByRole("heading", { name: "Delete" })).not.toBeInTheDocument();
    expect(row()).toHaveAttribute("aria-busy", "true");
    expect(screen.getByTitle("New folder")).not.toBeDisabled();

    await act(async () => {
      held.settle();
      await held.promise;
    });
    await waitFor(() => expect(global.fetch).toHaveBeenCalledTimes(2));
    expect(apiPost).toHaveBeenCalledTimes(1);
    expect(row()).not.toHaveAttribute("aria-busy");
  });

  it("does not pull the explorer back to where the delete started", async () => {
    const held = deferred<void>();
    apiPost.mockReturnValue(held.promise);
    await setup();
    const dialog = await openDeleteDialog();
    await act(async () => {
      within(dialog).getByRole("button", { name: "Delete" }).click();
    });

    // They walked off while it ran. The listing they are looking at now is
    // already right, and reloading /tmp over it would move them.
    act(() => {
      useFileStore.getState().updateSession("files-test", { cwd: "/elsewhere" });
    });
    await act(async () => {
      held.settle();
      await held.promise;
    });

    expect(global.fetch).toHaveBeenCalledTimes(1);
  });

  it("deletes a selection all at once, not one row after another", async () => {
    global.fetch = vi.fn(async () => ({ json: async () => ({ dir: "/tmp", entries: SIBLINGS }) })) as never;
    const held = SIBLINGS.map(() => deferred<void>());
    let call = 0;
    apiPost.mockImplementation(() => held[call++].promise);

    const id = useFileStore.getState().createSession("files-test", "Explorer", "/tmp");
    render(<FilesPage sessionId={id} />);
    await screen.findByText("one");
    const dialog = await openGroupDeleteDialog(SIBLINGS.length);

    await act(async () => {
      within(dialog)
        .getByRole("button", { name: `Delete ${SIBLINGS.length}` })
        .click();
    });

    // Every request is out before any of them has answered, and every row
    // says so — sequentially, only the first would have been asked for.
    expect(apiPost).toHaveBeenCalledTimes(SIBLINGS.length);
    for (const { name } of SIBLINGS) {
      expect(screen.getByText(name).closest("[data-entry-dir]")).toHaveAttribute("aria-busy", "true");
    }

    // And each row clears on its own answer rather than waiting for the rest.
    await act(async () => {
      held[1].settle();
      await held[1].promise;
    });
    expect(screen.getByText("two").closest("[data-entry-dir]")).not.toHaveAttribute("aria-busy");
    expect(screen.getByText("one").closest("[data-entry-dir]")).toHaveAttribute("aria-busy", "true");
  });

  it("thaws the row when the delete is refused", async () => {
    const held = deferred<void>();
    apiPost.mockReturnValue(held.promise);
    await setup();
    const dialog = await openDeleteDialog();
    await act(async () => {
      within(dialog).getByRole("button", { name: "Delete" }).click();
    });
    expect(row()).toHaveAttribute("aria-busy", "true");

    await act(async () => {
      held.fail(new Error("Permission denied"));
      await held.promise.catch(() => {});
    });

    await waitFor(() => expect(row()).not.toHaveAttribute("aria-busy"));
    expect(useToastStore.getState().toasts[0].message).toContain("Permission denied");
  });
});
