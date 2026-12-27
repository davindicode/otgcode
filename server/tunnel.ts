import { execFileSync, spawn } from "node:child_process";
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { configFile, loadConfig, localUsername } from "./auth.js";
import { dim, green, link, probe, TICK, WARN, yellow } from "./cli.js";
import { type Progress, startProgress } from "./progress.js";

// The running tunnel: a pid rather than a ChildProcess, because one of the two
// ways we get here is adopting a tunnel this process never spawned.
let mainTunnelPid: number | null = null;

/**
 * Where a tunnel records itself, and where cloudflared's output goes.
 *
 * Next to the accounts, so both survive an update of the checkout — and so the
 * log is in a known place rather than in whichever terminal happened to start
 * the server, which is no use at all once the server is restarted from
 * somewhere else.
 */
const stateDir = (): string => dirname(configFile());
const stateFile = (): string => join(stateDir(), "tunnel.json");
const logFile = (): string => join(stateDir(), "cloudflared.log");

interface TunnelState {
  url: string;
  pid: number;
  port: number;
}

/** A tunnel from an earlier run that is still alive and still ours to use. */
export function readTunnelState(port: number): TunnelState | null {
  try {
    const state = JSON.parse(readFileSync(stateFile(), "utf-8")) as Partial<TunnelState>;
    if (typeof state.url !== "string" || typeof state.pid !== "number" || state.port !== port) return null;
    // Signal 0 asks the kernel whether the process is there without touching
    // it. A recycled pid is the hole this leaves, and the reachability check
    // in `adoptTunnel` is what closes it: a stranger's process does not answer
    // on our hostname with our own login page.
    process.kill(state.pid, 0);
    return state as TunnelState;
  } catch {
    return null;
  }
}

export function writeTunnelState(state: TunnelState): void {
  mkdirSync(stateDir(), { recursive: true, mode: 0o700 });
  // The URL is the credential half of a quick tunnel, so it is written as
  // privately as the accounts beside it.
  writeFileSync(stateFile(), `${JSON.stringify(state, null, 2)}\n`, { mode: 0o600 });
}

function clearTunnelState(): void {
  rmSync(stateFile(), { force: true });
}

// Cloudflared loads ~/.cloudflared/config.yml AND /etc/cloudflared/config.yml (plus
// /usr/local/etc/cloudflared/...) by default. If any of those configs define an
// ingress catch-all (e.g. `http_status: 404`), it will hijack our quick-tunnel
// traffic. Passing an explicit --config to a stub bypasses all default search paths.
//
// One file, beside the rest of our state. It used to carry the pid and live in
// the shared temp directory, which left one behind on every run for nobody to
// clean up.
function stubConfigPath(): string {
  const stub = join(stateDir(), "cloudflared-stub.yml");
  mkdirSync(stateDir(), { recursive: true, mode: 0o700 });
  writeFileSync(stub, "no-autoupdate: true\n");
  return stub;
}

function findCloudflared(): string {
  if (process.env.CLOUDFLARED_BIN && existsSync(process.env.CLOUDFLARED_BIN)) {
    return process.env.CLOUDFLARED_BIN;
  }
  const binDir = join(process.cwd(), ".bin");
  const localBin = join(binDir, "cloudflared");
  if (existsSync(localBin)) return localBin;
  const localExe = join(binDir, "cloudflared.exe");
  if (existsSync(localExe)) return localExe;
  return "cloudflared";
}

// A quick-tunnel URL is unauthenticated and publicly routable: anyone who has
// it gets this machine's terminal as the launching user, plus read/write access
// to every file that user can reach. Say so next to the URL, every time.
export function tunnelPrivacyWarning(username: string, users: { role: string }[]): string {
  const admins = users.filter((u) => u.role === "admin").length;
  return [
    "  ⚠  Keep this URL private, between designated users only.",
    `     Any account signs in to a terminal on this machine as "${username}",`,
    "     including read/write access associated with that system user.",
    users.length === 1
      ? "     One account can sign in, the admin."
      : `     ${users.length} accounts can sign in, of which ${admins} ${admins === 1 ? "is an admin" : "are admins"}.`,
  ].join("\n");
}

/**
 * Confirm the tunnel serves this app, so a broken one is obvious immediately
 * rather than after the user has tried it on another device.
 */
async function reportReachability(url: string): Promise<void> {
  const check = startProgress("Checking the tunnel");
  const { ok, detail } = await probe(url);
  check.stop();

  if (ok) {
    console.log(`  ${green(TICK)} Tunnel reachable from this machine ${dim(`(${detail})`)}`);
    console.log(dim("     If a phone or laptop can't open it, that's DNS on that device — set it to 1.1.1.1."));
    return;
  }
  // A fresh hostname resolves intermittently for a while, so this is far more
  // often a slow resolver than a broken tunnel. Don't cry wolf.
  console.log(`  ${yellow(WARN)} Couldn't confirm the tunnel yet ${dim(`(${detail})`)}`);
  console.log(dim("     Usually DNS catching up with a new hostname — try the URL anyway, or set DNS to 1.1.1.1."));
}

