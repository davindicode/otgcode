import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { default: AccountPopup } = await import("~/components/AccountPopup");
const { useAuthStore } = await import("~/stores/authStore");

const ME = { id: "aa", name: "root", role: "admin" as const, createdAt: 0 };

let calls: { url: string; method: string; body: Record<string, unknown> | undefined }[];

beforeEach(() => {
  cleanup();
  calls = [];
  global.fetch = vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({
      url,
      method: init?.method ?? "GET",
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
    });
    return { ok: true, json: async () => ({ authenticated: true, account: ME }) };
  }) as never;
  useAuthStore.setState({ account: ME, osUser: "davindicode", host: "box", since: null });
});

/**
 * Your own password lives here rather than on a card in Settings, which is
 * the only reason a plain account was ever shown that list.
 */
describe("changing your own password from the account menu", () => {
  it("asks for the current one and sends it to your own account", async () => {
    render(<AccountPopup onClose={vi.fn()} />);
    await userEvent.click(screen.getByRole("button", { name: "Change password" }));

    const dialog = screen.getByRole("dialog", { name: /change password/i });
    // Three fields: the current one is required for your own, whoever you are.
    await userEvent.type(within(dialog).getByPlaceholderText("Current password"), "hunter2x");
    await userEvent.type(within(dialog).getByPlaceholderText("New password"), "hunter22");
    await userEvent.type(within(dialog).getByPlaceholderText("Confirm new password"), "hunter22");
    await userEvent.click(within(dialog).getByRole("button", { name: "Change" }));

    expect(calls).toContainEqual({
      url: "/api/auth/users/aa/password",
      method: "POST",
      body: { currentPassword: "hunter2x", newPassword: "hunter22" },
    });
  });

  it("will not send a confirmation that does not match", async () => {
    render(<AccountPopup onClose={vi.fn()} />);
    await userEvent.click(screen.getByRole("button", { name: "Change password" }));

    const dialog = screen.getByRole("dialog", { name: /change password/i });
    await userEvent.type(within(dialog).getByPlaceholderText("Current password"), "hunter2x");
    await userEvent.type(within(dialog).getByPlaceholderText("New password"), "hunter22");
    await userEvent.type(within(dialog).getByPlaceholderText("Confirm new password"), "hunter23");
    await userEvent.click(within(dialog).getByRole("button", { name: "Change" }));

    expect(screen.getByRole("alert")).toHaveTextContent("do not match");
    expect(calls.filter((c) => c.method === "POST")).toEqual([]);
  });
});
