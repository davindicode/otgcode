/**
 * Walks the account and device-lock flows in a real browser, at phone size.
 *
 * `pnpm test` covers these parts separately — the routes over HTTP, Settings
 * in jsdom — and still missed a session that was signed in and locked out at
 * the same time, because that one needed the production bundle, two devices
 * and a config write in between. This is the pass that found it.
 *
 * Deliberately not part of `pnpm test` or CI: it wants a Chromium, a built
 * app and a server on a port. Run it before a release, or after touching
 * accounts, sessions or the lock screen.
 *
 *     pnpm verify:ui
 *
 * Everything it uses is thrown away: its own config dir, its own accounts,
 * its own browser profile. It never reads or writes ~/.otgcode.
 */
import { spawn, spawnSync } from "node:child_process";
import { createServer } from "node:http";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Device, CARDS, PAGE_TEXT, clickButton, clickTab, launch } from "./cdp";
import { writeFixtures } from "./fixtures";

const SHOTS = join(process.cwd(), ".verify-shots");
const PASSWORDS = { root: "verify-root-pw", bob: "verify-bob-pw", carol: "verify-carol-pw" };

const failures: string[] = [];
function check(name: string, ok: boolean, detail = ""): void {
  console.log(`  ${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
  if (!ok) failures.push(name);
}

/** A port nobody is on, asked for rather than guessed. */
function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address() as { port: number };
      probe.close(() => resolve(port));
    });
  });
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Click something that may not be painted yet. */
async function press(device: Device, text: string): Promise<void> {
  for (let attempt = 0; attempt < 20; attempt++) {
    try {
      await device.evaluate(clickButton(text));
      return;
    } catch {
      await wait(400);
    }
  }
  await device.evaluate(clickButton(text));
}

/**
 * Sign in, typing as a person does.
 *
 * Through CDP rather than by assigning values: the form is server-rendered,
 * and anything written into it before hydration is replaced by React's own
 * empty state — which leaves the submit button disabled and the click a
 * silent no-op. So: type, wait for the button to mean something, then press.
 */
async function signIn(device: Device, user: string, password: string): Promise<void> {
  const type = async (selector: string, value: string) => {
    await device.evaluate(`document.querySelector(${JSON.stringify(selector)}).focus()`);
    await device.cmd("Input.insertText", { text: value });
  };

  let ready = false;
  for (let attempt = 0; attempt < 30 && !ready; attempt++) {
    await type('input[autocomplete="username"]', user);
    await type('input[autocomplete="current-password"]', password);
    ready = await device.evaluate<boolean>(
      `(() => { const b = [...document.querySelectorAll("button[type=submit]")].find((b) => /Unlock/.test(b.innerText)); return !!b && !b.disabled; })()`,
    );
    if (!ready) {
      await device.evaluate(`document.querySelectorAll("input").forEach((i) => { i.value = ""; })`);
      await wait(400);
    }
  }
  if (!ready) throw new Error(`${device.label}: the Unlock button never enabled for ${user}`);

  await device.evaluate(clickButton("unlock"));
  for (let attempt = 0; attempt < 25; attempt++) {
    await wait(400);
    if (!/OTG Code is locked/.test(await device.evaluate<string>(PAGE_TEXT))) return;
  }
  throw new Error(`${device.label}: still on the lock screen as ${user}`);
}

/**
 * Wait for the app to have replaced its own splash.
 *
 * `goto` waits for the page to paint, and the first thing it paints is
 * "Loading OTG Code…" — the server-rendered shell, before the bundle has
 * hydrated and the form exists. Typing into that read `.focus()` off a null,
 * which is how this run failed on a machine with something else on it.
 */
async function loaded(device: Device): Promise<void> {
  for (let attempt = 0; attempt < 80; attempt++) {
    if (!/Loading OTG Code/.test(await device.evaluate<string>(PAGE_TEXT))) return;
    await wait(250);
  }
  throw new Error(`${device.label}: the app never finished loading`);
}

/** Type into a field by its placeholder, the way a person reaches for it. */
async function fill(device: Device, placeholder: string, value: string): Promise<void> {
  await device.evaluate(`document.querySelector('[placeholder=${JSON.stringify(placeholder)}]').focus()`);
  await device.cmd("Input.insertText", { text: value });
}

/**
 * The placeholders inside one dialog, by its title. Scoped to `[data-modal]`
 * because the Settings panel is itself a `role=dialog` with an input in it.
 */
function dialogFields(device: Device, title: string): Promise<string[]> {
  return device.evaluate<string[]>(`
    (() => {
      const d = document.querySelector('[data-modal] [role=dialog][aria-label=${JSON.stringify(title)}]');
      if (!d) throw new Error("no dialog titled " + ${JSON.stringify(title)});
      return [...d.querySelectorAll("[placeholder]")].map((n) => n.placeholder);
    })()`);
}

/** Open an account's card, if some earlier step has not left it open. */
async function openCard(device: Device, name: string): Promise<void> {
  const open = await device.evaluate<boolean>(`
    [...document.querySelectorAll("button[aria-expanded=true]")]
      .some((b) => b.innerText.includes(${JSON.stringify(name)}))`);
  if (!open) await press(device, name);
}

async function main(): Promise<void> {
  const configDir = mkdtempSync(join(tmpdir(), "otg-verify-"));
  const profileDir = mkdtempSync(join(tmpdir(), "otg-verify-chrome-"));
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const filesDir = writeFixtures(join(configDir, "files"));
  const env = {
    ...process.env,
    OTG_CONFIG_DIR: configDir,
    OTG_HOST: "127.0.0.1",
    OTG_PORT: String(port),
    // So the explorer opens on the fixtures rather than on whatever the
    // person running this happens to have in their home directory.
    DEFAULT_CWD: filesDir,
  };
  rmSync(SHOTS, { recursive: true, force: true });
  mkdirSync(SHOTS, { recursive: true });

  // The server serves the built bundle, so a source change nobody rebuilt
  // would be tested in its old form — which is its own afternoon.
  console.log("  Building...");
  if (spawnSync("pnpm", ["build"], { stdio: "inherit" }).status !== 0) throw new Error("build failed");

  const user = (args: string[], password: string) =>
    spawnSync("./node_modules/.bin/tsx", ["server/accounts-cli.ts", ...args], { env, input: password });
  user(["add", "root", "--admin", "--password-stdin"], PASSWORDS.root);
  user(["add", "bob", "--password-stdin"], PASSWORDS.bob);
  user(["add", "carol", "--password-stdin"], PASSWORDS.carol);

  const server = spawn("./node_modules/.bin/tsx", ["server/index.ts"], { env, stdio: ["ignore", "pipe", "pipe"] });
  let serverLog = "";
  server.stdout.on("data", (chunk) => {
    serverLog += chunk;
  });
  server.stderr.on("data", (chunk) => {
    serverLog += chunk;
  });

  const browser = await launch(await freePort(), profileDir);
  const tidy = () => {
    browser.close();
    server.kill();
    rmSync(configDir, { recursive: true, force: true });
    rmSync(profileDir, { recursive: true, force: true });
  };

  try {
    for (let attempt = 0; attempt < 80; attempt++) {
      await wait(250);
      try {
        if ((await fetch(base)).ok) break;
      } catch {
        // Still starting.
      }
    }

    console.log(`\n  ${base} — three accounts, two devices, 390x844\n`);

    // ---- the admin, on the first device -------------------------------
    const admin = await browser.device("admin");
    await admin.goto(base);
    await loaded(admin);
    await admin.shot(join(SHOTS, "01-login.png"));
    const lockScreen = await admin.evaluate<string>(PAGE_TEXT);
    check("the lock screen asks for a username and a password", /Unlock/.test(lockScreen) && /Stay signed in/.test(lockScreen));

    await signIn(admin, "root", PASSWORDS.root);
    check("an admin reaches the app", (await admin.evaluate<string>(PAGE_TEXT)).length > 0);
    await admin.shot(join(SHOTS, "02-app.png"));

    await press(admin, "settings");
    await wait(900);
    const settings = await admin.evaluate<string>(PAGE_TEXT);
    check("Settings lists every account", /Accounts/.test(settings) && ["root", "bob", "carol"].every((n) => settings.includes(n)));
    check(
      "the subtitle names the OS user everyone shares",
      /All accounts log in with OS user/.test(settings),
      settings.match(/All accounts log in[^\n]*/)?.[0],
    );
    check("Add account sits under the cards", /Add account/.test(settings));
    await admin.shot(join(SHOTS, "03-settings-admin.png"));

    await press(admin, "bob");
    await wait(400);
    const opened = await admin.evaluate<string>(PAGE_TEXT);
    check("an open card carries that account's operations", /Change password/.test(opened) && /Promote/.test(opened));
    await admin.shot(join(SHOTS, "04-card-open.png"));

    await press(admin, "carol");
    await wait(400);
    const open = await admin.evaluate<string[]>(
      `[...document.querySelectorAll('button[aria-expanded="true"]')].map((n) => n.innerText.replace(/\\s+/g, " ").trim()).filter((t) => /root|bob|carol/.test(t))`,
    );
    check("opening one card closes the last", open.length === 1 && /carol/.test(open[0]), JSON.stringify(open));

    // The bug this whole script exists for: a dialog that cannot leave the
    // panel is invisible, because .glass carries a backdrop-filter and that
    // makes the panel the containing block for anything fixed inside it.
    await press(admin, "Add account");
    await wait(500);
    const dialog = await admin.evaluate<{ parentIsBody: boolean; width: number; viewport: number }>(`
      (() => {
        const d = document.querySelector('[role=dialog][aria-label="Add an account"]');
        if (!d) throw new Error("the Add dialog did not open");
        const scrim = d.closest("[data-modal]");
        return { parentIsBody: scrim.parentElement === document.body,
                 width: Math.round(scrim.getBoundingClientRect().width), viewport: window.innerWidth };
      })()`);
    check(
      "the Add dialog leaves the panel and covers the screen",
      dialog.parentIsBody && dialog.width === dialog.viewport,
      JSON.stringify(dialog),
    );
    await admin.shot(join(SHOTS, "05-add-dialog.png"));
    await press(admin, "cancel");
    await wait(300);

    await press(admin, "Remove carol");
    await wait(500);
    check("the bin asks first, naming the account", /Remove carol\?/.test(await admin.evaluate<string>(PAGE_TEXT)));
    await admin.shot(join(SHOTS, "06-remove-confirm.png"));
    await press(admin, "Remove account");
    await wait(1200);
    const remaining = await admin.evaluate<string[]>(CARDS);
    check("the removal lands and the card goes", !remaining.some((t) => /carol/.test(t)), JSON.stringify(remaining));
    await admin.shot(join(SHOTS, "07-after-remove.png"));

    // Nothing was rotated by that removal, so this is also the check that the
    // admin who did it is still signed in.
    const own = await admin.evaluate<{ listed: boolean; openable: boolean; bin: boolean }>(`
      (() => {
        const rows = [...document.querySelectorAll("li")].filter((n) => /root/.test(n.innerText));
        const labels = [...document.querySelectorAll("button")].map((b) => (b.getAttribute("aria-label") || b.textContent).trim());
        return { listed: rows.length === 1,
                 openable: rows.some((n) => !!n.querySelector("button[aria-expanded]")),
                 bin: labels.some((t) => /Remove root/.test(t)) };
      })()`);
    check("your own card is listed but does not open", own.listed && !own.openable && !own.bin, JSON.stringify(own));
    await admin.shot(join(SHOTS, "08-own-card.png"));

    // Your own password is in the account menu, which is the only place it is.
    await press(admin, "Close");
    await wait(300);
    await press(admin, "account");
    await wait(600);
    const menu = await admin.evaluate<string>(PAGE_TEXT);
    check("the account menu offers Sign out and Change password", /Sign out/.test(menu) && /Change password/.test(menu), menu.match(/Signed in as[^\n]*/)?.[0]);
    await press(admin, "Change password");
    await wait(600);
    const ownDialog = await dialogFields(admin, "Change password");
    check(
      "your own change asks for the current password",
      ownDialog.includes("Current password") && ownDialog.includes("Confirm new password"),
      JSON.stringify(ownDialog),
    );
    await admin.shot(join(SHOTS, "09-own-password.png"));
    await press(admin, "cancel");
    await wait(400);

    // ---- the viewers, which is where the CSP is load-bearing ----------
    // Each of these pulls executable code or a worker from somewhere this
    // app does not serve, so a policy that is one directive out breaks them
    // and nothing else. The server answers 200 either way.
    await press(admin, "Close");
    await wait(300);
    await press(admin, "New tab");
    await wait(400);
    await press(admin, "Explorer");
    await wait(1500);
    const listing = await admin.evaluate<string>(PAGE_TEXT);
    check("the explorer lists the directory", ["sample.ts", "notes.md", "page.html", "doc.pdf"].every((f) => listing.includes(f)), listing.split("\n").slice(0, 3).join(" | "));

    const viewer = async (file: string, selector: string, what: string, shot: string, open?: () => Promise<void>) => {
      await press(admin, file);
      await wait(800);
      await open?.();
      let found = false;
      for (let attempt = 0; attempt < 30 && !found; attempt++) {
        await wait(500);
        found = await admin.evaluate<boolean>(`!!document.querySelector(${JSON.stringify(selector)})`);
      }
      check(`${file}: ${what}`, found, found ? "" : `nothing matched ${selector} within 15s`);
      await admin.shot(join(SHOTS, shot));
      await admin.evaluate(clickTab("Explorer"));
      await wait(800);
    };

    // Code opens in the plain textarea on a narrow screen, which is the point
    // of that mode — Monaco is behind Edit, so that is where to go looking.
    await viewer("sample.ts", ".monaco-editor", "Monaco loads from jsdelivr", "11-monaco.png", async () => {
      await press(admin, "Plain");
      await wait(300);
      await press(admin, "Edit");
    });
    await viewer("notes.md", ".prose .katex", "markdown and its maths render", "12-markdown.png");
    await viewer("doc.pdf", "canvas", "the pdf.js worker loads from unpkg", "13-pdf.png");
    await viewer("page.html", 'iframe[src^="blob:"]', "the preview renders in a sandboxed iframe", "14-html.png");

    const blocked = await admin.violations();
    check("nothing the viewers need is refused by the CSP", blocked.length === 0, blocked.join("; "));

    // ---- a second device, on the same account -------------------------
    const second = await browser.device("second");
    await second.goto(base);
    await loaded(second);
    await signIn(second, "root", PASSWORDS.root);
    const gate = await second.evaluate<string>(PAGE_TEXT);
    check("a second device on the same account is held at the gate", /Already open on another device|took the session/.test(gate));
    check("the gate offers a way back to the login form", /Back to login/.test(gate));
    await second.shot(join(SHOTS, "10-device-lock.png"));

    await press(second, "Back to login");
    await wait(1500);
    const back = await second.evaluate<string>(PAGE_TEXT);
    check("Back to login returns the form", /Unlock/.test(back) && !/Already open/.test(back));

    // ---- that device, as somebody else --------------------------------
    await signIn(second, "bob", PASSWORDS.bob);
    const asBob = await second.evaluate<string>(PAGE_TEXT);
    check("a different account signs in while the first still holds its own", !/Already open/.test(asBob));

    await press(second, "settings");
    await wait(900);
    const bobSettings = await second.evaluate<string>(PAGE_TEXT);
    const bobCards = await second.evaluate<string[]>(CARDS);
    check(
      "a normal account gets no accounts section at all",
      !/Accounts/.test(bobSettings) && !/Your account/.test(bobSettings) && !bobCards.some((t) => /root|carol/.test(t)),
      JSON.stringify([bobSettings.match(/Account[^\n]*/)?.[0] ?? "", ...bobCards.filter((t) => /root|bob|carol/.test(t))]),
    );
    check("it is offered no way to add an account", !/Add account/.test(bobSettings));
    check("it is not offered the instance name", !/Instance name/i.test(bobSettings));
    await second.shot(join(SHOTS, "11-settings-normal.png"));

    // And its own password is where every account's is.
    await press(second, "Close");
    await wait(300);
    await press(second, "account");
    await wait(600);
    check("a normal account reaches its password from the account menu", /Change password/.test(await second.evaluate<string>(PAGE_TEXT)));
    await press(second, "Close");
    await wait(300);

    // ---- a password change signs out one account, not everybody -------
    // The reason the token key is derived per account. Two live sessions,
    // one of them changed: before this, rotating the one instance secret
    // meant the admin doing the change signed themselves and everyone else
    // out with it, and nothing short of two real devices shows that.
    await press(admin, "settings");
    await wait(900);
    await openCard(admin, "bob");
    await wait(500);
    await press(admin, "Change password");
    await wait(600);
    const forBob = await dialogFields(admin, "New password for bob");
    check(
      "setting a normal account's password does not ask for theirs",
      forBob.includes("New password") && !forBob.some((t) => /current/i.test(t)),
      JSON.stringify(forBob),
    );
    await fill(admin, "New password", "verify-bob-pw2");
    await fill(admin, "Confirm new password", "verify-bob-pw2");
    await press(admin, "Set password");
    await wait(1500);
    await admin.shot(join(SHOTS, "12-password-changed.png"));

    check("the admin who changed it is still signed in", !/OTG Code is locked/.test(await admin.evaluate<string>(PAGE_TEXT)));

    // bob's cookie was signed under the old hash, so his next request is a
    // 401 and the client shows the lock screen.
    await second.goto(base);
    await loaded(second);
    await wait(1200);
    check("the account whose password changed is signed out", /Unlock/.test(await second.evaluate<string>(PAGE_TEXT)));
    await second.shot(join(SHOTS, "13-signed-out.png"));
    await signIn(second, "bob", "verify-bob-pw2");
    check("and signs back in with the new password", !/OTG Code is locked/.test(await second.evaluate<string>(PAGE_TEXT)));

    // A peer admin is protected: promote bob, then try the same thing again.
    await openCard(admin, "bob");
    await wait(400);
    await press(admin, "Promote");
    await wait(1200);
    await openCard(admin, "bob");
    await wait(500);
    await press(admin, "Change password");
    await wait(600);
    const forAdmin = await dialogFields(admin, "New password for bob");
    check(
      "another admin's password asks for that admin's current one",
      forAdmin.some((t) => /bob's current password/.test(t)),
      JSON.stringify(forAdmin),
    );
    await admin.shot(join(SHOTS, "14-peer-admin.png"));

    // ---- the keyboard, where a row is measured and not described ------
    // A browser is the only thing that can say whether these line up: the
    // chips sit in a scrolling box with 4px of shadow room under them, and
    // that padding is part of what a centred row centres.
    await press(admin, "Settings");
    await wait(600);
    await press(admin, "New tab");
    await wait(600);
    await admin.evaluate(`[...document.querySelectorAll("button")].find((b) => b.innerText.startsWith("Terminal")).click()`);
    await wait(3000);
    await press(admin, "keyboard");
    await wait(700);
    await press(admin, "main");
    await press(admin, "coding");
    await wait(600);
    const row = await admin.evaluate<string>(`
      (() => {
        const chip = [...document.querySelectorAll("button")].find((b) => b.innerText.trim() === "/clear");
        const sel = document.querySelector('button[aria-label="CLI: claude"]');
        if (!chip || !sel) return JSON.stringify({ missing: !chip ? "chip" : "selector" });
        const c = chip.getBoundingClientRect(), s = sel.getBoundingClientRect();
        return JSON.stringify({ off: +((c.top + c.height / 2) - (s.top + s.height / 2)).toFixed(1) });
      })()`);
    check("a CLI's slash commands sit on the same line as the selectors beside them", /"off":0(\.0)?[,}]/.test(row), row);
    await admin.shot(join(SHOTS, "15-coding-keyboard.png"));
  } finally {
    const noise = serverLog.split("\n").filter((line) => /error/i.test(line));
    if (noise.length) console.log(`\n  Server said:\n${noise.slice(-5).join("\n")}`);
    tidy();
  }

  console.log(`\n  Screenshots in ${SHOTS}`);
  if (failures.length) {
    console.error(`\n  ${failures.length} failed:\n    ${failures.join("\n    ")}\n`);
    process.exit(1);
  }
  console.log("\n  All good.\n");
}

main().catch((err) => {
  console.error(`\n  ${err instanceof Error ? err.message : err}\n`);
  process.exit(1);
});
