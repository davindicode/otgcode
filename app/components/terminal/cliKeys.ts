/**
 * Per-CLI keyboard buttons: the keys and slash commands each coding CLI binds.
 *
 * Separate from `combos.ts`, which encodes a modifier onto any key. These are
 * specific bindings read out of each CLI, so they are data rather than
 * encoding — and pure data, so a test can check the sequences instead of
 * someone pressing every button in a shell.
 */

import type { HostOs } from "~/stores/authStore";
import { comboSequence } from "./combos";

export interface QuickKey {
  label: string;
  key: string;
  title: string;
  /**
   * What this button is on a host where it differs, or `null` where it does
   * not exist there. Only the *host* matters: the button writes bytes into a
   * pty on it, so nothing on the phone gets a say — see `hostOs` on the
   * server. Two things vary in practice, and both are listed on the key
   * itself rather than in a per-platform table: what a CLI binds (pi spells
   * two of its own keys differently under WSL) and whether a shell command
   * exists (`free` and `nvidia-smi` are Linux's).
   */
  per?: Partial<Record<HostOs, Partial<Omit<QuickKey, "per">> | null>>;
}

/** The keys this host understands: substituted where it differs, dropped where it has none. */
export function forHost(keys: QuickKey[], os: HostOs): QuickKey[] {
  return keys.flatMap((k) => {
    const swap = k.per?.[os];
    if (swap === null) return [];
    return [swap ? { ...k, ...swap } : k];
  });
}

/** Ctrl+<letter> is that letter's code minus 64, which is the control code. */
export function ctrl(letter: string): string {
  return String.fromCharCode(letter.toUpperCase().charCodeAt(0) - 64);
}

/**
 * Keys pressed one after another, written in one go.
 *
 * A leader key is just the first of two: nothing about it needs a pause, and
 * the pty delivers both in the order they were written. `Esc Esc` already
 * worked this way.
 */
function chord(...keys: string[]): string {
  return keys.join("");
}

/**
 * opencode's leader, which almost all of its own bindings sit behind — so
 * `ctrl+x b` toggles the sidebar, and plain `ctrl+x` does nothing on its own.
 */
const OC = ctrl("x");

/** Claude Code uses the same prefix for a handful of its bindings. */
const CC = ctrl("x");

/**
 * The keys no program's keyboard can do without.
 *
 * Shown ahead of whatever is specific to the program, for both the coding CLIs
 * and git, because these are what a hand reaches for first: read the question,
 * move, confirm — or get out.
 *
 * Esc is the one that was missing. It is how you stop a generation in all
 * three CLIs, and how you leave a pager or a prompt; only `Esc Esc` was on the
 * row, and that is a different action — rewind in Claude, edit-previous in
 * Codex — so trying to stop with it also opened something. Tab is here for the
 * same reason in reverse: the CLI sets offered Shift+Tab while the plain form
 * of that key, which is completion, could not be pressed.
 *
 * Sequences come from the nav set rather than being respelled here, so DEL vs
 * BS and `CSI A` vs `SS3 A` are decided in one place. That lookup is by label,
 * and an unrecognised one falls through to sending the label as text — which
 * is why `cliKeys.test.ts` checks every one of these resolves.
 */
export const CODE_NAV_KEYS: QuickKey[] = [
  { label: "Enter", title: "Enter / confirm" },
  { label: "Esc", title: "Escape — stop generating, or leave a prompt or pager" },
  { label: "Tab", title: "Tab / complete" },
  { label: "Bksp", title: "Backspace" },
  { label: "↑", title: "Up — previous option" },
  { label: "↓", title: "Down — next option" },
  { label: "←", title: "Left" },
  { label: "→", title: "Right" },
].map((k) => ({ ...k, key: comboSequence(k.label, "none") }));

/**
 * What git needs beyond the shared keys.
 *
 * git pages by default — `log` and `diff` both open the pager unless it is
 * configured away — and the git keyboard used to be command chips and nothing
 * else, so there was no way to leave one. The arrows above scroll it; this
 * closes it.
 */
export const GIT_PAGER_KEYS: QuickKey[] = [
  { label: "q", key: "q", title: "Leave the pager — git log and diff page by default" },
];

