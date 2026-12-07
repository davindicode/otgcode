import { readFileSync, rmSync } from "node:fs";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { portSingleWorkspace } from "../app/lib/workspace.server.js";
import {
  addAccount,
  ConfigError,
  configFile,
  findUserByName,
  hashPassword,
  isLastAdmin,
  loadConfig,
  MIN_PASSWORD_LENGTH,
  resetConfigCache,
  saveConfig,
  validatePassword,
  validateUsername,
} from "./auth.js";
import { dim, green, WARN, yellow } from "./cli.js";

/**
 * Seeding the first account, and managing accounts without a browser.
 *
 * The first one cannot be made through the app. A setup page reachable before
 * anyone has signed in is a page that hands the admin account to whoever opens
 * the URL first — tolerable while the only entry was a random quick-tunnel
 * hostname, and not tolerable now that `OTG_HOST` invites a fixed address
 * behind a reverse proxy or a named tunnel. Seeding it here means the first
 * account can only be made by someone who already has a shell on the machine,
 * which is the one person who does not need an account to get one.
 */

interface Prompter {
  ask: (question: string) => Promise<string>;
  askHidden: (question: string) => Promise<string>;
  close: () => void;
}

/**
 * One readline interface for the whole conversation, reading from a queue of
 * lines rather than asking for one at a time.
 *
 * `rl.question` only hears the line that arrives while it is waiting. Anything
 * already buffered is emitted and dropped, which is not a theoretical case:
 * paste a username and password together, or pipe them in from a script, and
 * the first prompt swallows all of it while the second waits forever on input
 * that is already gone. Queueing every `line` event makes both work.
 *
 * Hiding a password means printing the prompt here and letting readline echo
 * nothing, so the suppression can be absolute. Filtering what readline is
 * about to write does not work: it passes the whole refreshed line, prompt and
 * typing together, with no way to allow one and not the other.
 */
function prompter(): Prompter {
  const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  const internals = rl as unknown as { _writeToOutput: (s: string) => void };
  const write = internals._writeToOutput.bind(rl);
  let hiding = false;
  internals._writeToOutput = (s: string) => {
    if (!hiding) write(s);
  };

  const buffered: string[] = [];
  let waiting: ((line: string) => void) | null = null;
  rl.on("line", (line) => {
    if (waiting) {
      const resolve = waiting;
      waiting = null;
      resolve(line);
    } else {
      buffered.push(line);
    }
  });

  const nextLine = () =>
    new Promise<string>((resolve) => {
      const queued = buffered.shift();
      if (queued !== undefined) resolve(queued);
      else waiting = resolve;
    });

  const question = async (prompt: string, hidden: boolean) => {
    process.stdout.write(prompt);
    hiding = hidden;
    const answer = await nextLine();
    hiding = false;
    // readline echoed the newline for a visible answer; a hidden one needs one.
    if (hidden) process.stdout.write("\n");
    return answer;
  };

  return {
    ask: (q) => question(q, false),
    askHidden: (q) => question(q, true),
    close: () => rl.close(),
  };
}

/** A password, asked for twice, never echoed and never in argv. */
async function askPassword(io: Prompter): Promise<string | null> {
  const first = await io.askHidden("  Password: ");
  if (first.length < MIN_PASSWORD_LENGTH) {
    console.error(yellow(`  Password must be at least ${MIN_PASSWORD_LENGTH} characters.`));
    return null;
  }
  const again = await io.askHidden("  Confirm password: ");
  if (first !== again) {
    console.error(yellow("  Passwords do not match."));
    return null;
  }
  return first;
}

/**
 * Read a password from stdin instead of a prompt, for scripting.
 *
 * `--password-stdin` rather than a `--password` flag, for the reason every
 * other tool landed on the same thing: an argument is in the shell history and
 * visible in `ps` to every other user on the box.
 */
function readStdin(): Promise<string> {
  return new Promise((resolve) => {
    let data = "";
    process.stdin.setEncoding("utf-8");
    process.stdin.on("data", (chunk) => {
      data += chunk;
    });
    process.stdin.on("end", () => resolve(data.replace(/\r?\n$/, "")));
  });
}

/**
 * Every config shape this project has shipped, for the one place that
 * overwrites one. A practical record: what a file from each release can be
 * recognised by, and the one line worth saying about it. Anything it does not
 * match is not ours.
 *
 * What is *carried over* from a recognised one belongs with the thing that
 * ports it — see `portSingleWorkspace` for the layout. Nothing in config.json
 * is ever reused: it holds a password, and an old one was shared.
 */
const KNOWN_CONFIGS: { version: string; is: (c: Record<string, unknown>) => boolean; was: string }[] = [
  { version: "0.3.x", is: (c) => Array.isArray(c.users), was: "the current shape" },
  {
    version: "0.2.x",
    // A password at the top level and no accounts. Both halves: a damaged
    // current file can hold a hash too, one account deep.
    is: (c) => typeof c.passwordHash === "string" && !Array.isArray(c.users),
    was: "one global password",
  },
];

