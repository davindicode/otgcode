import { useCallback, useEffect, useRef, useState } from "react";
import RefreshIcon from "~/components/RefreshIcon";
import { apiPost } from "~/lib/api";
import { readCommitDraft, writeCommitDraft } from "~/lib/drafts";
import { errorMessage } from "~/lib/errors";
import { shellQuote } from "~/lib/shell";
import { useAuthStore } from "~/stores/authStore";
import { isTabVisible, useTabsStore } from "~/stores/tabsStore";
import { useTerminalStore } from "~/stores/terminalStore";
import { showToast } from "~/stores/toastStore";
import { useWorkspaceStore } from "~/stores/workspaceStore";
import CommandChips, { type Chip } from "./CommandChips";
import { CLI_VENDORS, CODE_COMMON_KEYS, CODE_NAV_KEYS, forHost, GIT_PAGER_KEYS, type QuickKey } from "./cliKeys";
import {
  COMBO_MODES,
  COMBO_SETS,
  type ComboMode,
  type ComboSet,
  comboSequence,
  FN_COMBO_KEYS,
  NAV_COMBO_KEYS,
  SYMBOL_COMBO_KEYS,
} from "./combos";
import DropUpSelect from "./DropUpSelect";
import { dragScroll, wheelScroll } from "./dragScroll";

interface QuickKeyGroup {
  label: string;
  title: string;
  keys: QuickKey[];
}

const TERMINAL_GROUPS: QuickKeyGroup[] = [
  {
    label: "commands",
    title: "Common commands (executed immediately)",
    keys: [
      { label: "ls", key: "ls\n", title: "List files" },
      { label: "ls -la", key: "ls -la\n", title: "List all files detailed" },
      { label: "pwd", key: "pwd\n", title: "Print working directory" },
      { label: "top", key: "top\n", title: "Process monitor" },
      { label: "htop", key: "htop\n", title: "Interactive process monitor" },
      { label: "df -h", key: "df -h\n", title: "Disk usage" },
      // The three that are Linux's. macOS answers the first two differently
      // and has no answer at all for a GPU, so there is no button for it.
      {
        label: "free -h",
        key: "free -h\n",
        title: "Memory usage",
        per: { macos: { label: "vm_stat", key: "vm_stat\n" } },
      },
      { label: "nvidia-smi", key: "nvidia-smi\n", title: "GPU status", per: { macos: null } },
      {
        label: "lscpu",
        key: "lscpu\n",
        title: "CPU info",
        per: { macos: { label: "sysctl cpu", key: "sysctl -n machdep.cpu.brand_string\n" } },
      },
      { label: "whoami", key: "whoami\n", title: "Current user" },
      { label: "uptime", key: "uptime\n", title: "System uptime" },
    ],
  },
];

// Git quick action commands
const GIT_QUICK_CMDS: { label: string; title: string; command: string }[] = [
  { label: "status", title: "git status", command: "git status\n" },
  { label: "log", title: "git log --oneline -10", command: "git log --oneline -10\n" },
  { label: "diff", title: "git diff", command: "git diff\n" },
  { label: "add .", title: "git add . (stage all)", command: "git add .\n" },
  { label: "fetch", title: "git fetch", command: "git fetch\n" },
  { label: "pull", title: "git pull", command: "git pull\n" },
  { label: "push", title: "git push", command: "git push\n" },
  { label: "stash", title: "git stash", command: "git stash\n" },
  { label: "stash pop", title: "git stash pop", command: "git stash pop\n" },
  { label: "branch", title: "git branch (list branches)", command: "git branch\n" },
];

// Tab IDs
// Matches the .drawer transition in app.css.
const DRAWER_MS = 280;

// Controls for the session a tmux tab is attached to. No session list or
// switch: the tab is bound to one session and choosing one happens in the +
// picker. No detach either — closing the tab detaches, and the session keeps
// running, which is the whole point of it.
/**
 * General tmux control, kept in the top line rather than in a group: every
 * group can open a list or a prompt, and Esc is the way back out of all of
 * them. Which group is selected should not decide whether you can leave.
 */
const TMUX_GENERAL_KEYS: QuickKey[] = [
  // Not copy mode: Escape cancels it under `mode-keys emacs` and only clears
  // the selection under vi. `q` in the scroll group leaves it either way.
  { label: "Esc", key: "\x1b", title: "Leave a tmux list or prompt" },
  { label: "Enter", key: "\r", title: "Confirm" },
  /**
   * Yes, for the `(y/n)` that tmux puts in front of anything it cannot undo.
   *
   * Up here rather than beside a kill because the two kills are in different
   * groups and the answer is the same for both — the reason Esc is up here. It
   * has to be `y`: tmux's `confirm-before` takes that key and reads Enter as
   * no, so the row offered no way through its own prompt and both kill keys
   * did nothing at all.
   */
  { label: "y", key: "y", title: "Answer yes to a tmux (y/n) prompt" },
  // And no, for both tmux's prompt and the (y/n) a coding CLI running inside
  // this tab puts up — a tmux tab shows these keys instead of a CLI keyboard,
  // so this row is the only way to answer one.
  { label: "n", key: "n", title: "Answer no to a (y/n) prompt" },
];

