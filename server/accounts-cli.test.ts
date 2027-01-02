import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

/**
 * `pnpm user …`, as a child process.
 *
 * It reads its config dir once at import and writes the file that decides who
 * may log in, so it is exercised the way it is actually run rather than by
 * calling into it. Two of these are enough to cover what the app's own routes
 * cannot: the piped-password path, and what a rotation leaves behind.
 */

const CLI = join(import.meta.dirname, "accounts-cli.ts");
const TSX = join(import.meta.dirname, "..", "node_modules", ".bin", "tsx");

let dir: string | null = null;

function cli(args: string[], input = "") {
  dir ??= mkdtempSync(join(tmpdir(), "otg-cli-"));
  const run = spawnSync(TSX, [CLI, ...args], {
    input,
    encoding: "utf-8",
    env: { ...process.env, OTG_CONFIG_DIR: dir, NO_COLOR: "1" },
  });
  return { status: run.status, out: `${run.stdout}${run.stderr}` };
}

function config(): {
  users: { id: string; name: string; passwordHash: string; role: string }[];
  instanceName?: string;
} {
  return JSON.parse(readFileSync(join(dir as string, "config.json"), "utf-8"));
}

afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
  dir = null;
});

describe("a password that arrives on stdin", () => {
  it("is held to the same minimum as one that is typed", () => {
    expect(cli(["add", "ada", "--admin", "--password-stdin"], "hunter2x\n").status).toBe(0);
    const before = config().users[0].passwordHash;

    // The hole this covers: `--password-stdin` went straight to the hash, so
    // an empty line set an empty password — on the account that manages every
    // other account.
    const empty = cli(["password", "ada", "--password-stdin"], "\n");
    expect(empty.status).not.toBe(0);
    expect(empty.out).toMatch(/Password is required/);
    expect(config().users[0].passwordHash).toBe(before);

    const short = cli(["add", "eve", "--password-stdin"], "abc\n");
    expect(short.status).not.toBe(0);
    expect(short.out).toMatch(/at least 8 characters/);
    expect(config().users).toHaveLength(1);
  });
});

describe("rotating the session secret", () => {
  it("does not take the instance name with it", () => {
    expect(cli(["add", "ada", "--admin", "--password-stdin"], "hunter2x\n").status).toBe(0);
    const seeded = config();
    writeFileSync(join(dir as string, "config.json"), JSON.stringify({ ...seeded, instanceName: "build-box" }));

    expect(cli(["password", "ada", "--password-stdin"], "hunter22\n").status).toBe(0);
    expect(config().instanceName).toBe("build-box");
    // And the rotation did happen — that is the point of the command.
    expect(config().users[0].passwordHash).not.toBe(seeded.users[0].passwordHash);
  });
});

/**
 * The shapes this project has shipped, which only the overwrite path knows
 * about — `loadConfig` says a file is unusable and nothing about its age.
 */
describe("recognising a config file", () => {
  const file = () => {
    dir ??= mkdtempSync(join(tmpdir(), "otg-cli-"));
    return join(dir, "config.json");
  };

  it("names the release that wrote one", async () => {
    const { describeConfig } = await import("./accounts-cli");
    writeFileSync(file(), JSON.stringify({ passwordEnabled: true, passwordHash: "scrypt:aa:bb" }));
    expect(describeConfig(file())).toMatch(/From 0\.2\.x/);
    // A damaged current file holds a hash too, one account deep, and is still
    // the current shape.
    writeFileSync(file(), JSON.stringify({ users: [{ passwordHash: "scrypt:aa:bb" }] }));
    expect(describeConfig(file())).toMatch(/From 0\.3\.x/);
  });

  it("says so when the file is not one of ours", async () => {
    const { describeConfig } = await import("./accounts-cli");
    writeFileSync(file(), JSON.stringify({ hello: "world" }));
    expect(describeConfig(file())).toMatch(/any version of OTG Code/);
    // Unparseable says nothing about its age — the error itself covers that.
    writeFileSync(file(), "{");
    expect(describeConfig(file())).toBeNull();
  });
});

/**
 * What a host upgraded from 0.2.x walks into: one workspace file, no accounts,
 * and an account made by a script rather than at the first-run prompt.
 */
describe("the layout a pre-accounts install kept", () => {
  const legacy = () => join(dir as string, "workspace.json");

  it("goes to the first account, however that account is made", () => {
    dir ??= mkdtempSync(join(tmpdir(), "otg-cli-"));
    writeFileSync(legacy(), JSON.stringify({ theme: "light", fontSize: 17 }));

    const run = cli(["add", "ada", "--password-stdin"], "hunter2hunter2\n");
    expect(run.status).toBe(0);
    expect(run.out).toContain("came across");
    // Consumed, not copied: one file per account is the point.
    expect(existsSync(legacy())).toBe(false);
    expect(readFileSync(join(dir as string, "workspaces", `${config().users[0].id}.json`), "utf-8")).toContain("light");
  });

  it("is not handed to a second account added later", () => {
    dir ??= mkdtempSync(join(tmpdir(), "otg-cli-"));
    cli(["add", "ada", "--password-stdin"], "hunter2hunter2\n");
    writeFileSync(legacy(), JSON.stringify({ theme: "light" }));

    const run = cli(["add", "bob", "--password-stdin"], "hunter2hunter2\n");
    expect(run.out).not.toContain("came across");
    expect(existsSync(legacy())).toBe(true);
  });
});