/**
 * Paging back through a CLI's own transcript, without leaving its keyboard.
 *
 * Only four of the six have one to page. Which they are was measured rather
 * than assumed — each CLI was started on a pty and watched for `CSI ?1049h`,
 * the request for the alternate screen. agy, omp, pi and opencode take it, so
 * the history is theirs and only their own bindings move it. Claude Code and
 * Codex do not: they print into the terminal's ordinary scrollback, where no
 * key sent to the program scrolls anything — Claude's input handler drops
 * PageUp and PageDown explicitly. `InputBox` gives those two the scrollback's
 * own controls instead, which is why neither has keys here.
 *
 * Every sequence below is the default the installed build binds, read out of
 * its own table: pi's `docs/keybindings.md` (`tui.altScreen.*`), omp's
 * `app-keybindings.ts` (`app.transcript.*`) and opencode's keybind defaults
 * (`messages_*`). agy's two are the only inferred ones — it names
 * `navigation.page_up` and `navigation.page_down` as rebindable actions and
 * carries the stock viewport help text, `b/pgup` and `f/pgdn` — and a page
 * key that turns out to be bound elsewhere scrolls nothing rather than doing
 * something else, which is why inference is tolerable here and is not for a
 * key like Ctrl+L.
 *
 * Nothing here is spelled by hand: `comboSequence` already decides how a
 * modifier rides on PgUp or an arrow, and a second spelling of that is a
 * second thing to get wrong.
 */
const PAGE_KEYS: QuickKey[] = [
  { label: "PgUp", key: comboSequence("PgUp", "none"), title: "Scroll the transcript up a page" },
  { label: "PgDn", key: comboSequence("PgDn", "none"), title: "Scroll the transcript down a page" },
];

/**
 * Keys that mean the same thing in every one of these CLIs.
 *
 * Only two do. Ctrl+L and Esc Esc used to sit here and did not belong: Ctrl+L
 * clears the input in Claude, clears the view in Codex and agy, is bound to
 * nothing in opencode, opens the model picker in pi, and starts live voice
 * mode in omp — so a button offered as "clear" would record audio on one of
 * them. Esc Esc is a Claude and Codex binding and nothing elsewhere. Both are
 * in the vendor sets now, worded for the CLI they belong to.
 */
export const CODE_COMMON_KEYS: QuickKey[] = [
  { label: "Ctrl+C", key: ctrl("c"), title: "Interrupt — press twice to quit" },
  { label: "Ctrl+J", key: "\n", title: "Newline without sending" },
];

// Per-vendor CLI groups: keys and slash commands. The vendor name is also the
// command that starts it.
export interface CliVendor {
  name: string;
  /**
   * Whether it draws on the alternate screen, and so owns its own scrollback.
   * False means the terminal holds the history and the pane is what scrolls —
   * see the note on `PAGE_KEYS`.
   */
  altScreen: boolean;
  keys: QuickKey[];
  /**
   * Typed into the CLI *without* a trailing Enter.
   *
   * An Enter in the same write as the text does not submit: measured against
   * opencode, both `/help\n` and `/help\r` leave the command sitting in the
   * input box, while writing `/help` and then `\r` opens the palette and runs
   * it. So the command used to end up as prose in a prompt rather than a
   * command. The Enter button beside these chips is that second write.
   */
  slashCmds: { label: string; title: string; command: string }[];
}

