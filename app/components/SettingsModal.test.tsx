import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

// Settings reads the split-pane media query at import time, and jsdom's
// matchMedia predates `addEventListener` on the result.
window.matchMedia ||= ((query: string) =>
  ({
    matches: false,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }) as unknown as MediaQueryList) as typeof window.matchMedia;

const { default: SettingsModal } = await import("~/components/SettingsModal");
const { useAuthStore } = await import("~/stores/authStore");

const ME = { id: "aa", name: "root", role: "admin" as const, createdAt: 0 };
const OTHER = { id: "bb", name: "alice", role: "user" as const, createdAt: 0 };

/** Every request the modal made, in order. */
let calls: { url: string; method: string; body: unknown }[];

function serve() {
  calls = [];
  global.fetch = vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    calls.push({ url, method, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    if (url === "/api/auth/users" && method === "GET") {
      return { ok: true, json: async () => ({ users: [ME, OTHER] }) };
    }
    return { ok: true, json: async () => ({}) };
  }) as never;
}

/**
 * Settings as the header mounts it: `onClose` takes it off the page. The
 * unmount is the point — a popup that lives inside it dies with it.
 */
function Host({ onClose }: { onClose: () => void }) {
  const [open, setOpen] = useState(true);
  return open ? (
    <SettingsModal
      onClose={() => {
        setOpen(false);
        onClose();
      }}
    />
  ) : null;
}

/** Renders Settings signed in as an admin, with the account list answered. */
async function open() {
  const onClose = vi.fn();
  render(<Host onClose={onClose} />);
  // The panel lists accounts on mount; wait for the other one to arrive.
  await screen.findByText("alice");
  return { onClose };
}

beforeEach(() => {
  cleanup();
  serve();
  useAuthStore.setState({ loaded: true, authenticated: true, account: ME, osUser: "dav", instanceName: "box" });
});

describe("adding an account", () => {
  it("asks in a popup, not in the panel", async () => {
    await open();
    expect(screen.queryByRole("dialog", { name: "Add an account" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Add account" }));

    const popup = screen.getByRole("dialog", { name: "Add an account" });
    // Out of the panel entirely: `.glass` carries a backdrop-filter, which
    // would otherwise hold a fixed-position child inside the 20rem panel.
    expect(popup.closest("[role='dialog'][aria-label='Settings']")).toBeNull();
  });

  it("sends what was typed, and leaves Settings open", async () => {
    const { onClose } = await open();
    await userEvent.click(screen.getByRole("button", { name: "Add account" }));
    await userEvent.type(screen.getByLabelText("Username"), "bob");
    await userEvent.type(screen.getByPlaceholderText("Their password"), "hunter2x");
    await userEvent.click(
      within(screen.getByRole("dialog", { name: "Add an account" })).getByRole("button", { name: "Add" }),
    );

    expect(calls).toContainEqual({
      url: "/api/auth/users",
      method: "POST",
      body: { username: "bob", password: "hunter2x", role: "user" },
    });
    // The mousedown that submitted it is "outside" the panel — this is the
    // whole reason the panel stands down while a popup is up.
    expect(onClose).not.toHaveBeenCalled();
  });

  it("says a too-short password is too short without asking the server", async () => {
    await open();
    await userEvent.click(screen.getByRole("button", { name: "Add account" }));
    await userEvent.type(screen.getByLabelText("Username"), "bob");
    await userEvent.type(screen.getByPlaceholderText("Their password"), "abc");
    await userEvent.click(
      within(screen.getByRole("dialog", { name: "Add an account" })).getByRole("button", { name: "Add" }),
    );

    expect(screen.getByRole("alert")).toHaveTextContent("at least 8 characters");
    expect(calls.filter((c) => c.method === "POST")).toEqual([]);
  });
});

describe("the account cards", () => {
  it("keeps one open at a time, with its operations inside", async () => {
    await open();
    // Collapsed, a card is a name and a status and nothing to press.
    expect(screen.queryByRole("button", { name: "Remove alice" })).toBeNull();

    await userEvent.click(screen.getByRole("button", { name: /alice/ }));
    expect(screen.getByRole("button", { name: "Remove alice" })).toBeTruthy();
    expect(screen.getByRole("button", { name: /^(Promote|Demote)$/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Change password" })).toBeTruthy();
  });

  it("gives your own card nothing to open", async () => {
    await open();
    // Your name is there to be found in the list, but not as a control: the
    // server refuses your own removal and your own role, and your password is
    // in the account menu. See auth-routes.test.ts and AccountPopup.
    expect(screen.getByText("root")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /root/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "Remove root" })).toBeNull();
  });

  it("sends the delete the confirmation was for", async () => {
    const { onClose } = await open();
    await userEvent.click(screen.getByRole("button", { name: /alice/ }));
    await userEvent.click(screen.getByRole("button", { name: "Remove alice" }));
    await userEvent.click(screen.getByRole("button", { name: "Remove account" }));

    expect(calls).toContainEqual({ url: "/api/auth/users/bb", method: "DELETE", body: undefined });
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe("a plain account in Settings", () => {
  it("gets no accounts section at all", async () => {
    useAuthStore.setState({ account: OTHER });
    const onClose = vi.fn();
    render(<Host onClose={onClose} />);
    // Appearance is still there, so this waits for a rendered modal rather
    // than asserting on one that has not drawn yet.
    expect(await screen.findByText("Appearance")).toBeTruthy();

    expect(screen.queryByText("Accounts")).toBeNull();
    expect(screen.queryByText("Your account")).toBeNull();
    // `/users` is admin-only, so it is never asked.
    expect(calls.map((c) => c.url)).not.toContain("/api/auth/users");
    expect(screen.queryByRole("button", { name: "Add account" })).toBeNull();
    // Its own password is in the account menu now; nothing here offers one.
    expect(screen.queryByRole("button", { name: "Change password" })).toBeNull();
    // And the instance name is an admin's to set, so that is gone too.
    expect(screen.queryByLabelText(/instance name/i)).toBeNull();
  });
});