// Grouped by what each control acts on, one group shown at a time.
const TMUX_GROUPS: { label: string; keys: QuickKey[] }[] = [
  {
    label: "windows",
    keys: [
      { label: "c new", key: "\x02c", title: "New window" },
      { label: "n next", key: "\x02n", title: "Next window" },
      { label: "p prev", key: "\x02p", title: "Previous window" },
      { label: "l last", key: "\x02l", title: "Last window used" },
      { label: ", rename", key: "\x02,", title: "Rename this window" },
      { label: "& kill", key: "\x02&", title: "Kill this window — asks first, answer y" },
      { label: "w list", key: "\x02w", title: "List windows — Esc to leave" },
    ],
  },
  {
    label: "panes",
    keys: [
      { label: '" hsplit', key: '\x02"', title: "Split horizontally" },
      { label: "% vsplit", key: "\x02%", title: "Split vertically" },
      // Directional selection is the only way around a split layout that does
      // not involve counting, and a phone has no prefix-and-arrow to press.
      { label: "←", key: "\x02\x1b[D", title: "Select the pane to the left" },
      { label: "→", key: "\x02\x1b[C", title: "Select the pane to the right" },
      { label: "↑", key: "\x02\x1b[A", title: "Select the pane above" },
      { label: "↓", key: "\x02\x1b[B", title: "Select the pane below" },
      { label: "o next", key: "\x02o", title: "Next pane in order" },
      { label: "; last", key: "\x02;", title: "Last pane used" },
      { label: "space", key: "\x02 ", title: "Next layout" },
      { label: "z zoom", key: "\x02z", title: "Toggle zoom on this pane" },
      { label: "x kill", key: "\x02x", title: "Kill this pane — asks first, answer y" },
    ],
  },
  /**
   * Scrolling this pane's output, which is copy mode whether or not you came
   * for the copying. It is its own group because reading back through a build
   * log is not the same errand as copying a line out of it, and the keys that
   * do it were sitting behind a tab labelled `copy`.
   *
   * Only the entry carries the prefix; the rest are the keys copy mode itself
   * reads. All of them are bound the same way in both `copy-mode` and
   * `copy-mode-vi`, so none of them depends on how `mode-keys` is set:
   * PPage/NPage page, Ctrl+arrow scrolls a line, and `q` cancels.
   */
  {
    label: "scroll",
    keys: [
      { label: "[ scroll", key: "\x02[", title: "Scroll back through this pane's output" },
      { label: "PgUp", key: "\x1b[5~", title: "Page up" },
      { label: "PgDn", key: "\x1b[6~", title: "Page down" },
      { label: "↑ line", key: "\x1b[1;5A", title: "Scroll up one line" },
      { label: "↓ line", key: "\x1b[1;5B", title: "Scroll down one line" },
      { label: "q exit", key: "q", title: "Leave scroll mode" },
    ],
  },
  /**
   * What is left of copy mode once scrolling has its own group: finding a line
   * and pasting one back.
   *
   * `find`, not `copy`, because no key here can copy and none can be added.
   * Selecting and copying are the two things tmux binds with nothing in common
   * between the tables — `C-Space` then `M-w` under emacs, `Space` then `Enter`
   * under vi, and emacs reads that `Space` as page-down — so a button would do
   * one of two different things depending on a setting nobody here can see.
   * What does copy in both is a drag: `MouseDragEnd1Pane` is
   * `copy-pipe-and-cancel` in each table, so selecting with a finger is the
   * mode-independent way and the group is named for the half that is keys.
   *
   * `n` and `N` walk the matches in either key table. The prompt that starts a
   * search does not — `/` and `?` are vi's, and `mode-keys emacs` puts it on
   * Ctrl+R — so both are offered and each says which it is. Not emacs's
   * forward search: that is Ctrl+S, which outside copy mode is XOFF, and a
   * mistap would stop the terminal's output with nothing on screen saying why.
   */
  {
    label: "find",
    keys: [
      { label: "? up", key: "?", title: "Search backward — vi mode-keys" },
      { label: "/ down", key: "/", title: "Search forward — vi mode-keys" },
      { label: "^R find", key: "\x12", title: "Search backward — emacs mode-keys" },
      { label: "n next", key: "n", title: "Next match" },
      { label: "N prev", key: "N", title: "Previous match" },
      { label: "] paste", key: "\x02]", title: "Paste the tmux buffer" },
    ],
  },
  {
    label: "session",
    keys: [
      { label: "$ rename", key: "\x02$", title: "Rename this session" },
      { label: ": cmd", key: "\x02:", title: "tmux command prompt — Esc to leave" },
      { label: "? keys", key: "\x02?", title: "List tmux key bindings — Esc to leave" },
    ],
  },
];

const TMUX_TAB = "__tmux__";

/**
 * Keys that scroll the pane rather than being sent to it.
 *
 * Claude Code and Codex keep no screen of their own — they print into the
 * terminal's ordinary scrollback — so nothing written to the pty scrolls
 * them, and the thing holding that history is the terminal. A NUL-prefixed
 * label is a sequence no key produces, so `handleQuickKey` can tell these
 * two apart from the hundreds that really are bytes.
 */
const PANE_SCROLL = { up: "\0pane-up", down: "\0pane-down" };
const KB_TAB = "__keyboard__";

/**
 * What the keyboard's bottom row is showing. One list, because a modifier set,
 * a coding CLI and git are all "a bar of keys with something above it" — they
 * were four tabs duplicating the same two rows.
 *
 * Three entries, not one per CLI: `coding` picks the CLI in a second selector
 * beside it, the way `main` picks its key set. Six vendors in this list made
 * it eight long and buried `git` behind them, while the thing they have in
 * common — a coding CLI's keyboard — had no name on screen.
 */
type KbMode = "main" | "coding" | "git";

/** The git form line, chosen the way a combo modifier is. */
type GitForm = "commit" | "config";
const GIT_FORMS: { id: GitForm; label: string }[] = [
  { id: "commit", label: "commit" },
  { id: "config", label: "config" },
];
const CD_TAB = "__cd__";

/**
 * The command-line helpers for one terminal or tmux tab.
 *
 * One instance per tab, not one shared instance bound to whichever tab is
 * active: the open drawer, the typed text, the picked CLI and the cd listing
 * are all things a tab should keep while you work in another one.
 */