export const CLI_VENDORS: CliVendor[] = [
  {
    name: "claude",
    altScreen: false,
    keys: [
      { label: "Shift+Tab", key: "\x1b[Z", title: "Cycle permission modes" },
      { label: "Ctrl+O", key: ctrl("o"), title: "Toggle the full transcript" },
      { label: "Ctrl+T", key: ctrl("t"), title: "Toggle the todo list" },
      { label: "Ctrl+R", key: ctrl("r"), title: "Search prompt history" },
      { label: "Alt+T", key: "\x1bt", title: "Toggle extended thinking" },
      { label: "Alt+P", key: "\x1bp", title: "Model picker" },
      { label: "Alt+O", key: "\x1bo", title: "Toggle fast mode" },
      // Its own prefix, like opencode's leader but for a handful of bindings.
      { label: "Ctrl+X Enter", key: chord(CC, "\r"), title: "Queue this message instead of sending it now" },
      { label: "Ctrl+X Ctrl+S", key: chord(CC, ctrl("s")), title: "Send now, ahead of the queue" },
      { label: "Ctrl+X Ctrl+K", key: chord(CC, ctrl("k")), title: "Stop every background agent" },
      { label: "Ctrl+X Ctrl+A", key: chord(CC, ctrl("a")), title: "Toggle the panel above the prompt" },
      { label: "Ctrl+_", key: ctrl("_"), title: "Undo the last turn" },
      { label: "Ctrl+S", key: ctrl("s"), title: "Stash the draft" },
      { label: "Ctrl+]", key: ctrl("]"), title: "Open the current artifact" },
      { label: "Ctrl+L", key: ctrl("l"), title: "Clear the input you are typing" },
      { label: "Esc Esc", key: "\x1b\x1b", title: "Rewind history" },
    ],
    slashCmds: [
      { label: "/clear", title: "Clear conversation context", command: "/clear" },
      { label: "/compact", title: "Compact conversation to save context", command: "/compact" },
      { label: "/cost", title: "Show token usage and cost", command: "/cost" },
      { label: "/help", title: "Show available commands", command: "/help" },
      { label: "/model", title: "Show or switch model", command: "/model" },
      { label: "/exit", title: "Exit Claude Code", command: "/exit" },
      { label: "/config", title: "Open config", command: "/config" },
      { label: "/memory", title: "Edit CLAUDE.md memory", command: "/memory" },
      { label: "/review", title: "Review a PR", command: "/review" },
      { label: "/context", title: "Show context window usage", command: "/context" },
      { label: "/resume", title: "Resume a past session", command: "/resume" },
      { label: "/agents", title: "Manage subagents", command: "/agents" },
      { label: "/status", title: "Show account and system status", command: "/status" },
      { label: "/rewind", title: "Rewind to an earlier point", command: "/rewind" },
      { label: "/vim", title: "Toggle vim mode", command: "/vim" },
    ],
  },
  {
    name: "codex",
    altScreen: false,
    keys: [
      { label: "Shift+Tab", key: "\x1b[Z", title: "Cycle approval modes" },
      { label: "Ctrl+O", key: ctrl("o"), title: "Copy the last response as Markdown" },
      { label: "Ctrl+V", key: ctrl("v"), title: "Attach the image on the clipboard" },
      { label: "Ctrl+T", key: ctrl("t"), title: "Toggle raw scrollback" },
      { label: "Ctrl+L", key: ctrl("l"), title: "Clear the transcript view" },
      { label: "Esc Esc", key: "\x1b\x1b", title: "Edit the previous message" },
    ],
    slashCmds: [
      { label: "/help", title: "Show available commands", command: "/help" },
      { label: "/model", title: "Show or switch model", command: "/model" },
      { label: "/exit", title: "Exit Codex", command: "/exit" },
      { label: "/clear", title: "Clear conversation", command: "/clear" },
      { label: "/approval", title: "Change approval mode", command: "/approval" },
      { label: "/review", title: "Review the working tree", command: "/review" },
      { label: "/compact", title: "Compact conversation", command: "/compact" },
    ],
  },
  {
    name: "agy",
    altScreen: true,
    keys: [
      { label: "Shift+Tab", key: "\x1b[Z", title: "Cycle execution modes — auto, plan, accept-edits" },
      ...PAGE_KEYS,
      // agy is the only one of the four that confirms a tool with a plain
      // letter: `confirm.yes` and `confirm.no` are bound to y and n, not to a
      // numbered list you arrow through. Without these two the keyboard could
      // watch it ask for permission and not answer.
      { label: "y", key: "y", title: "Approve the proposed tool or command" },
      { label: "n", key: "n", title: "Reject the proposed tool or command" },
      { label: "Ctrl+O", key: ctrl("o"), title: "Expand or collapse tool reasoning" },
      { label: "Ctrl+R", key: ctrl("r"), title: "Open the artifact review panel" },
      { label: "Shift+A", key: "A", title: "Approve every artifact — inside the review panel" },
      { label: "Ctrl+K", key: ctrl("k"), title: "Approve the waiting subagent action" },
      { label: "Alt+J", key: "\x1bj", title: "Jump to the next subagent waiting on you" },
      { label: "Alt+S", key: "\x1bs", title: "Open the swarm board" },
      { label: "Alt+X", key: "\x1bx", title: "Dismiss a finished swarm's row" },
      { label: "Ctrl+G", key: ctrl("g"), title: "Compose the prompt in $EDITOR" },
      { label: "Ctrl+Y", key: ctrl("y"), title: "Yank the selection" },
      { label: "Ctrl+_", key: ctrl("_"), title: "Undo the last edit" },
      { label: "Shift+↑", key: "\x1b[1;2A", title: "Scroll up half a page" },
      { label: "Shift+↓", key: "\x1b[1;2B", title: "Scroll down half a page" },
      { label: "Ctrl+Home", key: "\x1b[1;5H", title: "Jump to the top" },
      { label: "Ctrl+End", key: "\x1b[1;5F", title: "Jump to the bottom" },
      { label: "Ctrl+L", key: ctrl("l"), title: "Clear and redraw the screen" },
    ],
    slashCmds: [
      { label: "/help", title: "Commands and shortcuts", command: "/help" },
      { label: "/clear", title: "Clear the terminal and reset context", command: "/clear" },
      { label: "/compact", title: "Summarise the conversation to free context", command: "/compact" },
      { label: "/context", title: "Context usage", command: "/context" },
      { label: "/model", title: "Choose the reasoning model", command: "/model" },
      { label: "/effort", title: "Reasoning effort level", command: "/effort" },
      { label: "/plan", title: "Draft a reviewable implementation plan", command: "/plan" },
      { label: "/diff", title: "Diff viewer", command: "/diff" },
      { label: "/agents", title: "Agent manager and background subagents", command: "/agents" },
      { label: "/permissions", title: "Tool permissions", command: "/permissions" },
      { label: "/artifact", title: "Artifact review panel", command: "/artifact" },
      { label: "/tasks", title: "Background shell execution logs", command: "/tasks" },
      { label: "/resume", title: "Pick a previous thread", command: "/resume" },
      { label: "/rewind", title: "Roll back to an earlier message", command: "/rewind" },
      { label: "/usage", title: "Model quota usage", command: "/usage" },
      { label: "/config", title: "Settings editor", command: "/config" },
      { label: "/exit", title: "Close the session", command: "/exit" },
    ],
  },
  {
    // omp is a fork of pi, which is why the two share a command-id scheme
    // (`tui.editor.*`, `app.message.*`) and most of their chords.
    name: "omp",
    altScreen: true,
    keys: [
      { label: "Shift+Tab", key: "\x1b[Z", title: "Cycle the thinking level" },
      ...PAGE_KEYS,
      { label: "Ctrl+↑", key: comboSequence("↑", "ctrl"), title: "Scroll the transcript up one line" },
      { label: "Ctrl+↓", key: comboSequence("↓", "ctrl"), title: "Scroll the transcript down one line" },
      { label: "Alt+PgUp", key: comboSequence("PgUp", "alt"), title: "Scroll to the previous prompt you sent" },
      { label: "Alt+PgDn", key: comboSequence("PgDn", "alt"), title: "Scroll to the next prompt you sent" },
      { label: "Alt+/", key: "\x1b/", title: "Find text in the transcript" },
      // Approvals, which is the thing you most need a button for: omp asks
      // before a tool call and this is what says yes. Ctrl+Q rather than the
      // Ctrl+Enter it is also bound to, because Ctrl+Enter has no agreed
      // encoding terminals send. omp binds both keys to approve and to
      // send-follow-up, approve first, so it is one button for either.
      { label: "Ctrl+Q", key: ctrl("q"), title: "Approve a pending tool call, or send a follow-up" },
      { label: "Alt+Shift+P", key: "\x1bP", title: "Toggle plan mode" },
      { label: "Ctrl+O", key: ctrl("o"), title: "Expand or collapse tool output" },
      { label: "Ctrl+T", key: ctrl("t"), title: "Show or hide thinking blocks" },
      { label: "Ctrl+P", key: ctrl("p"), title: "Cycle between your role models" },
      { label: "Alt+M", key: "\x1bm", title: "Open the model picker and assign roles" },
      { label: "Alt+A", key: "\x1ba", title: "Open the Agent Hub" },
      { label: "Ctrl+R", key: ctrl("r"), title: "Search your prompt history" },
      { label: "Alt+R", key: "\x1br", title: "Retry the last failed turn" },
      { label: "Alt+↑", key: "\x1b[1;3A", title: "Pull the last queued message back into the prompt" },
      { label: "Ctrl+G", key: ctrl("g"), title: "Edit the draft in $EDITOR" },
      { label: "Ctrl+U", key: ctrl("u"), title: "Delete to the start of the line" },
      { label: "Ctrl+Y", key: ctrl("y"), title: "Paste back the last deleted text" },
      // Ctrl+L is live voice mode here, not clear — see CODE_COMMON_KEYS.
      { label: "Ctrl+Home", key: "\x1b[1;5H", title: "Jump to the start of the transcript" },
      { label: "Ctrl+End", key: "\x1b[1;5F", title: "Jump to the end of the transcript" },
    ],
    slashCmds: [
      { label: "/help", title: "Show keyboard shortcuts and remaps", command: "/hotkeys" },
      { label: "/clear", title: "Clear the context, keep the session", command: "/clear" },
      { label: "/compact", title: "Summarise older history to free context", command: "/compact" },
      { label: "/context", title: "Show what is using the context window", command: "/context" },
      { label: "/model", title: "Model picker and role assignment", command: "/model" },
      { label: "/effort", title: "Set the thinking level", command: "/effort" },
      { label: "/plan", title: "Plan and wait for approval before changing anything", command: "/plan" },
      { label: "/git", title: "Diffs, staging and a commit box", command: "/git" },
      { label: "/commit", title: "Commit only what this session changed", command: "/commit" },
      { label: "/review", title: "Review local changes, a commit or a PR", command: "/review" },
      { label: "/tree", title: "Session tree — switch branch", command: "/tree" },
      { label: "/hub", title: "Agent Hub — live and finished subagents", command: "/hub" },
      { label: "/todo", title: "Show omp's todo list", command: "/todo" },
      { label: "/tools", title: "Tools omp can use right now", command: "/tools" },
      { label: "/usage", title: "Provider usage and limits", command: "/usage" },
      { label: "/settings", title: "Open the settings menu", command: "/settings" },
      { label: "/exit", title: "Quit omp", command: "/exit" },
    ],
  },
  {
    name: "pi",
    altScreen: true,
    keys: [
      { label: "Shift+Tab", key: "\x1b[Z", title: "Cycle the thinking level" },
      ...PAGE_KEYS,
      // Ctrl+Shift, not Ctrl: pi also binds the plain Ctrl+arrow form, but
      // only on Windows and WSL, and Ctrl+arrow is a line-scroll nowhere else.
      // Its transcript search is left out on purpose — Ctrl+Shift+F has no
      // encoding a terminal can send that Ctrl+F does not, and pi binds plain
      // Ctrl+F to moving the cursor right.
      { label: "Ctrl+Shift+↑", key: comboSequence("↑", "ctrl+shift"), title: "Scroll to the previous prompt you sent" },
      { label: "Ctrl+Shift+↓", key: comboSequence("↓", "ctrl+shift"), title: "Scroll to the next prompt you sent" },
      { label: "Ctrl+T", key: ctrl("t"), title: "Toggle thinking" },
      { label: "Ctrl+O", key: ctrl("o"), title: "Expand tool output" },
      { label: "Ctrl+L", key: ctrl("l"), title: "Open the model picker" },
      { label: "Ctrl+P", key: ctrl("p"), title: "Cycle models forward" },
      // A steering message interrupts the remaining tools; this queues one to
      // wait until the work finishes instead. Esc + Enter is the other half.
      // pi binds both of these to something else under WSL, where the
      // terminals Windows ships cannot send Alt+Enter or Alt+Up.
      {
        label: "Alt+Enter",
        key: "\x1b\r",
        title: "Queue a follow-up for after the work finishes",
        per: { wsl: { label: "Ctrl+Q", key: ctrl("q") } },
      },
      {
        label: "Alt+↑",
        key: "\x1b[1;3A",
        title: "Pull a queued message back into the prompt",
        per: { wsl: { label: "Alt+Q", key: "\x1bq" } },
      },
      { label: "Ctrl+X", key: ctrl("x"), title: "Copy the message" },
      { label: "Ctrl+R", key: ctrl("r"), title: "Rename the session" },
      { label: "Ctrl+G", key: ctrl("g"), title: "Open the draft in your external editor" },
      { label: "Ctrl+]", key: ctrl("]"), title: "Jump forward" },
      { label: "Ctrl+U", key: ctrl("u"), title: "Delete to the start of the line" },
      { label: "Ctrl+Y", key: ctrl("y"), title: "Yank" },
      { label: "Ctrl+W", key: ctrl("w"), title: "Delete the previous word" },
      { label: "Ctrl+Home", key: "\x1b[1;5H", title: "Jump to the top" },
      { label: "Ctrl+End", key: "\x1b[1;5F", title: "Jump to the bottom" },
    ],
    slashCmds: [
      { label: "/hotkeys", title: "View active shortcuts", command: "/hotkeys" },
      { label: "/new", title: "Start a new session", command: "/new" },
      { label: "/tree", title: "Open the session tree navigator", command: "/tree" },
      { label: "/fork", title: "Fork the current session", command: "/fork" },
      { label: "/resume", title: "Open the session resume picker", command: "/resume" },
      { label: "/scoped-models", title: "Open the scoped models selector", command: "/scoped-models" },
      { label: "/settings", title: "Access settings", command: "/settings" },
      { label: "/reload", title: "Apply keybinding changes", command: "/reload" },
    ],
  },
  {
    name: "opencode",
    altScreen: true,
    keys: [
      ...PAGE_KEYS,
      { label: "Ctrl+Alt+U", key: `\x1b${ctrl("u")}`, title: "Scroll the transcript up half a page" },
      { label: "Ctrl+Alt+D", key: `\x1b${ctrl("d")}`, title: "Scroll the transcript down half a page" },
      { label: "Home", key: comboSequence("Home", "none"), title: "Jump to the first message" },
      { label: "End", key: comboSequence("End", "none"), title: "Jump to the last message" },
      // Everything with a leader is `ctrl+x` then the key. The previous set
      // here was the old Go TUI's, where these were plain Ctrl chords — on the
      // current build every one of them did something else or nothing at all,
      // and `Ctrl+X` alone was labelled "cancel generation" when it is the
      // leader. Escape is what interrupts.
      { label: "Ctrl+X B", key: chord(OC, "b"), title: "Toggle the sidebar" },
      { label: "Ctrl+P", key: ctrl("p"), title: "Command palette" },
      { label: "Ctrl+X N", key: chord(OC, "n"), title: "New session" },
      { label: "Ctrl+X L", key: chord(OC, "l"), title: "List sessions" },
      { label: "Ctrl+X M", key: chord(OC, "m"), title: "List models" },
      { label: "Ctrl+X A", key: chord(OC, "a"), title: "List agents" },
      { label: "Ctrl+X C", key: chord(OC, "c"), title: "Compact the session" },
      { label: "Ctrl+X E", key: chord(OC, "e"), title: "Open the external editor" },
      { label: "Ctrl+X U", key: chord(OC, "u"), title: "Undo the last message" },
      { label: "Ctrl+X R", key: chord(OC, "r"), title: "Redo" },
      { label: "Ctrl+X Y", key: chord(OC, "y"), title: "Copy the message" },
      { label: "Ctrl+X G", key: chord(OC, "g"), title: "Session timeline" },
      { label: "Ctrl+X S", key: chord(OC, "s"), title: "View status" },
      { label: "Ctrl+R", key: ctrl("r"), title: "Rename the session" },
      { label: "Ctrl+T", key: ctrl("t"), title: "Cycle model variants" },
    ],
    slashCmds: [
      { label: "/help", title: "Show available commands", command: "/help" },
      { label: "/exit", title: "Exit OpenCode", command: "/exit" },
      { label: "/clear", title: "Clear conversation", command: "/clear" },
      { label: "/compact", title: "Compact context", command: "/compact" },
    ],
  },
];
