import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";

// Both the accounts and the tunnel record live in the config directory, and
// `auth.ts` reads where that is when it loads — so it has to be somewhere
// harmless before either module is imported.
const configDir = mkdtempSync(join(tmpdir(), "otgcode-tunnel-"));
process.env.OTG_CONFIG_DIR = configDir;
afterAll(() => rmSync(configDir, { recursive: true, force: true }));

const { readTunnelState, tunnelPrivacyWarning, writeTunnelState } = await import("./tunnel");

const admin = { role: "admin" };
const user = { role: "user" };

describe("tunnelPrivacyWarning", () => {
  it("names the user whose shell the URL exposes", () => {
    expect(tunnelPrivacyWarning("ada", [admin])).toContain('as "ada"');
  });

  it("tells the reader to keep the URL private", () => {
    expect(tunnelPrivacyWarning("ada", [admin])).toContain("Keep this URL private");
    expect(tunnelPrivacyWarning("ada", [admin, user])).toContain("Keep this URL private");
  });

  it("says how many accounts can reach it, and how many of them are admins", () => {
    // There is no zero case: the server will not listen without an account,
    // and the only way to make the first one is from a shell on the machine.
    expect(tunnelPrivacyWarning("ada", [admin])).toMatch(/One account can sign in, the admin/);
    expect(tunnelPrivacyWarning("ada", [admin, user])).toMatch(/2 accounts can sign in, of which 1 is an admin/);
    expect(tunnelPrivacyWarning("ada", [admin, admin, user])).toMatch(/3 accounts can sign in, of which 2 are admins/);
  });

  it("says every account reaches the shell, not only an admin", () => {
    // Every account runs as the same OS user, so "user" must not read as
    // restricted. DOCS.md argues it; here the subject is just "any account".
    for (const users of [[admin], [admin, user], [admin, user, user]]) {
      expect(tunnelPrivacyWarning("ada", users)).toMatch(/Any account signs in to a terminal/);
    }
  });
});

describe("the tunnel a previous run left behind", () => {
  // Far past any pid_max, so the kernel can say nothing but "no such process".
  const GONE = 2 ** 31 - 1;

  it("hands back one that is still running on the port being started", () => {
    writeTunnelState({ url: "https://kept.trycloudflare.com", pid: process.pid, port: 7777 });
    expect(readTunnelState(7777)?.url).toBe("https://kept.trycloudflare.com");
  });

  it("ignores one recorded for a different port", () => {
    // It is cloudflared's origin that is wrong, not the hostname: adopting it
    // would serve a second instance's traffic from this one.
    writeTunnelState({ url: "https://other.trycloudflare.com", pid: process.pid, port: 7777 });
    expect(readTunnelState(8080)).toBeNull();
  });

  it("ignores one whose cloudflared is gone", () => {
    writeTunnelState({ url: "https://dead.trycloudflare.com", pid: GONE, port: 7777 });
    expect(readTunnelState(7777)).toBeNull();
  });

  it("ignores a missing record rather than throwing", () => {
    rmSync(join(configDir, "tunnel.json"), { force: true });
    expect(readTunnelState(7777)).toBeNull();
  });
});