function printTunnelPrivacyWarning(): void {
  console.log(`\n${tunnelPrivacyWarning(localUsername(), loadConfig().users)}\n`);
}

// How long to wait for a quick-tunnel URL before giving up on one attempt.
const TUNNEL_STARTUP_TIMEOUT_MS = 30_000;
// How many times to retry when cloudflared exits or times out before emitting a URL.
const TUNNEL_MAX_ATTEMPTS = 3;
// How often to read the log while waiting for the URL to appear in it.
const LOG_POLL_MS = 250;

const URL_PATTERN = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/;

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

function readLog(): string {
  try {
    return readFileSync(logFile(), "utf-8");
  } catch {
    return "";
  }
}

/**
 * Where cloudflared serves its metrics, from the line it logs when it starts.
 * It picks the port itself (20241 and up), so the log is the only record.
 */
export function metricsAddress(log: string): string | null {
  return log.match(/Starting metrics server on (127\.0\.0\.1:\d+)/)?.[1] ?? null;
}

/**
 * Ask cloudflared itself, over loopback, whether it still serves `url` and
 * holds a connection to Cloudflare's edge. No DNS and no round trip through
 * the edge, so it answers when the public check cannot: a resolver that has
 * not caught up, an egress filter, a Cloudflare hiccup on this machine's
 * path. The hostname is compared, so a different tunnel that happens to have
 * taken the same metrics port does not pass for ours.
 */
export async function tunnelAliveLocally(url: string, log = readLog()): Promise<boolean> {
  const addr = metricsAddress(log);
  if (!addr) return false;
  try {
    const signal = AbortSignal.timeout(2_000);
    const qt = await fetch(`http://${addr}/quicktunnel`, { signal });
    if (!qt.ok || ((await qt.json()) as { hostname?: string }).hostname !== new URL(url).hostname) return false;
    return (await fetch(`http://${addr}/ready`, { signal })).ok;
  } catch {
    return false;
  }
}

/**
 * Whether `pid` is a cloudflared pointed at this port, by its command line. A
 * recorded pid can be recycled by an unrelated process once the tunnel is
 * gone, and that one is not ours to signal.
 */
export function isOurCloudflared(pid: number, port: number): boolean {
  try {
    const args = execFileSync("ps", ["-o", "args=", "-p", String(pid)], { encoding: "utf-8" });
    return args.includes("cloudflared") && args.includes(`localhost:${port}`);
  } catch {
    return false;
  }
}

function killTunnel(pid: number): void {
  try {
    process.kill(pid);
  } catch {
    // Already gone, which is the state we wanted it in.
  }
}

/**
 * Spawn cloudflared once and resolve with the quick-tunnel URL, or null if it
 * exits / errors / times out before emitting one.
 *
 * It is spawned detached, with its output going to a file rather than to a
 * pipe, so that it outlives this process: an update stops the server, puts a
 * new build on the same port and lets the next one take the tunnel back over,
 * which keeps the URL that is often the only way in to the machine. Both
 * halves are needed — with its stdout and stderr on a pipe, cloudflared dies
 * shortly after the process holding the read end does (measured: killed the
 * parent, the tunnel went with it; the same test with the output on a file
 * served a replacement origin on the same URL).
 */
async function spawnTunnelOnce(port: number, progress: Progress): Promise<string | null> {
  const cfBin = findCloudflared();
  let exited: string | null = null;

  try {
    mkdirSync(stateDir(), { recursive: true, mode: 0o700 });
    // Truncated per attempt, so the log is this tunnel's and does not grow
    // without end across restarts.
    const log = openSync(logFile(), "w");
    const proc = spawn(
      cfBin,
      [
        "tunnel",
        "--config",
        stubConfigPath(),
        "--no-autoupdate",
        "--protocol",
        "http2",
        "--url",
        `http://localhost:${port}`,
      ],
      { stdio: ["ignore", log, log], detached: true },
    );
    closeSync(log);
    mainTunnelPid = proc.pid ?? null;
    proc.on("error", (err) => {
      exited = `cloudflared error: ${err.message}`;
    });
    proc.on("exit", (code, signal) => {
      exited = `cloudflared exited (code=${code} signal=${signal})`;
      if (mainTunnelPid === proc.pid) mainTunnelPid = null;
    });
  } catch (err) {
    progress.log(`  cloudflared failed to spawn: ${(err as Error).message}`);
    return null;
  }

  for (let waited = 0; waited < TUNNEL_STARTUP_TIMEOUT_MS; waited += LOG_POLL_MS) {
    await sleep(LOG_POLL_MS);
    const match = readLog().match(URL_PATTERN);
    if (match) return match[0];
    if (exited) break;
  }

  // Say what cloudflared said, rather than only that it did not work. Its
  // progress chatter is left in the log; only the failures are worth the
  // screen, and only the last few of them.
  progress.log(`  ${exited ?? "cloudflared timed out before producing a tunnel URL"}`);
  for (const line of readLog()
    .split("\n")
    .filter((line) => /ERR |error=|failed/i.test(line))
    .slice(-3)) {
    progress.log(`  [cloudflared] ${line.trim()}`);
  }
  return null;
}

