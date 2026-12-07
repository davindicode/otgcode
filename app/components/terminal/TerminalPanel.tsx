import { FitAddon } from "@xterm/addon-fit";
import { WebLinksAddon } from "@xterm/addon-web-links";
import { Terminal } from "@xterm/xterm";
import { useEffect, useRef } from "react";
import { copyText, osc52Text } from "~/lib/clipboard";
import { useTerminalStore } from "~/stores/terminalStore";
import { showToast } from "~/stores/toastStore";
import { useWorkspaceStore } from "~/stores/workspaceStore";
import { xtermTheme } from "./xtermTheme";
import "@xterm/xterm/css/xterm.css";

export default function TerminalPanel({ sessionId }: { sessionId: string }) {
  const terminalRef = useRef<HTMLDivElement>(null);
  const initialized = useRef(false);
  const cleanupRef = useRef<(() => void) | null>(null);

  const registerTerminal = useTerminalStore((s) => s.registerTerminal);
  const sendInput = useTerminalStore((s) => s.sendInput);
  const refitSession = useTerminalStore((s) => s.refitSession);
  const fontSize = useTerminalStore((s) => s.fontSize);
  const theme = useWorkspaceStore((s) => s.theme);

  // Terminals are created once and reused, so a theme swap has to be pushed
  // into the live instance rather than waiting for a remount.
  useEffect(() => {
    const term = useTerminalStore.getState().sessions[sessionId]?.terminal;
    if (!term) return;
    term.options.theme = xtermTheme(theme);
    // options.theme repaints the rows, but the viewport element keeps the
    // inline background it was constructed with — that leftover is the band
    // that shows above and below the rows after a theme switch.
    const viewport = term.element?.querySelector<HTMLElement>(".xterm-viewport");
    if (viewport) viewport.style.backgroundColor = "";
    term.refresh(0, term.rows - 1);
  }, [theme, sessionId]);

  useEffect(() => {
    const el = terminalRef.current;
    if (!el || initialized.current) return;

    // No re-attach branch: a pane is never unmounted while its session lives,
    // so a terminal that already exists cannot need opening into a new element.
    // The branch that used to do that called `open()` on an already-opened
    // terminal, which renders nothing at all — it was reachable only because
    // the session gate replaced the app instead of covering it.

    // Delay to ensure the container has dimensions after layout
    const timer = setTimeout(() => {
      if (initialized.current || !el) return;
      initialized.current = true;

      const term = new Terminal({
        cursorBlink: true,
        fontSize,
        fontFamily: 'Menlo, Monaco, "Courier New", monospace',
        theme: xtermTheme(useWorkspaceStore.getState().theme),
        scrollback: 10000,
        allowProposedApi: true,
        wordSeparator: " ()[]{}',\"`",
      });

      const fitAddon = new FitAddon();
      term.loadAddon(fitAddon);
      term.loadAddon(new WebLinksAddon());

      term.open(el);

      // A copy inside a CLI is an escape sequence addressed to the terminal it
      // is talking to, which is this browser — not the machine the CLI runs
      // on. xterm has no handler for it, so the sequence was dropped and the
      // text went nowhere: a "copied!" in an OAuth flow left your clipboard
      // untouched, and selecting the screen by hand was the only way across.
      term.parser.registerOscHandler(52, (data) => {
        const text = osc52Text(data);
        // Handled either way: a refused read should not fall through to
        // another handler, and there is none to fall through to.
        if (text !== null) {
          copyText(text).then((ok) => {
            showToast(
              ok ? "Copied to your clipboard" : "The browser blocked the copy — select the text instead",
              ok ? "info" : "error",
            );
          });
        }
        return true;
      });

      // Register with store — flushes buffered output. Before the fit below,
      // which measures through the store and so needs the terminal in it.
      registerTerminal(sessionId, term, fitAddon);

      requestAnimationFrame(() => refitSession(sessionId));

      // Wire up keyboard input from xterm to the pty
      term.onData((data) => {
        sendInput(sessionId, data);
      });

      // Re-fit on container resize (panel drag) and window resize. This also
      // fires with a zero-sized box when the tab is switched away from, which
      // is why the fit is guarded rather than done here.
      const doFit = () => refitSession(sessionId);

      const ro = new ResizeObserver(() => doFit());
      ro.observe(el);
      window.addEventListener("resize", doFit);

      cleanupRef.current = () => {
        ro.disconnect();
        window.removeEventListener("resize", doFit);
      };
    }, 100);

    return () => {
      clearTimeout(timer);
      cleanupRef.current?.();
    };
  }, [sessionId]);

  return (
    <div className="absolute inset-0 bg-terminal">
      <div ref={terminalRef} className="h-full w-full" />
    </div>
  );
}
