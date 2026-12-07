import { type ChildProcess, spawn } from "node:child_process";
import { existsSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadConfig, localUsername } from "./auth.js";
import { dim, green, link, probe, TICK, WARN, yellow } from "./cli.js";
import { type Progress, startProgress } from "./progress.js";

// Main OTG Code tunnel
let mainTunnelProcess: ChildProcess | null = null;

// Cloudflared loads ~/.cloudflared/config.yml AND /etc/cloudflared/config.yml (plus
// /usr/local/etc/cloudflared/...) by default. If any of those configs define an
// ingress catch-all (e.g. `http_status: 404`), it will hijack our quick-tunnel
// traffic. Passing an explicit --config to a stub bypasses all default search paths.
function stubConfigPath(): string {
  const stub = join(tmpdir(), `otgcode-cloudflared-stub-${process.pid}.yml`);
  if (!existsSync(stub)) {
    writeFileSync(stub, "no-autoupdate: true\n");
  }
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

// Spawn cloudflared once and resolve with the quick-tunnel URL, or null if it
// exits / errors / times out before emitting one.
function spawnTunnelOnce(port: number, progress: Progress): Promise<string | null> {
  return new Promise((resolve) => {
    const cfBin = findCloudflared();

    let proc: ChildProcess;
    try {
      const args = [
        "tunnel",
        "--config",
        stubConfigPath(),
        "--no-autoupdate",
        "--protocol",
        "http2",
        "--url",
        `http://localhost:${port}`,
      ];
      proc = spawn(cfBin, args, {
        stdio: ["ignore", "pipe", "pipe"],
      });
    } catch (err) {
      progress.log(`  cloudflared failed to spawn: ${(err as Error).message}`);
      resolve(null);
      return;
    }

    mainTunnelProcess = proc;

    let resolved = false;
    const settle = (url: string | null) => {
      if (resolved) return;
      resolved = true;
      clearTimeout(timeout);
      resolve(url);
    };

    const timeout = setTimeout(() => {
      if (!resolved) {
        progress.log("  cloudflared timed out before producing a tunnel URL");
        settle(null);
      }
    }, TUNNEL_STARTUP_TIMEOUT_MS);

    const handleData = (data: Buffer) => {
      const text = data.toString();
      // Surface cloudflared's own failures so a pre-URL problem isn't silent.
      // Its progress chatter is dropped: the spinner already says we're
      // waiting. Once we have a URL, stop — the rest is benign runtime noise
      // (ICMP/ping_group_range warnings, etc.).
      if (!resolved) {
        for (const line of text.split("\n")) {
          const trimmed = line.trim();
          if (!trimmed) continue;
          if (/ERR |error=|failed/i.test(trimmed)) {
            progress.log(`  [cloudflared] ${trimmed}`);
          }
        }
      }
      const match = text.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/);
      if (match && !resolved) {
        settle(match[0]);
      }
    };

    proc.stdout?.on("data", handleData);
    proc.stderr?.on("data", handleData);
    proc.on("error", (err) => {
      if (!resolved) {
        progress.log(`  cloudflared error: ${err.message}`);
        settle(null);
      }
    });
    proc.on("exit", (code, signal) => {
      // If we already have a URL this is a later teardown; otherwise it died early.
      if (!resolved) {
        progress.log(`  cloudflared exited early (code=${code} signal=${signal}) before producing a URL`);
        settle(null);
      }
      if (mainTunnelProcess === proc) {
        mainTunnelProcess = null;
      }
    });
  });
}

// Start the main OTG Code tunnel, retrying on early exit / timeout since
// trycloudflare quick-tunnel registration is intermittently flaky.
export async function startTunnel(port: number): Promise<string | null> {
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
      console.log(`\n  Tunnel URL: ${link(url)}\n`);
      printTunnelPrivacyWarning();
      await reportReachability(url);
      return url;
    }

    // Make sure a dead/stalled process is cleaned up before retrying.
    if (mainTunnelProcess) {
      mainTunnelProcess.kill();
      mainTunnelProcess = null;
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

export function stopTunnel(): void {
  if (mainTunnelProcess) {
    mainTunnelProcess.kill();
    mainTunnelProcess = null;
  }
}
