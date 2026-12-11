/**
 * Just enough Chrome DevTools Protocol to drive a page.
 *
 * Not Playwright or Puppeteer: this needs a browser binary and a socket, both
 * of which are already here — Node's own `WebSocket`, and whatever Chromium
 * the machine has. A test-runner dependency that pulls its own browser is a
 * lot of weight for one script that is not part of `pnpm test`.
 */
import { spawn } from "node:child_process";
import { existsSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/** Where a Chromium might be, in the order worth trying. */
function findChromium(): string | null {
  const fromEnv = process.env.CHROME_BIN || process.env.PLAYWRIGHT_CHROMIUM;
  if (fromEnv && existsSync(fromEnv)) return fromEnv;

  // Playwright's cache, if anything on this machine has ever installed it.
  const cache = join(process.env.HOME ?? "", ".cache", "ms-playwright");
  if (existsSync(cache)) {
    for (const entry of readdirSync(cache).filter((d) => d.startsWith("chromium-")).sort().reverse()) {
      for (const layout of ["chrome-linux64/chrome", "chrome-linux/chrome", "chrome-mac/Chromium.app/Contents/MacOS/Chromium"]) {
        const path = join(cache, entry, layout);
        if (existsSync(path)) return path;
      }
    }
  }

  for (const path of [
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
    "/usr/bin/google-chrome",
    "/usr/bin/google-chrome-stable",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  ]) {
    if (existsSync(path)) return path;
  }
  return null;
}

export interface Device {
  readonly label: string;
  cmd(method: string, params?: Record<string, unknown>): Promise<Record<string, unknown>>;
  evaluate<T = unknown>(expression: string): Promise<T>;
  goto(url: string): Promise<void>;
  shot(path: string): Promise<void>;
  /** Everything the page's own CSP has refused to load, since it opened. */
  violations(): Promise<string[]>;
}

export interface Browser {
  /** One isolated context: its own cookies and localStorage, so its own device. */
  device(label: string): Promise<Device>;
  close(): void;
}

/**
 * Launch a headless Chromium and return a handle for making devices from it.
 *
 * `--no-sandbox` because the pages are our own, served from loopback, in a
 * throwaway profile — and because the distros that restrict unprivileged user
 * namespaces (Ubuntu 23.10 and up) otherwise refuse to start at all.
 */
export async function launch(port: number, profileDir: string): Promise<Browser> {
  if (typeof WebSocket === "undefined") throw new Error("Node 22 or newer is needed here: no global WebSocket.");
  const binary = findChromium();
  if (!binary) {
    throw new Error(
      "No Chromium found. Install one, or point CHROME_BIN at it:\n" +
        "  sudo apt install chromium            # or\n" +
        "  pnpm dlx playwright install chromium",
    );
  }

  const proc = spawn(
    binary,
    [
      "--headless=new",
      `--remote-debugging-port=${port}`,
      `--user-data-dir=${profileDir}`,
      "--no-first-run",
      "--no-default-browser-check",
      "--no-sandbox",
      "--disable-dev-shm-usage",
      "--disable-gpu",
      "--hide-scrollbars",
    ],
    { stdio: ["ignore", "ignore", "pipe"] },
  );

  let wsUrl = "";
  for (let attempt = 0; attempt < 120 && !wsUrl; attempt++) {
    await new Promise((resolve) => setTimeout(resolve, 250));
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/version`);
      wsUrl = ((await res.json()) as { webSocketDebuggerUrl: string }).webSocketDebuggerUrl;
    } catch {
      // Not up yet.
    }
  }
  if (!wsUrl) {
    proc.kill();
    throw new Error(`${binary} did not open a debugging port`);
  }

  const sock = new WebSocket(wsUrl);
  await new Promise((resolve) => sock.addEventListener("open", resolve, { once: true }));

  let nextId = 0;
  const waiting = new Map<number, { resolve: (v: Record<string, unknown>) => void; reject: (e: Error) => void }>();
  sock.addEventListener("message", (event) => {
    const msg = JSON.parse(String(event.data)) as { id?: number; result?: Record<string, unknown>; error?: unknown };
    const pending = msg.id === undefined ? undefined : waiting.get(msg.id);
    if (!pending || msg.id === undefined) return;
    waiting.delete(msg.id);
    if (msg.error) pending.reject(new Error(JSON.stringify(msg.error)));
    else pending.resolve(msg.result ?? {});
  });

  const send = (method: string, params: Record<string, unknown> = {}, sessionId?: string) =>
    new Promise<Record<string, unknown>>((resolve, reject) => {
      const id = ++nextId;
      waiting.set(id, { resolve, reject });
      sock.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });

  const device = async (label: string): Promise<Device> => {
    const { browserContextId } = (await send("Target.createBrowserContext")) as { browserContextId: string };
    const { targetId } = (await send("Target.createTarget", { url: "about:blank", browserContextId })) as {
      targetId: string;
    };
    const { sessionId } = (await send("Target.attachToTarget", { targetId, flatten: true })) as { sessionId: string };
    const cmd = (method: string, params: Record<string, unknown> = {}) => send(method, params, sessionId);
    await cmd("Page.enable");
    await cmd("Runtime.enable");
    // Recorded in every document this device opens, reloads included. A
    // policy that blocks the editor or the PDF worker is a release-stopper
    // and shows up nowhere else — the server answers 200 either way.
    await cmd("Page.addScriptToEvaluateOnNewDocument", {
      source: `
        window.__violations = [];
        document.addEventListener("securitypolicyviolation", (e) => {
          window.__violations.push(e.effectiveDirective + " blocked " + (e.blockedURI || "inline"));
        });`,
    });
    // A phone, because that is what this app is for.
    await cmd("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });

    const evaluate = async <T>(expression: string): Promise<T> => {
      const result = (await cmd("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true })) as {
        result: { value: T };
        exceptionDetails?: { text: string; exception?: { description?: string } };
      };
      if (result.exceptionDetails) {
        const { text, exception } = result.exceptionDetails;
        throw new Error(`${label}: ${text} ${exception?.description ?? ""}`.trim());
      }
      return result.result.value;
    };

    return {
      label,
      cmd,
      evaluate,
      goto: async (url: string) => {
        await cmd("Page.navigate", { url });
        // Until it has painted, rather than for a fixed 1.2s: that number was
        // enough on an idle machine and not on a busy one, where the first
        // thing a step did was read `.focus()` off a null. The app renders
        // text, so text on the page is the signal that it is there.
        for (let attempt = 0; attempt < 60; attempt++) {
          await new Promise((resolve) => setTimeout(resolve, 200));
          const painted = await evaluate<boolean>(
            `document.readyState === "complete" && (document.body?.innerText ?? "").trim().length > 0`,
          );
          if (painted) return;
        }
        throw new Error(`${label}: ${url} never painted anything`);
      },
      shot: async (path: string) => {
        const { data } = (await cmd("Page.captureScreenshot")) as { data: string };
        writeFileSync(path, Buffer.from(data, "base64"));
      },
      violations: () => evaluate<string[]>("window.__violations || []"),
    };
  };

  return {
    device,
    close: () => {
      sock.close();
      proc.kill();
    },
  };
}

/**
 * Set a React-controlled input's value.
 *
 * Only for fields nobody has to type into character by character: assigning
 * `.value` skips React's own tracking, so the native setter plus an `input`
 * event is what makes the change stick.
 */
export const setValue = (selector: string, value: string): string => `
  (() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) throw new Error("no element: " + ${JSON.stringify(selector)});
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement : HTMLInputElement;
    Object.getOwnPropertyDescriptor(proto.prototype, "value").set.call(el, ${JSON.stringify(value)});
    el.dispatchEvent(new Event("input", { bubbles: true }));
    return true;
  })()`;

/** Click the first button whose label or text contains `text`, case-insensitively. */
export const clickButton = (text: string): string => `
  (() => {
    const wanted = ${JSON.stringify(text)}.toLowerCase();
    const hit = [...document.querySelectorAll("button, [role=button]")].find((n) =>
      (n.getAttribute("aria-label") || n.textContent || "").trim().toLowerCase().includes(wanted));
    if (!hit) throw new Error("no button matching: " + wanted);
    // Both, because some of this UI dismisses on mousedown and acts on click.
    hit.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    hit.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
    hit.click();
    return (hit.getAttribute("aria-label") || hit.textContent || "").trim().slice(0, 40);
  })()`;

/** Click an open tab by name. Tabs are draggable divs, not buttons. */
export const clickTab = (name: string): string => `
  (() => {
    const wanted = ${JSON.stringify(name)}.toLowerCase();
    const hit = [...document.querySelectorAll("[data-tab-id]")].find((n) =>
      (n.textContent || "").trim().toLowerCase().includes(wanted));
    if (!hit) throw new Error("no tab matching: " + wanted);
    hit.click();
    return (hit.textContent || "").trim().slice(0, 40);
  })()`;

/** Everything the page is showing, collapsed to readable lines. */
export const PAGE_TEXT = `document.body.innerText.replace(/\\n{2,}/g, "\\n").trim()`;

/** The account cards as rows of text, so a toast cannot answer for the list. */
export const CARDS = `[...document.querySelectorAll("li")].map((n) => n.innerText.replace(/\\s+/g, " ").trim()).filter(Boolean)`;
