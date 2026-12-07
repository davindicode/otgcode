import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("~/lib/api", () => ({ apiPost: vi.fn(async () => ({})) }));

const { default: InputBox } = await import("~/components/terminal/InputBox");
const { useAuthStore } = await import("~/stores/authStore");

/** The keyboard drawer, open, for the tab `t1`. */
async function keyboard() {
  render(<InputBox sessionId="t1" />);
  await userEvent.click(screen.getByRole("button", { name: "keyboard" }));
}

/** The options behind a selector, by the value it is currently showing. */
async function options(value: string): Promise<string[]> {
  await userEvent.click(screen.getByRole("button", { name: value }));
  const items = within(screen.getByRole("menu")).getAllByRole("button");
  return items.map((b) => b.textContent ?? "");
}

/** Open the selector showing `value` and pick `option` from it. */
async function choose(value: string, option: string): Promise<void> {
  await userEvent.click(screen.getByRole("button", { name: value }));
  await userEvent.click(within(screen.getByRole("menu")).getByRole("button", { name: option }));
}

beforeEach(() => {
  cleanup();
  useAuthStore.setState({ hostOs: "linux" });
});

/**
 * The CLI is picked inside `coding` rather than being a mode of its own, so
 * the mode list stays the three things you are typing at.
 */
describe("the keyboard's mode list", () => {
  it("names what you are typing at, not which CLI", async () => {
    await keyboard();
    expect(await options("main")).toEqual(["main", "coding", "git"]);
  });

  it("swaps the keys when the CLI beside coding changes", async () => {
    await keyboard();
    await choose("main", "coding");

    // claude is the first vendor, so its keys are what `coding` opens on.
    expect(screen.getByRole("button", { name: "Alt+O" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Ctrl+Q" })).toBeNull();

    await choose("CLI: claude", "omp");

    // omp's approval key, which only it binds, and none of claude's.
    expect(screen.getByRole("button", { name: "Ctrl+Q" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Alt+O" })).toBeNull();
  });
});

/**
 * The host decides, never the browser: these buttons write bytes into a pty
 * on it, so what varies is what the program there binds.
 */
describe("keys the host spells differently", () => {
  it("sends pi's own WSL spelling of the queue keys on a WSL host", async () => {
    useAuthStore.setState({ hostOs: "wsl" });
    await keyboard();
    await choose("main", "coding");
    await choose("CLI: claude", "pi");

    // pi binds followUp to ctrl+q and dequeue to alt+q under WSL, where the
    // terminals Windows ships cannot send either of the defaults.
    expect(screen.getByRole("button", { name: "Ctrl+Q" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Alt+Q" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Alt+Enter" })).toBeNull();
  });

  it("sends the defaults everywhere else", async () => {
    await keyboard();
    await choose("main", "coding");
    await choose("CLI: claude", "pi");

    expect(screen.getByRole("button", { name: "Alt+Enter" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Alt+Q" })).toBeNull();
  });

  it("drops a command the host does not have, and swaps the ones it spells its own way", async () => {
    useAuthStore.setState({ hostOs: "macos" });
    render(<InputBox sessionId="t1" />);
    await userEvent.click(screen.getByRole("button", { name: "commands" }));

    // No GPU to ask about on a Mac, and `free` is Linux's.
    expect(screen.queryByRole("button", { name: "nvidia-smi" })).toBeNull();
    expect(screen.queryByRole("button", { name: "free -h" })).toBeNull();
    expect(screen.getByRole("button", { name: "vm_stat" })).toBeInTheDocument();
  });
});
