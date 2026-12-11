import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("~/lib/api", () => ({ apiPost: vi.fn(async () => ({})) }));

const { default: InputBox } = await import("~/components/terminal/InputBox");
const { useAuthStore } = await import("~/stores/authStore");
const { useTerminalStore } = await import("~/stores/terminalStore");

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

/**
 * Claude Code and Codex print into the terminal's own scrollback instead of
 * taking the alternate screen, so no key sent to them scrolls anything. Their
 * keyboard reaches for whatever is holding that history instead.
 */
describe("scrolling a CLI that keeps no screen of its own", () => {
  const sendInput = vi.fn();

  function pane(session: Record<string, unknown>) {
    useTerminalStore.setState({ sessions: { t1: session } as never, sendInput });
  }

  beforeEach(() => {
    sendInput.mockReset();
  });

  it("scrolls the pane itself for claude on a plain tab", async () => {
    const scrollPages = vi.fn();
    pane({ terminal: { scrollPages } });
    await keyboard();
    await choose("main", "coding");

    await userEvent.click(screen.getByRole("button", { name: "PgUp" }));
    // The pane moves and the program is told nothing: it would ignore the
    // sequence anyway, and a key it ignores is a button that does nothing.
    expect(scrollPages).toHaveBeenCalledWith(-1);
    expect(sendInput).not.toHaveBeenCalled();
  });

  it("opens tmux's scrollback instead when the tab is attached to one", async () => {
    pane({ terminal: { scrollPages: vi.fn() }, tmuxSession: "work" });
    await keyboard();
    await choose("main", "coding");

    await userEvent.click(screen.getByRole("button", { name: "[ scroll" }));
    expect(sendInput).toHaveBeenCalledWith("t1", "\x02[");
  });

  it("leaves the paging to omp, which has a transcript of its own", async () => {
    const scrollPages = vi.fn();
    pane({ terminal: { scrollPages } });
    await keyboard();
    await choose("main", "coding");
    await choose("CLI: claude", "omp");

    await userEvent.click(screen.getByRole("button", { name: "PgUp" }));
    expect(sendInput).toHaveBeenCalledWith("t1", "\x1b[5~");
    expect(scrollPages).not.toHaveBeenCalled();
  });
});