/**
 * Take back the tunnel a previous run left behind.
 *
 * This is what makes a restart keep its URL. The hostname belongs to
 * cloudflared, not to us, and cloudflared is pointed at a port rather than at
 * a process — so a new server listening on that port is served by the old
 * tunnel without it noticing the swap. On a machine whose only way in is the
 * tunnel URL, a new hostname on every restart means upgrading locks you out.
 *
 * Reachability is the test, not the pid: we are already listening by the time
 * this runs, so a 2xx through that hostname proves the tunnel is alive *and*
 * still routed here. When that check fails, cloudflared is asked directly over
 * loopback before anything is given up, because the public check can fail on
 * this machine's DNS alone. Only a tunnel that fails both is replaced — and
 * killed, if it is still ours, rather than left running beside the
 * replacement: two quick tunnels for one app is the state nobody can debug.
 */
async function adoptTunnel(port: number): Promise<string | null> {
  const state = readTunnelState(port);
  if (!state) return null;

  const check = startProgress("Reusing the tunnel from the previous run");
  const { ok, detail } = await probe(state.url, { attempts: 2, gapMs: 1_500, timeoutMs: 5_000 });
  check.stop();

  // A failed public check is not enough to give the hostname up: replacing a
  // live tunnel loses the URL for good, which on a machine reached only
  // through it is a lockout. cloudflared gets the last word.
  const aliveLocally = !ok && (await tunnelAliveLocally(state.url));

  if (!ok && !aliveLocally) {
    console.log(dim(`  Previous tunnel no longer answering (${detail}) — starting a new one`));
    if (isOurCloudflared(state.pid, port)) killTunnel(state.pid);
    clearTunnelState();
    return null;
  }

  mainTunnelPid = state.pid;
  console.log(`\n  Tunnel URL: ${link(state.url)} ${dim("(kept from the previous run)")}\n`);
  printTunnelPrivacyWarning();
  if (ok) {
    console.log(`  ${green(TICK)} Tunnel reachable from this machine ${dim(`(${detail})`)}`);
  } else {
    console.log(`  ${yellow(WARN)} Couldn't reach the URL from this machine ${dim(`(${detail})`)}`);
    console.log(dim("     cloudflared reports it connected and serving this hostname, so it was kept."));
  }
  return state.url;
}

// Start the main OTG Code tunnel, retrying on early exit / timeout since
// trycloudflare quick-tunnel registration is intermittently flaky.
export async function startTunnel(port: number): Promise<string | null> {
  const adopted = await adoptTunnel(port);
  if (adopted) return adopted;

  const progress = startProgress("Generating tunnel URL");
  try {
    return await runTunnelAttempts(port, progress);
  } finally {
    progress.stop();
  }
}

async function runTunnelAttempts(port: number, progress: Progress): Promise<string | null> {
  for (let attempt = 1; attempt <= TUNNEL_MAX_ATTEMPTS; attempt++) {
    const url = await spawnTunnelOnce(port, progress);
    if (url) {
      progress.stop();
      if (mainTunnelPid) writeTunnelState({ url, pid: mainTunnelPid, port });
      console.log(`\n  Tunnel URL: ${link(url)}\n`);
      printTunnelPrivacyWarning();
      await reportReachability(url);
      return url;
    }

    // Make sure a dead/stalled process is cleaned up before retrying.
    if (mainTunnelPid) {
      killTunnel(mainTunnelPid);
      mainTunnelPid = null;
    }

    if (attempt < TUNNEL_MAX_ATTEMPTS) {
      progress.log(`  Tunnel attempt ${attempt}/${TUNNEL_MAX_ATTEMPTS} failed, retrying...`);
    } else {
      progress.stop();
      console.log(`\n  Could not establish a Cloudflare tunnel after ${TUNNEL_MAX_ATTEMPTS} attempts.`);
      console.log(`  Server is still running locally at http://localhost:${port}\n`);
    }
  }
  return null;
}

/**
 * Shut the tunnel down, for a server that is stopping for good.
 *
 * Only reached on SIGINT/SIGTERM — Ctrl+C means the URL is finished with. A
 * server replaced by a newer build is killed outright instead, which skips
 * this and is exactly how the tunnel survives to be adopted.
 */
export function stopTunnel(): void {
  if (mainTunnelPid) {
    killTunnel(mainTunnelPid);
    mainTunnelPid = null;
  }
  clearTunnelState();
}