/**
 * Which release wrote this file, when it parses at all.
 *
 * Each shape is recognised by what only it has, so the order of the list
 * decides nothing. Null means it parsed and matched nothing — not every
 * config.json in a home directory is this project's.
 */
export function describeConfig(file: string): string | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(file, "utf-8"));
  } catch {
    // Says nothing about which version wrote it; `detail` already says this.
    return null;
  }
  if (!parsed || typeof parsed !== "object") return "Not a shape any version of OTG Code wrote.";
  const known = KNOWN_CONFIGS.find((k) => k.is(parsed as Record<string, unknown>));
  return known ? `From ${known.version} — ${known.was}.` : "Not a shape any version of OTG Code wrote.";
}

/**
 * Offer to start over from a config file that cannot be used.
 *
 * `loadConfig` throws for every caller, which is what keeps a request handler
 * from ever proceeding on a file it could not read. This is the one place that
 * is allowed to do something about it, because it runs before the port opens
 * and it has a person to ask.
 *
 * On a terminal it says what is wrong and offers to delete the file. Anywhere
 * else it prints the path and stops: a service must not silently delete the
 * thing that decides who can log in because nobody was watching.
 */
async function offerReset(err: ConfigError, open: () => Prompter): Promise<void> {
  const file = configFile();
  console.error(`\n  ${yellow(`${WARN} Unusable config file`)}`);
  console.error(dim(`  ${file}\n`));
  // `detail` is a fragment so the thrown message reads as one sentence; here
  // it is the whole line, so it starts the sentence instead.
  console.error(`  ${err.detail[0].toUpperCase()}${err.detail.slice(1)}`);
  const shape = describeConfig(file);
  if (shape) console.error(`  ${shape}`);
  console.error("  This file decides who may reach a shell here, so it is not guessed at.\n");
  console.error("  Editing it by hand? Answer no and repair it. Starting over means");
  console.error("  creating an account now; files and tmux sessions are untouched.\n");

  if (!process.stdin.isTTY) {
    console.error("  Delete it and restart to start over:\n");
    console.error(`    rm ${file}\n`);
    process.exit(1);
  }

  // The caller's prompter, not one of ours. Closing an interface strands
  // whatever stdin had already buffered, so a `y` typed ahead of the username
  // and password — or all four piped in at once — left the next prompt waiting
  // on input that was gone. One interface for the whole conversation.
  const answer = (await open().ask("  Delete it and create a new account? [y/N] ")).trim().toLowerCase();
  if (answer !== "y" && answer !== "yes") {
    console.error(`\n  Left alone. Repair it, or delete it yourself:\n\n    rm ${file}\n`);
    process.exit(1);
  }

  rmSync(file, { force: true });
  // The throw happened inside `loadConfig`, so nothing was cached — but the
  // next call has to reach the filesystem rather than a memo of the failure.
  resetConfigCache();
  console.log(`\n  ${green("✓")} Removed. ${dim("~/.otgcode/workspaces/ is left in place, keyed by account.")}`);
}

const HOW = "  pnpm user add <username>";

/**
 * Make sure this host has an account before the port opens.
 *
 * Interactive, so `./start.sh` on a laptop is still one command: it asks here
 * and carries on. Non-interactive — systemd, Docker, a CI runner — it says
 * what to run and stops, because the alternative is a service that either
 * hangs on a prompt nobody can see or starts up with no way in.
 */
export async function ensureFirstAccount(): Promise<void> {
  // Opened on demand and shared by everything below, including the reset
  // question: see `offerReset`.
  let io: Prompter | undefined;
  const open = (): Prompter => {
    io ||= prompter();
    return io;
  };

  try {
    try {
      if (loadConfig().users.length > 0) return;
    } catch (err) {
      if (!(err instanceof ConfigError)) throw err;
      // Either this exits, or the file is gone and we fall through to creating
      // the first account below — the same path a fresh host takes.
      await offerReset(err, open);
    }

    if (!process.stdin.isTTY) {
      console.error(`\n${yellow("  No account on this host, and nothing is served without one.")}`);
      console.error("  Create the first one (it will be an admin):\n");
      console.error(`${HOW}\n`);
      process.exit(1);
    }

    console.log(`\n  ${green("First run.")} Create the admin account for this machine.`);
    console.log(dim("  It manages the others from the app afterwards.\n"));

    for (;;) {
      const name = (await open().ask("  Username: ")).trim();
      const badName = validateUsername(name);
      if (badName) {
        console.error(yellow(`  ${badName}`));
        continue;
      }
      const password = await askPassword(open());
      if (password === null) continue;

      const result = addAccount(loadConfig(), name, password, "admin");
      if ("error" in result) {
        console.error(yellow(`  ${result.error}`));
        continue;
      }
      saveConfig(result.config);
      console.log(`\n  ${green("✓")} Created ${result.user.name} (admin).`);
      // Anything an install from before accounts left behind — see
      // `portSingleWorkspace`, which is the only thing that knows about it.
      if (portSingleWorkspace(result.user.id)) {
        console.log(dim("  Tabs, theme and saved commands came across."));
      }
      console.log("");
      return;
    }
  } finally {
    // Released before the server takes stdin for anything else.
    if (io) io.close();
  }
}

