import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, openSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Express } from "express";
import { configFile } from "./auth.js";
import { requireAdmin } from "./auth-routes.js";

/**
 * Starting and stopping this instance from inside it: the update check, the
 * update itself, and the shutdown.
 *
 * All three are admin-only and none of them happens on a timer. An instance
 * that updated itself unattended would be a machine that changes under you
 * while you are working on it, and the update pulls code from a remote and
 * runs it as the launching user — which is a thing to press a button for, not
 * something to schedule.
 */

/** The checkout this file lives in: `server/` is one level down from it. */
const repoRoot = (): string => dirname(dirname(fileURLToPath(import.meta.url)));

const stateDir = (): string => dirname(configFile());
const progressFile = (): string => join(stateDir(), "update.json");
const updateLog = (): string => join(stateDir(), "update.log");

export interface UpdateProgress {
  /** Where it got to. `failed` and `done` are both final. */
  phase: "updating" | "restarting" | "done" | "failed";
  detail: string;
  /** Unix ms, so a stale attempt from last week is recognisable as one. */
  at: number;
}

export interface UpdateStatus {
  /** This checkout: the commit it is on, and the branch, if it is on one. */
  commit: string;
  branch: string | null;
  /** `origin/main` after the fetch, or null if the remote could not be read. */
  latest: string | null;
  behind: number;
  ahead: number;
  /** How many paths have uncommitted changes. Counted, not listed. */
  dirty: number;
  /** Why this instance cannot update itself, if it cannot. */
  blocked: string | null;
  progress: UpdateProgress | null;
}

/**
 * Why an update cannot run, in the words the admin sees.
 *
 * Every reason here is a refusal to touch a working checkout, which is what
 * the machine this runs on usually has: the update is `git merge --ff-only`
 * onto `main`, so anything that makes that destructive — edits not committed,
 * commits not on main, a branch of your own — stops it rather than being
 * worked around. A development checkout is the normal case, not an error, and
 * saying which of these it is beats a greyed-out button.
 */
export function updateVerdict(facts: {
  repo: boolean;
  launcher: boolean;
  dev: boolean;
  branch: string | null;
  ahead: number;
  dirty: number;
  fetched: boolean;
}): string | null {
  const { repo, launcher, dev, branch, ahead, dirty, fetched } = facts;
  if (!repo) return "This is not a git checkout, so there is nothing to update from.";
  if (!launcher) return "start.sh is missing from the checkout, and that is what relaunches the server.";
  if (dev) return "This is the dev server — it already picks up the files you edit.";
  if (!fetched) return "Could not reach the remote to see what main is at.";
  if (dirty > 0) return `${dirty} uncommitted change${dirty === 1 ? "" : "s"} here — commit, stash or discard first.`;
  if (ahead > 0) {
    const where = branch ? `This checkout is on ${branch}, which has` : "This checkout has";
    return `${where} ${ahead} commit${ahead === 1 ? "" : "s"} main does not, so it cannot fast-forward.`;
  }
  return null;
}