export default function InputBox({ sessionId }: { sessionId: string }) {
  const [text, setText] = useState("");
  const [activeGroup, setActiveGroup] = useState<string | null>(null);
  // What is currently painted. Lags `activeGroup` on close so the drawer can
  // animate shut instead of vanishing.
  const [drawerGroup, setDrawerGroup] = useState<string | null>(null);
  const customCommands = useWorkspaceStore((s) => s.customCommands);
  const hiddenCommands = useWorkspaceStore((s) => s.hiddenCommands);
  const addCommand = useWorkspaceStore((s) => s.addCommand);
  const removeCommand = useWorkspaceStore((s) => s.removeCommand);
  const restoreCommand = useWorkspaceStore((s) => s.restoreCommand);
  const customSlash = useWorkspaceStore((s) => s.customSlash);
  const hiddenSlash = useWorkspaceStore((s) => s.hiddenSlash);
  const addSlash = useWorkspaceStore((s) => s.addSlash);
  const removeSlash = useWorkspaceStore((s) => s.removeSlash);
  const restoreSlash = useWorkspaceStore((s) => s.restoreSlash);
  const [tmuxGroup, setTmuxGroup] = useState(TMUX_GROUPS[0].label);
  const [cdDirs, setCdDirs] = useState<string[]>([]);
  const [cdLoading, setCdLoading] = useState(false);
  /** Why the picker has nothing to show, when that is the answer. */
  const [cdError, setCdError] = useState<string | null>(null);
  const [comboMode, setComboMode] = useState<ComboMode>("none");
  const [kbMode, setKbMode] = useState<KbMode>("main");
  /** Which set of keys `main` is showing. Only it has sets. */
  const [keySet, setKeySet] = useState<ComboSet>("nav");
  /** Which CLI `coding` is showing. Kept while you visit another mode. */
  const [cliName, setCliName] = useState(CLI_VENDORS[0].name);
  const [gitForm, setGitForm] = useState<GitForm>("commit");
  /** Which window this tab's tmux client is on, as tmux reports it. */
  const [tmuxWindow, setTmuxWindow] = useState<string | null>(null);
  const [windowTarget, setWindowTarget] = useState("");
  // Seeded from the browser: see `writeCommitDraft`. The rest of this
  // component's state is deliberately not.
  const [gitCommitMsg, setGitCommitMsg] = useState(() => readCommitDraft(sessionId) ?? "");
  const [gitConfigName, setGitConfigName] = useState("");
  const [gitConfigEmail, setGitConfigEmail] = useState("");
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (activeGroup) {
      setDrawerGroup(activeGroup);
      return;
    }
    const timer = setTimeout(() => setDrawerGroup(null), DRAWER_MS);
    return () => clearTimeout(timer);
  }, [activeGroup]);
  const sendInput = useTerminalStore((s) => s.sendInput);
  const pasteInput = useTerminalStore((s) => s.pasteInput);
  const runInput = useTerminalStore((s) => s.runInput);
  const resetModes = useTerminalStore((s) => s.resetModes);
  const setCdCwd = useTerminalStore((s) => s.setCdCwd);
  const sessions = useTerminalStore((s) => s.sessions);
  /**
   * Whether this tab is the one its pane is drawing — which is what makes this
   * drawer visible. Not the focused tab: in a split the other pane's keyboard
   * is on screen too, and its listing goes stale the same way.
   */
  const visible = useTabsStore((s) => isTabVisible(s, sessionId));
  // Which keys and commands this host understands — see `forHost`.
  const hostOs = useAuthStore((s) => s.hostOs);

  // Close vendor dropdown on outside click

  const session = sessions[sessionId] ?? null;
  // A tmux tab runs tmux as its process, so this is also "am I in tmux".
  const tmuxSession = session?.tmuxSession;
  const cdCwd = session?.cdCwd ?? "";

  // --- Handlers ---
  /**
   * Put what was typed into the program's own input, and stop there.
   *
   * `pasteInput`, not `runInput`: Enter is not ours to send. A TUI's prompt is
   * somewhere to draft in — send a paragraph, read it back, send another, and
   * submit when it reads right — and a tmux session keeps that draft across a
   * reconnect. Appending Enter took that away and submitted on every Send.
   * Enter is a key on the row below, so sending it is one tap when it is
   * wanted.
   *
   * The text goes as written, trailing newlines and all: a newline inside a
   * paste is a newline, and the only ones in there are the ones that were
   * typed.
   */
  const handleSend = () => {
    if (!sessionId || !text.trim()) return;
    pasteInput(sessionId, text);
    setText("");
    textareaRef.current?.focus();
  };

  /** The one input field that outlives the page, so every edit goes through here. */
  const editCommitMsg = (message: string) => {
    setGitCommitMsg(message);
    writeCommitDraft(sessionId, message);
  };

  const commitGit = () => {
    const message = gitCommitMsg.trim();
    if (!sessionId || !message) return;
    runInput(sessionId, `git commit -m ${shellQuote(message)}`);
    editCommitMsg("");
  };

  const setGitIdentity = () => {
    if (!sessionId) return;
    if (gitConfigName.trim()) runInput(sessionId, `git config --global user.name ${shellQuote(gitConfigName.trim())}`);
    if (gitConfigEmail.trim())
      runInput(sessionId, `git config --global user.email ${shellQuote(gitConfigEmail.trim())}`);
  };

  /**
   * A key, and only ever a key: these are short vetted sequences that are
   * supposed to reach the program's own bindings. Text the user wrote goes
   * through `runInput` instead, which is the difference that stops a
   * sentence from being read as a burst of keystrokes.
   */
  const handleQuickKey = useCallback(
    (key: string) => {
      if (!sessionId) return;
      if (key === PANE_SCROLL.up || key === PANE_SCROLL.down) {
        useTerminalStore.getState().sessions[sessionId]?.terminal?.scrollPages(key === PANE_SCROLL.up ? -1 : 1);
        return;
      }
      sendInput(sessionId, key);
    },
    [sessionId, sendInput],
  );

  // Long-press repeat with scroll detection
  const repeatRef = useRef<{
    timeout: ReturnType<typeof setTimeout>;
    interval: ReturnType<typeof setInterval> | null;
    fired: boolean;
    startX: number;
    startY: number;
  } | null>(null);

  const startRepeat = useCallback(
    (key: string, x: number, y: number) => {
      const timeout = setTimeout(() => {
        if (!repeatRef.current) return;
        repeatRef.current.fired = true;
        handleQuickKey(key);
        const interval = setInterval(() => handleQuickKey(key), 80);
        if (repeatRef.current) repeatRef.current.interval = interval;
      }, 120);
      repeatRef.current = { timeout, interval: null, fired: false, startX: x, startY: y };
    },
    [handleQuickKey],
  );

  const cancelRepeat = useCallback(() => {
    if (repeatRef.current) {
      clearTimeout(repeatRef.current.timeout);
      // null until the hold actually starts repeating.
      if (repeatRef.current.interval) clearInterval(repeatRef.current.interval);
      repeatRef.current = null;
    }
  }, []);

  const finishRepeat = useCallback(
    (key: string) => {
      if (repeatRef.current && !repeatRef.current.fired) handleQuickKey(key);
      cancelRepeat();
    },
    [handleQuickKey, cancelRepeat],
  );

  const handlePointerMove = useCallback(
    (e: React.PointerEvent) => {
      if (!repeatRef.current) return;
      if (Math.abs(e.clientX - repeatRef.current.startX) > 10 || Math.abs(e.clientY - repeatRef.current.startY) > 10) {
        cancelRepeat();
      }
    },
    [cancelRepeat],
  );

  const repeatProps = (key: string) => ({
    onPointerDown: (e: React.PointerEvent) => {
      e.preventDefault();
      startRepeat(key, e.clientX, e.clientY);
    },
    onPointerMove: handlePointerMove,
    onPointerUp: () => finishRepeat(key),
    onPointerLeave: cancelRepeat,
    onPointerCancel: cancelRepeat,
    onContextMenu: (e: React.MouseEvent) => e.preventDefault(),
  });

  const modeLabel = comboMode === "none" ? "" : (COMBO_MODES.find((m) => m.id === comboMode)?.label ?? "");

  // One keyboard per thing you are typing at: the terminal itself, a coding
  // CLI, or git. What each one is showing — a key set, a vendor, a git form —
  // is a selector of its own to the right, so this list stays three long.
  const KB_MODES: { id: KbMode; label: string }[] = [
    { id: "main", label: "main" },
    { id: "coding", label: "coding" },
    { id: "git", label: "git" },
  ];
  // Which keys `main` is showing, and nothing when another keyboard is up.
  const comboSet = kbMode === "main" ? keySet : null;
  const vendor = kbMode === "coding" ? (CLI_VENDORS.find((v) => v.name === cliName) ?? CLI_VENDORS[0]) : undefined;

  /**
   * Keys for whichever program's keyboard is up — the shared ones first.
   *
   * git used to get none of these: its row was command chips and nothing else,
   * so a `git log` that opened the pager left no way out of it, and a `pull`
   * that opened an editor or a `push` that asked for a name could not be
   * answered without switching keyboards.
   */
  /**
   * Scrolling for a CLI that has no transcript of its own to scroll.
   *
   * Four of the six draw on the alternate screen and carry their own paging
   * keys — see `PAGE_KEYS` in `cliKeys`. Claude Code and Codex do not, so
   * what holds their history is tmux on a tmux tab and the browser's terminal
   * on a plain one, and this is the only set here aimed at something other
   * than the program. Without it the two most-used CLIs were the two their
   * own keyboard could not scroll, and reading back meant switching to the
   * main keyboard mid-answer.
   */
  const scrollbackKeys: QuickKey[] = tmuxSession
    ? [
        // tmux holds it, and its scrollback is a mode you enter. The same
        // keys as `main`'s scroll group, because it is the same scrollback.
        { label: "[ scroll", key: "\x02[", title: "Open tmux's scrollback — this CLI keeps none of its own" },
        { label: "PgUp", key: "\x1b[5~", title: "Page up, once the scrollback is open" },
        { label: "PgDn", key: "\x1b[6~", title: "Page down" },
        { label: "q exit", key: "q", title: "Leave the scrollback" },
      ]
    : [
        { label: "PgUp", key: PANE_SCROLL.up, title: "Page up through this pane's output" },
        { label: "PgDn", key: PANE_SCROLL.down, title: "Page down through this pane's output" },
      ];

  const programKeys: QuickKey[] | null = vendor
    ? forHost(
        [...CODE_NAV_KEYS, ...CODE_COMMON_KEYS, ...(vendor.altScreen ? [] : scrollbackKeys), ...vendor.keys],
        hostOs,
      )
    : kbMode === "git"
      ? [...CODE_NAV_KEYS, ...GIT_PAGER_KEYS]
      : null;

  /** The bottom row's keys for the current combo set, modifier already applied. */
  /** `Ctrl+A`, or `A — sends "a"` where a key and its output differ visibly. */
  const sentLabel = (label: string, seq: string) =>
    seq.length === 1 && seq >= " " && seq !== label ? `${label} — sends "${seq}"` : label;

  const comboKeys = (): { label: string; seq: string; title: string }[] => {
    if (comboSet === "numbers") {
      return "0123456789".split("").map((ch) => ({
        label: ch,
        seq: comboSequence(ch, comboMode),
        title: sentLabel(`${modeLabel}${ch}`, comboSequence(ch, comboMode)),
      }));
    }
    if (comboSet === "letters") {
      return "ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("").map((ch) => ({
        // Labelled with the key, like a keyboard: `A` sends `a` unmodified.
        label: ch,
        seq: comboSequence(ch, comboMode),
        // A key labelled `A` that sends `a` is worth spelling out; a control
        // code is not, so only a printable result is named.
        title: sentLabel(`${modeLabel}${ch}`, comboSequence(ch, comboMode)),
      }));
    }
    if (comboSet === "nav" || comboSet === "function") {
      return (comboSet === "nav" ? NAV_COMBO_KEYS : FN_COMBO_KEYS).map((key) => ({
        label: key.label,
        seq: comboSequence(key.label, comboMode),
        title: sentLabel(`${modeLabel}${key.title}`, comboSequence(key.label, comboMode)),
      }));
    }
    if (comboSet === "symbols") {
      return SYMBOL_COMBO_KEYS.map((key) => ({
        label: key.label,
        seq: comboSequence(key.label, comboMode),
        title: `${modeLabel}${key.label} — ${key.title}`,
      }));
    }
    return [];
  };

  // Both the name and the window move without telling us: tmux's rename prompt
  // finishes whenever the user finishes typing, and the window changes from the
  // keys below or from inside the pane. So while the tmux controls are open,
  // ask. Bounded to that: the drawer is not open for long.
  useEffect(() => {
    if (drawerGroup !== TMUX_TAB || !sessionId || !tmuxSession) return;
    let live = true;
    const sync = async () => {
      const place = await useTabsStore.getState().syncTmuxTab(sessionId);
      if (live) setTmuxWindow(place?.window ?? null);
    };
    sync();
    const id = setInterval(sync, 3000);
    return () => {
      live = false;
      clearInterval(id);
    };
  }, [drawerGroup, sessionId, tmuxSession]);

  /**
   * Put the terminal back to a usable state after a program left it wrong.
   *
   * What that means depends on what the tab is.
   *
   * A plain terminal gets the full mode reset — leaving the alternate screen is
   * how you get out of a dead TUI's buffer — then Ctrl+L, which every shell and
   * editor reads as "redraw" and none reads as a command.
   *
   * A tmux tab is only ever asked to repaint, which tmux does authoritatively.
   * It used to have its reporting modes cleared here first, and that quietly
   * broke the thing it was pressed to fix: tmux sends a mode only when what it
   * believes the terminal is in differs from what the pane wants, so switching
   * reporting off underneath it meant tmux never switched it back on. A repaint
   * brought the screen back and took the mouse with it — no scrolling, no
   * clicking into the line being typed — until the session was re-attached.
   * tmux owns the modes in its own panes; this asks it for a redraw and leaves
   * them alone.
   */
  const resetTerminal = async () => {
    if (!sessionId) return;
    if (tmuxSession) {
      try {
        await apiPost("/api/tmux/sessions", { op: "refresh", name: tmuxSession });
      } catch (err: unknown) {
        showToast(errorMessage(err, "Could not refresh the session"));
      }
      return;
    }
    resetModes(sessionId);
    sendInput(sessionId, "\x0c");
  };

  /**
   * Any window index. Asks the server to run `select-window` rather than
   * typing into tmux's command prompt, which cannot be driven by a burst of
   * keystrokes, and rather than prefix-and-digit, which stops at 9.
   */
  const goToWindow = async () => {
    const index = windowTarget.trim();
    if (!tmuxSession || !/^\d{1,4}$/.test(index)) return;
    try {
      await apiPost("/api/tmux/sessions", { op: "select-window", name: tmuxSession, window: index });
      setWindowTarget("");
      setTmuxWindow(index);
    } catch (err: unknown) {
      showToast(errorMessage(err, `Could not go to window ${index}`));
    }
  };

  /**
   * A chip. The trailing newline in a chip's command is what says "and run
   * it": that one is a command line, and goes as text with its own Enter.
   * A chip without one is a key sequence, and is meant to be taken for
   * keystrokes — a slash command opens its CLI's palette by being typed, and
   * would not if it arrived as a paste.
   */
  const runChip = (command: string) => {
    if (!sessionId) return;
    if (command.endsWith("\n")) runInput(sessionId, command.slice(0, -1));
    else sendInput(sessionId, command);
  };

  const toggleGroup = (id: string) => {
    if (activeGroup === id) {
      setActiveGroup(null);
    } else {
      setActiveGroup(id);
    }
  };

  /**
   * The directory picker, always scoped to this tab's own terminal.
   *
   * `dir` given means the user picked it, so it is listed as asked. Without
   * one the terminal is asked where it is — and if it cannot say, that is the
   * answer and the picker shows it. There is no falling back to the default
   * directory: every button here sends a `cd`, so a picker listing somewhere
   * the terminal is not would move it somewhere nobody chose.
   */
  const fetchDirs = useCallback(
    async (dir?: string) => {
      if (!sessionId) return;
      setCdLoading(true);
      try {
        let targetDir = dir;
        if (!targetDir) {
          const place = await (await fetch(`/api/terminal/cwd?sessionId=${sessionId}`)).json();
          targetDir = typeof place.cwd === "string" ? place.cwd : "";
          if (!targetDir) {
            setCdDirs([]);
            setCdError("Could not read the working directory of this terminal.");
            setCdLoading(false);
            return;
          }
        }
        const res = await fetch(`/api/files/list?dir=${encodeURIComponent(targetDir)}&showHidden=false`);
        const data = await res.json();
        if (data.error) {
          setCdDirs([]);
          setCdError(data.error);
        } else if (useTerminalStore.getState().sessions[sessionId]) {
          // Drop the result if the tab was closed while we were fetching.
          setCdError(null);
          setCdCwd(sessionId, data.dir);
          setCdDirs(
            (data.entries || [])
              .filter((e: { isDirectory: boolean }) => e.isDirectory)
              .map((e: { name: string }) => e.name),
          );
        }
      } catch {
        setCdDirs([]);
        setCdError("Could not reach the server.");
      }
      setCdLoading(false);
    },
    [sessionId, setCdCwd],
  );

  /**
   * The listing is a snapshot of where the terminal was, and the terminal moves
   * without saying so — a typed `cd`, a program that changes directory, a tmux
   * window switch. So the trigger is the panel being on screen rather than the
   * tap that opened it: the drawer stays open across a tab switch, and coming
   * back used to re-show the directory the tab was in when it was first
   * opened, which on a fresh tab is the login directory.
   */
  useEffect(() => {
    if (drawerGroup !== CD_TAB || !visible) return;
    fetchDirs();
  }, [drawerGroup, visible, fetchDirs]);

  const handleCdTo = (dir: string) => {
    if (!sessionId) return;
    const absPath = dir === ".." ? cdCwd.replace(/\/[^/]+$/, "") || "/" : `${cdCwd}/${dir}`;
    runInput(sessionId, `cd ${shellQuote(absPath)}`);
    fetchDirs(absPath);
  };

  const handleCdHome = () => {
    if (!sessionId) return;
    runInput(sessionId, "cd ~");
    // `~` is the shell's to expand, so the listing follows from asking the
    // terminal again rather than from a path guessed on this side.
    fetchDirs();
  };

  // Editors

  // --- Styles ---
  const tabBase = "px-2.5 py-0.5 text-[11px] rounded-control whitespace-nowrap shrink-0 select-none touch-manipulation";
  const tabDisabled = `${tabBase} bg-disabled text-ink-ghost cursor-not-allowed`;
  // Action tabs (keyboard, commands, navigate) — blue. `relief` supplies the raised
  // body; the tinted fill underneath only shows through on the active one.
  // Native terminal tabs (text, cmds, cd, combos) — blue
  const actionTabOff = `${tabBase} relief text-tab-action-ink`;
  const actionTabOn = `${tabBase} relief glow bg-tab-action-on text-tab-action-ink-on ring-2 ring-inset ring-blue-400/70`;
  // CLI tool tabs (code, git) — purple
  // In-app tabs (tmux) — green
  const appTabOff = `${tabBase} relief text-tab-app-ink`;
  const appTabOn = `${tabBase} relief glow bg-tab-app-on text-tab-app-ink-on ring-2 ring-inset ring-green-400/70`;
  const cliTabOff = `${tabBase} relief text-tab-cli-ink`;
  const cliTabOn = `${tabBase} relief glow bg-tab-cli-on text-tab-cli-ink-on ring-2 ring-inset ring-purple-400/70`;
  // Popup action buttons — same raised treatment as Send, tinted by role.
  const keyBtn =
    "px-2 py-0.5 text-[11px] relief text-ink-muted hover:text-ink rounded-control whitespace-nowrap select-none touch-manipulation";

  // The drawer is the same for a terminal tab and a tmux tab now, so there is
  // no per-mode tab set to work out.
  const SECTORS = {
    native: { on: actionTabOn, off: actionTabOff },
    cli: { on: cliTabOn, off: cliTabOff },
    app: { on: appTabOn, off: appTabOff },
  } as const;

  const tabBtn = (
    id: string,
    label: string,
    title: string,
    disabled?: boolean,
    sector: keyof typeof SECTORS = "native",
  ) => (
    <button
      key={id}
      onClick={() => !disabled && toggleGroup(id)}
      disabled={disabled}
      title={title}
      className={disabled ? tabDisabled : activeGroup === id ? SECTORS[sector].on : SECTORS[sector].off}
    >
      {label}
    </button>
  );

  // Resolve which key group to show in the popup
  const activeStandardGroup =
    drawerGroup && ![TMUX_TAB, KB_TAB, CD_TAB].includes(drawerGroup)
      ? TERMINAL_GROUPS.find((g) => g.label === drawerGroup)
      : null;

  const isCmdsGroup = activeStandardGroup?.label === "commands";
  // Built-ins the user removed drop out; their own commands are appended.
  const visibleCommands: Chip[] = !activeStandardGroup
    ? []
    : isCmdsGroup
      ? [
          ...forHost(activeStandardGroup.keys, hostOs)
            .filter((k) => !hiddenCommands.includes(k.label))
            .map((k) => ({ label: k.label, command: k.key, title: k.title })),
          ...customCommands.map((c) => ({
            label: c.label,
            command: `${c.command}\n`,
            title: c.command,
            custom: true,
          })),
        ]
      : activeStandardGroup.keys.map((k) => ({ label: k.label, command: k.key, title: k.title }));

  return (
    <div
      className="bg-surface border-t border-line shrink-0 overflow-hidden terminal-focus-area rounded-sm"
      style={{ minWidth: 0 }}
    >
      {/* Tab bar. Two halves: the tabs scroll, the controls on the right do
          not — they are not things to choose between, so they keep their place
          however far the tabs are scrolled. */}
      <div className="flex items-center border-b border-line/50" style={{ minWidth: 0 }}>
        <div onPointerDown={dragScroll} onWheel={wheelScroll} className="min-w-0 flex-1 overflow-x-auto scrollbar-none">
          <div className="flex w-max items-center gap-1 px-2 py-1">
            {tabBtn(KB_TAB, "keyboard", "Type, and the keys a terminal needs", !sessionId)}
            {TERMINAL_GROUPS.map((g) => tabBtn(g.label, g.label, g.title, !sessionId))}
            {/* navigate works on a tmux tab too: the server resolves the pane
            that tab's own tmux client is looking at, so it follows you between
            windows. A tmux tab then also gets its session's controls, last
            because they act on the session rather than on a directory. */}
            {tabBtn(CD_TAB, "navigate", "Move to another directory", !sessionId)}
            {tmuxSession && tabBtn(TMUX_TAB, "tmux", `Controls for session "${tmuxSession}"`, false, "app")}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1 px-2 py-1">
          <button
            type="button"
            onClick={resetTerminal}
            disabled={!sessionId}
            title={
              tmuxSession ? "Repaint: ask tmux to redraw this pane" : "Reset: clear leftover terminal modes and redraw"
            }
            aria-label={tmuxSession ? "Repaint the pane" : "Reset the terminal"}
            className="p-1.5 text-ink-dim transition-colors hover:text-ink disabled:pointer-events-none disabled:text-ink-ghost"
          >
            <RefreshIcon className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* One animating container for every drawer: grid-template-rows 0fr->1fr
          transitions to the content's own height, which differs per drawer. */}
      <div className="drawer" data-open={activeGroup ? "true" : "false"}>
        <div className="drawer-inner">
          {/* Standard key group popup (cmds) */}
          {activeStandardGroup && (
            <div className="border-b border-line/50 bg-panel px-2 py-1.5">
              <CommandChips
                chips={visibleCommands}
                hidden={hiddenCommands}
                disabled={!sessionId}
                chipClass={keyBtn}
                dialogTitle="Add command"
                dialogHint="Becomes a button in the cmds group. Runs immediately."
                commandPlaceholder="./deploy.sh --prod"
                onRun={runChip}
                onAdd={(label, command) => addCommand({ label, command })}
                onRemove={removeCommand}
                onRestore={restoreCommand}
              />
            </div>
          )}

          {/* cd directory picker */}
          {drawerGroup === CD_TAB && (
            <div className="border-b border-line/50 bg-panel px-2 py-1.5">
              {/* Nothing but the reason, when there is no directory to stand
                  on. Every chip below sends a `cd`, so showing a path the
                  terminal is not in offers buttons that move it somewhere
                  nobody picked — which is what the default directory did. */}
              {cdError ? (
                <span className="text-[11px] text-red-400">{cdError}</span>
              ) : (
                <>
                  <div className="flex items-center gap-1.5 mb-1">
                    <span className="shrink-0 text-[11px] text-ink-faint">current</span>
                    <span
                      className="text-[10px] text-ink-ghost overflow-hidden text-ellipsis whitespace-nowrap flex-1"
                      title={cdCwd}
                    >
                      {cdCwd}
                    </span>
                  </div>
                  {/* Only on the first fetch. The re-check on coming back to
                      the tab usually lands on the same directory, and
                      replacing the chips with "Loading..." each time made
                      returning flicker. */}
                  {cdLoading && cdDirs.length === 0 ? (
                    <span className="text-[11px] text-ink-faint">Loading...</span>
                  ) : (
                    <div className="chip-rows flex flex-wrap gap-1">
                      <button
                        onClick={() => handleCdTo("..")}
                        disabled={!sessionId}
                        className={`${keyBtn} text-yellow-400 hover:text-yellow-300`}
                        title="Go up one directory"
                      >
                        ..
                      </button>
                      <button
                        onClick={handleCdHome}
                        disabled={!sessionId}
                        className={`${keyBtn} text-blue-400 hover:text-blue-300`}
                        title="Go to home directory"
                      >
                        ~
                      </button>
                      {cdDirs.map((dir) => (
                        <button
                          key={dir}
                          onClick={() => handleCdTo(dir)}
                          disabled={!sessionId}
                          className="px-2 py-0.5 text-[11px] relief text-purple-300 hover:text-purple-100 rounded-control whitespace-nowrap select-none touch-manipulation"
                          title={`cd ${dir}`}
                        >
                          {dir}
                        </button>
                      ))}
                    </div>
                  )}
                </>
              )}
            </div>
          )}

          {drawerGroup === TMUX_TAB && tmuxSession && (
            <div className="border-b border-line/50 bg-panel px-2 py-1.5">
              {/* Where you are, how to get out, and how to get somewhere —
                  none of which should depend on the group below. */}
              <div onPointerDown={dragScroll} onWheel={wheelScroll} className="scroll-row flex items-center gap-1">
                <span className="shrink-0 text-[10px] text-ink-faint">
                  session <span className="font-medium text-blue-300">{tmuxSession}</span>
                  {tmuxWindow !== null && (
                    <>
                      {" "}
                      · window <span className="font-medium text-blue-300">{tmuxWindow}</span>
                    </>
                  )}
                </span>
                <span aria-hidden="true" className="mx-0.5 shrink-0 select-none text-ink-ghost">
                  |
                </span>
                {TMUX_GENERAL_KEYS.map((qk) => (
                  <button
                    key={qk.label}
                    {...repeatProps(qk.key)}
                    disabled={!sessionId}
                    title={qk.title}
                    className={`${keyBtn} shrink-0`}
                  >
                    {qk.label}
                  </button>
                ))}
                <span aria-hidden="true" className="mx-0.5 shrink-0 select-none text-ink-ghost">
                  |
                </span>
                {/* Any index, not just the ones that fit on a row of buttons.
                    tmux's prefix-and-digit only reaches 0-9; this goes through
                    select-window, so window 12 is as reachable as window 2. */}
                <span className="shrink-0 text-[10px] text-ink-ghost">go to</span>
                <input
                  value={windowTarget}
                  onChange={(e) => setWindowTarget(e.target.value.replace(/\D/g, "").slice(0, 4))}
                  onKeyDown={(e) => e.key === "Enter" && goToWindow()}
                  inputMode="numeric"
                  placeholder="#"
                  aria-label="Window index"
                  className="field w-12 shrink-0 px-2 py-0.5 text-[11px]"
                />
                <button
                  onClick={goToWindow}
                  disabled={!windowTarget || !sessionId}
                  title="Select that window"
                  className={`${keyBtn} shrink-0`}
                >
                  Go
                </button>
              </div>

              <div className="mt-1.5 flex items-start gap-1.5 border-t border-line/50 pt-1.5">
                <DropUpSelect
                  value={tmuxGroup}
                  options={TMUX_GROUPS.map((g) => ({ id: g.label, label: g.label }))}
                  onChange={setTmuxGroup}
                />
                <div
                  onPointerDown={dragScroll}
                  onWheel={wheelScroll}
                  className="scroll-row flex min-w-0 items-center gap-1"
                >
                  {(TMUX_GROUPS.find((g) => g.label === tmuxGroup) ?? TMUX_GROUPS[0]).keys.map((qk) => (
                    <button
                      key={qk.label}
                      {...repeatProps(qk.key)}
                      disabled={!sessionId}
                      title={qk.title}
                      className={`${keyBtn} shrink-0`}
                    >
                      {qk.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/*
            The keyboard. Three fixed rows: what you type, what qualifies it,
            and the keys themselves. A modifier set, a coding CLI and git were
            three tabs each repeating that shape, so they are modes of one tab
            instead — and every row stays one line high, scrolling sideways,
            so opening the keyboard never changes how much terminal you can see.
          */}
          {drawerGroup === KB_TAB && (
            <div className="border-b border-line/50 bg-panel px-2 pt-1.5 pb-0.5">
              {/* 1. The input itself. */}
              <div className="flex gap-2 pb-1.5">
                <textarea
                  ref={textareaRef}
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  placeholder="Type anything... (Enter for newline)"
                  rows={1}
                  className="field scrollbar-none flex-1 resize-none overflow-y-auto rounded-panel px-3 py-2 text-[16px] leading-5"
                />
                <button
                  onClick={handleSend}
                  disabled={!text || !sessionId}
                  aria-label="Send"
                  title="Send to the terminal — Enter to submit"
                  className="relief-accent shrink-0 self-end rounded-panel p-2.5 text-white transition-colors disabled:bg-control disabled:text-ink-faint"
                >
                  <svg className="h-4 w-4" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                    <path d="M3.478 2.405a.75.75 0 00-.926.94l2.432 7.905H13.5a.75.75 0 010 1.5H4.984l-2.432 7.905a.75.75 0 00.926.94 60.519 60.519 0 0018.445-8.986.75.75 0 000-1.218A60.517 60.517 0 003.478 2.405z" />
                  </svg>
                </button>
              </div>

              {/* 2. The mode, and whatever qualifies it. The mode selector is
                  pinned left and anything the mode adds sits to its right. */}
              <div className="flex items-center gap-1.5 border-t border-line/50 pt-1.5">
                <DropUpSelect value={kbMode} options={KB_MODES} onChange={setKbMode} />

                {comboSet && (
                  <>
                    <DropUpSelect
                      name="mode"
                      tint="sky"
                      value={keySet}
                      options={COMBO_SETS.map((set) => ({ id: set, label: set }))}
                      onChange={setKeySet}
                    />
                    <DropUpSelect
                      name="combo"
                      tint="emerald"
                      value={comboMode}
                      options={COMBO_MODES}
                      onChange={setComboMode}
                    />
                  </>
                )}

                {vendor && (
                  <DropUpSelect
                    name="CLI"
                    tint="purple"
                    value={vendor.name}
                    options={CLI_VENDORS.map((v) => ({ id: v.name, label: v.name }))}
                    onChange={setCliName}
                  />
                )}

                {vendor &&
                  (() => {
                    const prefix = `${vendor.name}:`;
                    const slashChips: Chip[] = [
                      ...vendor.slashCmds
                        .filter((c) => !hiddenSlash.includes(prefix + c.label))
                        .map((c) => ({ label: c.label, command: c.command, title: c.title })),
                      ...customSlash
                        .filter((c) => c.vendor === vendor.name)
                        .map((c) => ({ label: c.label, command: c.command, title: c.command, custom: true })),
                    ];
                    return (
                      <div className="min-w-0 flex-1">
                        <CommandChips
                          layout="row"
                          chips={slashChips}
                          hidden={hiddenSlash.filter((k) => k.startsWith(prefix)).map((k) => k.slice(prefix.length))}
                          disabled={!sessionId}
                          chipClass="px-2 py-0.5 text-[11px] relief text-cyan-300 hover:text-cyan-100 rounded-control whitespace-nowrap select-none"
                          dialogTitle={`Add ${vendor.name} slash command`}
                          dialogHint={`Typed into ${vendor.name} when tapped — press Enter to run. Saved for ${vendor.name} only.`}
                          commandPlaceholder="/review"
                          onRun={runChip}
                          onAdd={(label, command) => addSlash({ vendor: vendor.name, label, command })}
                          onRemove={(label, isCustom) => removeSlash(vendor.name, label, isCustom)}
                          onRestore={(label) => restoreSlash(vendor.name, label)}
                        />
                      </div>
                    );
                  })()}

                {kbMode === "git" && (
                  <>
                    <DropUpSelect value={gitForm} options={GIT_FORMS} onChange={setGitForm} />
                    {gitForm === "commit" ? (
                      <>
                        <input
                          value={gitCommitMsg}
                          onChange={(e) => editCommitMsg(e.target.value)}
                          onKeyDown={(e) => e.key === "Enter" && commitGit()}
                          placeholder="commit message..."
                          className="field min-w-0 flex-1 px-2 py-0.5 text-[11px]"
                        />
                        <button
                          onClick={commitGit}
                          disabled={!gitCommitMsg.trim() || !sessionId}
                          className="shrink-0 rounded-control relief-accent relief-success px-2 py-0.5 text-[11px] text-white"
                        >
                          Commit
                        </button>
                      </>
                    ) : (
                      <>
                        <input
                          value={gitConfigName}
                          onChange={(e) => setGitConfigName(e.target.value)}
                          placeholder="user.name"
                          className="field min-w-0 flex-1 px-2 py-0.5 text-[11px]"
                        />
                        <input
                          value={gitConfigEmail}
                          onChange={(e) => setGitConfigEmail(e.target.value)}
                          placeholder="user.email"
                          className="field min-w-0 flex-1 px-2 py-0.5 text-[11px]"
                        />
                        <button
                          onClick={setGitIdentity}
                          disabled={!sessionId || (!gitConfigName.trim() && !gitConfigEmail.trim())}
                          className="shrink-0 rounded-control relief-accent px-2 py-0.5 text-[11px] text-white transition-colors disabled:bg-control disabled:text-ink-faint"
                        >
                          Set
                        </button>
                      </>
                    )}
                  </>
                )}
              </div>

              {/* 3. The keys. One line, scrolled sideways — never taller. */}
              <div
                onPointerDown={dragScroll}
                onWheel={wheelScroll}
                className="scroll-row mt-1.5 flex items-center gap-1 border-t border-line/50 pt-1.5"
              >
                {comboSet &&
                  comboKeys().map((key) => (
                    <button
                      key={key.label}
                      {...repeatProps(key.seq)}
                      disabled={!sessionId}
                      title={key.title}
                      className={`${keyBtn} shrink-0`}
                    >
                      {key.label}
                    </button>
                  ))}

                {vendor && (
                  /* Start it: the thing you reach for first in a coding CLI,
                     so it does not cost a switch of sets. Bare, with no
                     permission flags — those change between releases, and a
                     stale flag in a button is worse than typing the one you
                     want. Confirming and cancelling moved into the shared set
                     below, which git now gets too. */
                  <button
                    onClick={() => {
                      if (sessionId) runInput(sessionId, vendor.name);
                    }}
                    disabled={!sessionId}
                    title={`Start ${vendor.name}`}
                    className="shrink-0 whitespace-nowrap rounded-control relief select-none px-2 py-0.5 text-[11px] text-purple-300 hover:text-purple-100"
                  >
                    {vendor.name}
                  </button>
                )}

                {programKeys?.map((qk) => (
                  <button
                    key={`${vendor?.name ?? kbMode}-${qk.label}`}
                    {...repeatProps(qk.key)}
                    disabled={!sessionId}
                    title={qk.title}
                    className={`${keyBtn} shrink-0`}
                  >
                    {qk.label}
                  </button>
                ))}

                {kbMode === "git" &&
                  GIT_QUICK_CMDS.map((cmd) => (
                    <button
                      key={cmd.label}
                      onClick={() => {
                        if (sessionId) runChip(cmd.command);
                      }}
                      disabled={!sessionId}
                      title={cmd.title}
                      className={`${keyBtn} shrink-0`}
                    >
                      {cmd.label}
                    </button>
                  ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
