import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";

// Both the accounts and the tunnel record live in the config directory, and
// `auth.ts` reads where that is when it loads — so it has to be somewhere
// harmless before either module is imported.
const configDir = mkdtempSync(join(tmpdir(), "otgcode-tunnel-"));
process.env.OTG_CONFIG_DIR = configDir;
afterAll(() => rmSync(configDir, { recursive: true, force: true }));

const {
  isOurCloudflared,
  metricsAddress,
  readTunnelState,
  tunnelAliveLocally,
  tunnelPrivacyWarning,
  writeTunnelState,
} = await import("./tunnel");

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

describe("asking cloudflared itself before giving a tunnel up", () => {
  // A stand-in for cloudflared's metrics server: the two endpoints adoption reads.
  async function fakeMetrics(hostname: string, ready: boolean): Promise<{ log: string; server: Server }> {
    const server = createServer((req, res) => {
      if (req.url === "/quicktunnel") return res.end(JSON.stringify({ hostname }));
      if (req.url === "/ready") {
        res.statusCode = ready ? 200 : 503;
        return res.end(JSON.stringify({ status: res.statusCode, readyConnections: ready ? 1 : 0 }));
      }
      res.statusCode = 404;
      res.end();
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as { port: number };
    return { log: `2026-12-27T21:01:02Z INF Starting metrics server on 127.0.0.1:${port}/metrics\n`, server };
  }
  const close = (server: Server) => new Promise((resolve) => server.close(resolve));

  it("reads the metrics address off cloudflared's log", () => {
    const log = "INF Initial protocol http2\nINF Starting metrics server on 127.0.0.1:20241/metrics\n";
    expect(metricsAddress(log)).toBe("127.0.0.1:20241");
    expect(metricsAddress("INF Initial protocol http2\n")).toBeNull();
  });

  it("keeps a tunnel that serves our hostname and is connected", async () => {
    const { log, server } = await fakeMetrics("kept.trycloudflare.com", true);
    expect(await tunnelAliveLocally("https://kept.trycloudflare.com", log)).toBe(true);
    await close(server);
  });

  it("does not take another tunnel on the same metrics port for ours", async () => {
    const { log, server } = await fakeMetrics("someone-else.trycloudflare.com", true);
    expect(await tunnelAliveLocally("https://kept.trycloudflare.com", log)).toBe(false);
    await close(server);
  });

  it("gives up one that has lost its connection to Cloudflare", async () => {
    const { log, server } = await fakeMetrics("kept.trycloudflare.com", false);
    expect(await tunnelAliveLocally("https://kept.trycloudflare.com", log)).toBe(false);
    await close(server);
  });

  it("gives up when there is no metrics line or nothing answers on it", async () => {
    expect(await tunnelAliveLocally("https://kept.trycloudflare.com", "")).toBe(false);
    const { log, server } = await fakeMetrics("kept.trycloudflare.com", true);
    await close(server);
    expect(await tunnelAliveLocally("https://kept.trycloudflare.com", log)).toBe(false);
  });

  it("signals a recorded pid only if it is still a cloudflared for this port", async () => {
    // A process whose command line reads like ours, without running cloudflared.
    const child = spawn(process.execPath, [
      "-e",
      "setTimeout(() => {}, 30000)",
      "cloudflared",
      "--url",
      "http://localhost:7777",
    ]);
    try {
      await new Promise((resolve) => child.once("spawn", resolve));
      expect(isOurCloudflared(child.pid as number, 7777)).toBe(true);
      expect(isOurCloudflared(child.pid as number, 8080)).toBe(false);
    } finally {
      child.kill();
    }
    // The pid a gone tunnel leaves behind, recycled by anything else: this test runner.
    expect(isOurCloudflared(process.pid, 7777)).toBe(false);
    expect(isOurCloudflared(2 ** 31 - 1, 7777)).toBe(false);
  });
});