// ---------------------------------------------------------------------------
// `pnpm user …`
// ---------------------------------------------------------------------------

function usage(): never {
  console.log(`
  Manage OTG Code accounts on this host.

    pnpm user list
    pnpm user add <username> [--admin] [--password-stdin]
    pnpm user remove <username>
    pnpm user password <username> [--password-stdin]

  The first account is always an admin. The rest is easier from the app's
  Settings, which is where this stops being needed.
`);
  process.exit(1);
}

async function passwordFor(flags: Set<string>): Promise<string | null> {
  if (flags.has("--password-stdin")) {
    const piped = await readStdin();
    // Checked here, not only at the prompt. `--password-stdin` went straight
    // to the hash, so `echo -n "" | pnpm user password ada --password-stdin`
    // set an empty one — a login the app's own rules would have refused, on
    // the account that can manage every other account.
    const invalid = validatePassword(piped);
    if (invalid) {
      console.error(yellow(`\n  ${invalid}\n`));
      return null;
    }
    return piped;
  }
  const io = prompter();
  try {
    return await askPassword(io);
  } finally {
    io.close();
  }
}

async function main(argv: string[]): Promise<void> {
  const flags = new Set(argv.filter((a) => a.startsWith("--")));
  const [command, name] = argv.filter((a) => !a.startsWith("--"));

  if (command === "list") {
    const { users } = loadConfig();
    if (users.length === 0) {
      console.log(`\n  No accounts yet.\n\n${HOW}\n`);
      return;
    }
    console.log("");
    for (const u of users) console.log(`  ${u.name}${u.role === "admin" ? dim("  admin") : ""}`);
    console.log("");
    return;
  }

  if (!name) usage();

  if (command === "add") {
    const password = await passwordFor(flags);
    if (password === null) process.exit(1);
    const config = loadConfig();
    // Whether this is the account an install from before accounts is being
    // given, which decides the layout below.
    const first = config.users.length === 0;
    const result = addAccount(config, name, password, flags.has("--admin") ? "admin" : "user");
    if ("error" in result) {
      console.error(yellow(`\n  ${result.error}\n`));
      process.exit(1);
    }
    saveConfig(result.config);
    console.log(`\n  ${green("✓")} Created ${result.user.name}${result.user.role === "admin" ? " (admin)" : ""}.`);
    // The same inheritance the first-run prompt performs — see
    // `portSingleWorkspace`. It was only wired there, so an instance seeded
    // from a script instead of a terminal silently lost the layout it had,
    // which is exactly how a 0.2.x host gets upgraded. Only the first account:
    // a second one added later would be helping itself to somebody else's tabs.
    if (first && portSingleWorkspace(result.user.id)) {
      console.log(dim("  Tabs, theme and saved commands came across."));
    }
    console.log("");
    return;
  }

  if (command === "remove") {
    const config = loadConfig();
    const user = findUserByName(config, name);
    if (!user) {
      console.error(yellow(`\n  No account called ${name}.\n`));
      process.exit(1);
    }
    if (isLastAdmin(config, user.id)) {
      console.error(yellow(`\n  ${name} is the only admin. Make someone else an admin first.\n`));
      process.exit(1);
    }
    // The removed account's cookie stops working because there is no longer a
    // user for it to name; nobody else is signed out. A server already running
    // notices this write — see `loadConfig`.
    saveConfig({ ...config, users: config.users.filter((u) => u.id !== user.id) });
    console.log(`\n  ${green("✓")} Removed ${user.name}.\n`);
    return;
  }

  if (command === "password") {
    const config = loadConfig();
    const user = findUserByName(config, name);
    if (!user) {
      console.error(yellow(`\n  No account called ${name}.\n`));
      process.exit(1);
    }
    const password = await passwordFor(flags);
    if (password === null) process.exit(1);
    saveConfig({
      ...config,
      users: config.users.map((u) => (u.id === user.id ? { ...u, passwordHash: hashPassword(password) } : u)),
    });
    console.log(`\n  ${green("✓")} Set a new password for ${user.name}. Only ${user.name} is signed out.\n`);
    return;
  }

  usage();
}

// Run only when this file is the program, so importing `ensureFirstAccount`
// from the server does not start a CLI.
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main(process.argv.slice(2)).catch((err) => {
    console.error(`\n  ${(err as Error).message}\n`);
    process.exit(1);
  });
}