function git(args: string[]): string {
  return execFileSync("git", args, {
    cwd: repoRoot(),
    encoding: "utf-8",
    timeout: 30_000,
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

function gitOrNull(args: string[]): string | null {
  try {
    return git(args);
  } catch {
    return null;
  }
}

/** Whether a pid is still there. Signal 0 asks without touching it. */
function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function readProgress(): UpdateProgress | null {
  try {
    return JSON.parse(readFileSync(progressFile(), "utf-8")) as UpdateProgress;
  } catch {
    return null;
  }
}

function writeProgress(phase: UpdateProgress["phase"], detail: string): void {
  mkdirSync(stateDir(), { recursive: true, mode: 0o700 });
  const progress: UpdateProgress = { phase, detail, at: Date.now() };
  writeFileSync(progressFile(), `${JSON.stringify(progress)}\n`, { mode: 0o600 });
}

/**
 * Where this checkout stands against main.
 *
 * The fetch is the only part that touches anything, and it touches only
 * `origin/main`'s ref — no branch, no working tree. The counts are read from
 * that ref rather than from GitHub, so "behind" means commits this checkout
 * could fast-forward onto and nothing more.
 */
export function updateStatus(): UpdateStatus {
  const repo = existsSync(join(repoRoot(), ".git"));
  const launcher = existsSync(join(repoRoot(), "start.sh"));
  // `dev.ts` is the dev server's entry; nothing else is named that here.
  const dev = process.argv.some((arg) => arg.endsWith("dev.ts"));

  const fetched = repo ? gitOrNull(["fetch", "--quiet", "origin", "main"]) !== null : false;
  const commit = (repo && gitOrNull(["rev-parse", "--short", "HEAD"])) || "unknown";
  // --quiet so a detached HEAD is an empty answer rather than an error.
  const branch = (repo && gitOrNull(["rev-parse", "--abbrev-ref", "--symbolic-full-name", "HEAD"])) || null;
  const latest = fetched ? gitOrNull(["rev-parse", "--short", "origin/main"]) : null;
  const counts = fetched ? gitOrNull(["rev-list", "--left-right", "--count", "HEAD...origin/main"]) : null;
  const [ahead, behind] = counts ? counts.split(/\s+/).map(Number) : [0, 0];
  const dirty = repo ? (gitOrNull(["status", "--porcelain"]) || "").split("\n").filter(Boolean).length : 0;

  return {
    commit,
    branch: branch === "HEAD" ? null : branch,
    latest,
    behind,
    ahead,
    dirty,
    blocked: updateVerdict({ repo, launcher, dev, branch, ahead, dirty, fetched }),
    progress: readProgress(),
  };
}

/**
 * The launcher flags that put the replacement in the mode this instance is in.
 *
 * Only the tunnel lives in argv. The port is passed explicitly so the two
 * cannot disagree, and everything else rides along in the environment, which
 * the child inherits untouched — `start.sh` exports `OTG_HOST` for the server
 * it launches, so a `--private` instance comes back as `--no-tunnel` with the
 * same `OTG_HOST` still set, which is what `--private` expands to anyway.
 * Anything in front of the port — an `ssh -L` forward, a named tunnel, a
 * reverse proxy, a system `cloudflared` — is a separate process pointed at the
 * port and does not notice the swap.
 */
export function relaunchArgs(port: number, tunnel: boolean): string[] {
  const args = ["--port", String(port)];
  return tunnel ? args : [...args, "--no-tunnel"];
}

/**
 * Fast-forward to main and hand over to `start.sh`, which does the rest.
 *
 * Runs as its own detached process (`tsx server/lifecycle.ts --apply-update`)
 * because the server that started it is about to be killed by the launcher's
 * port reclaim — the one thing it must not share is a lifetime with the
 * instance being replaced. `start.sh` installs, builds, takes the port and
 * launches, in that order, so a build that fails never takes the old server
 * down: it is still serving when this gives up.
 */
async function applyUpdate(port: number, tunnel: boolean, serverPid: number): Promise<void> {
  try {
    writeProgress("updating", "Fetching main");
    // `--tags` because the build stamps itself with `git describe`: without the
    // release's tag the host would report `v0.3.1-2-gabec70b` forever and show
    // a build row next to a version row that already agrees with it.
    git(["fetch", "--quiet", "--tags", "origin", "main"]);
    git(["checkout", "--quiet", "main"]);
    git(["merge", "--ff-only", "--quiet", "origin/main"]);
    writeProgress("restarting", `Building ${git(["rev-parse", "--short", "HEAD"])} and restarting`);
  } catch (err) {
    writeProgress("failed", `Could not update the checkout: ${(err as Error).message.split("\n")[0]}`);
    return;
  }

  const log = openSync(updateLog(), "a");
  const child = spawn("./start.sh", relaunchArgs(port, tunnel), {
    cwd: repoRoot(),
    detached: true,
    // No `env`, deliberately: see `relaunchArgs`.
    stdio: ["ignore", log, log],
  });

  // Done is the server that asked for this being gone *and* the port
  // answering again. Both halves matter.
  //
  // The old server keeps serving for the whole install and build — the
  // launcher does not take the port until those have succeeded — so an
  // answer alone would be satisfied immediately, by the very instance being
  // replaced. And any HTTP status counts as an answer: the login gate replies
  // 401 to an unauthenticated poll, which is still proof of a server.
  //
  // The launcher exiting is the other outcome, and the only one it has: on
  // success it does not exit, it becomes the server. So the two are raced.
  const host = process.env.OTG_HOST || "127.0.0.1";
  const died = new Promise<string>((resolve) => {
    child.on("exit", (code) => resolve(`exit ${code}`));
    child.on("error", (err) => resolve(err.message));
  });
  const answered = (async () => {
    for (let attempt = 0; attempt < 600; attempt++) {
      await new Promise((resolve) => setTimeout(resolve, 1_000));
      if (alive(serverPid)) continue;
      try {
        await fetch(`http://${host}:${port}/api/ping`);
        return "up";
      } catch {
        // The seconds the port belongs to nobody.
      }
    }
    return "timeout";
  })();

  const outcome = await Promise.race([answered, died]);
  if (outcome === "up") {
    writeProgress("done", `Now on ${git(["rev-parse", "--short", "HEAD"])}`);
    return;
  }
  // Which failure it was decides what the person has to do, and the two are
  // very different: a build that would not compile leaves the old server
  // serving and nothing to do but read the log, while a build that compiled
  // and then would not start leaves the port empty and needs a terminal on
  // the host. The launcher takes the port only after the build, so whether
  // the old server is still there says which happened.
  writeProgress(
    "failed",
    alive(serverPid)
      ? `The new build did not come up (${outcome}). This instance is still serving the build before it — see ${updateLog()}.`
      : `The new build did not come up (${outcome}) and nothing is on the port — start it from a terminal on the host. See ${updateLog()}.`,
  );
}

export function mountLifecycleRoutes(app: Express, { port, tunnel }: { port: number; tunnel: boolean }): void {
  app.get("/api/updates", (req, res) => {
    if (!requireAdmin(req, res, "update this instance")) return;
    res.json(updateStatus());
  });

  /**
   * The running attempt, and nothing else — no git, no network.
   *
   * Its own route because the overlay polls it every couple of seconds while
   * the update runs, and the check above fetches from the remote: two fetches
   * in one checkout, one of them against the fast-forward the update is doing,
   * is a race for `index.lock`.
   */
  app.get("/api/updates/progress", (req, res) => {
    if (!requireAdmin(req, res, "update this instance")) return;
    res.json(readProgress() ?? {});
  });

  app.post("/api/updates", (req, res) => {
    if (!requireAdmin(req, res, "update this instance")) return;
    const status = updateStatus();
    if (status.blocked) {
      res.status(409).json({ error: status.blocked });
      return;
    }
    if (status.behind === 0) {
      res.status(409).json({ error: "Already on the newest commit on main." });
      return;
    }
    const entry = fileURLToPath(import.meta.url);
    // Its own pid, because the child has to know which process it is waiting
    // to see the back of, and `ppid` would not be this server.
    const args = [entry, "--apply-update", "--server-pid", String(process.pid)];
    // This node, with the flags tsx started this server with, rather than
    // `npx tsx`: npx comes with npm, which a distro's nodejs package does not
    // include, and a spawn of a missing command is an `error` event — one with
    // no listener throws, taking the server down from the Update button.
    const child = spawn(process.execPath, [...process.execArgv, ...(tunnel ? [...args, "--tunnel"] : args)], {
      cwd: repoRoot(),
      detached: true,
      stdio: "ignore",
      // The port this instance is actually on, rather than letting the child
      // re-derive it: the two agree today, and a disagreement would have the
      // replacement come up somewhere the tunnel is not pointed.
      env: { ...process.env, OTG_PORT: String(port) },
    });
    child.on("error", (err) => writeProgress("failed", `Could not start the update: ${err.message}`));
    child.unref();
    writeProgress("updating", "Starting");
    res.status(202).json({ started: true });
  });

  /**
   * Stop the instance, and the tunnel with it.
   *
   * A signal to ourselves rather than an exit, so this is the same shutdown
   * Ctrl+C performs — `stopTunnel` kills the cloudflared this server started
   * and nothing else, so a named tunnel or a system cloudflared service on the
   * same machine is left alone. Sent after the response, or the browser is
   * told nothing and shows a network error for a shutdown it asked for.
   */
  app.post("/api/shutdown", (req, res) => {
    if (!requireAdmin(req, res, "shut this instance down")) return;
    res.json({ stopping: true });
    res.on("finish", () => setTimeout(() => process.kill(process.pid, "SIGTERM"), 100));
  });
}

// Spawned by the route above, never imported for this. Run on its own so that
// killing the server it came from does not kill the update with it.
if (process.argv.includes("--apply-update")) {
  const port = Number.parseInt(process.env.OTG_PORT || "7777", 10);
  const serverPid = Number.parseInt(process.argv[process.argv.indexOf("--server-pid") + 1] || "0", 10);
  void applyUpdate(port, process.argv.includes("--tunnel"), serverPid);
}
