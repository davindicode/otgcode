import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";
import type { Workspace } from "./workspace.shared";

/** Every dir `withDir` made, so a test run does not leave one per test in /tmp. */
const made: string[] = [];
afterAll(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

/**
 * A config dir of its own per test, with the module freshly imported against
 * it: `CONFIG_DIR` is read once at import, the same way the server reads it.
 */
async function withDir(): Promise<{
  dir: string;
  ws: typeof import("./workspace.server");
}> {
  const dir = mkdtempSync(join(tmpdir(), "otg-ws-"));
  made.push(dir);
  // CONFIG_DIR is read once, at import, so the module has to be reloaded.
  vi.resetModules();
  process.env.OTG_CONFIG_DIR = dir;
  const ws = await import("./workspace.server");
  return { dir, ws };
}

const ID = "a1b2c3";

describe("the workspace an install kept before there were accounts", () => {
  it("comes across to the first account, and the old file goes", async () => {
    const { dir, ws } = await withDir();
    // The shape did not change with accounts, so this is what 0.2.x wrote.
    writeFileSync(join(dir, "workspace.json"), JSON.stringify({ theme: "light", fontSize: 17 }));

    expect(ws.portSingleWorkspace(ID)).toBe(true);

    const ported = JSON.parse(readFileSync(join(dir, "workspaces", `${ID}.json`), "utf-8")) as Workspace;
    expect(ported.theme).toBe("light");
    expect(ported.fontSize).toBe(17);
    // Consumed: one file per account, and a leftover would land on the next
    // account made here too.
    expect(existsSync(join(dir, "workspace.json"))).toBe(false);
  });

  it("leaves an account that already has one alone", async () => {
    const { dir, ws } = await withDir();
    ws.saveWorkspace(ID, { theme: "dark" });
    writeFileSync(join(dir, "workspace.json"), JSON.stringify({ theme: "light" }));

    expect(ws.portSingleWorkspace(ID)).toBe(false);
    expect(ws.loadWorkspace(ID).theme).toBe("dark");
  });

  it("says nothing came across when there is nothing to carry", async () => {
    const { ws } = await withDir();
    expect(ws.portSingleWorkspace(ID)).toBe(false);
  });
});
