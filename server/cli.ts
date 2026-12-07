import { networkInterfaces } from "node:os";

/**
 * Console presentation helpers.
 *
 * Every escape sequence is gated on stdout being a TTY: piped to a log file or
 * a CI job, colour codes are just noise in the output.
 */
// Not `useColour`: nothing here is a React hook, but a `use` prefix makes the
// linter trace it as one — and then any caller that reaches it from inside an
// `if` is a conditional hook call, which it reports as an error.
const colourEnabled = (): boolean => !!process.stdout.isTTY && !process.env.NO_COLOR;

const wrap = (codes: string, text: string): string => (colourEnabled() ? `${codes}${text}\x1b[0m` : text);

export const dim = (text: string): string => wrap("\x1b[2m", text);
export const green = (text: string): string => wrap("\x1b[32m", text);
export const yellow = (text: string): string => wrap("\x1b[33m", text);

/** A URL the user is meant to copy: bold, underlined and cyan so it stands out
 *  from the surrounding prose. */
export const link = (url: string): string => wrap("\x1b[1;4;36m", url);

export const TICK = "✓";
export const WARN = "⚠";

/**
 * LAN addresses this server is reachable on. Worth printing next to the tunnel
 * URL: on the same network it skips DNS and Cloudflare entirely, which is both
 * faster and immune to the resolver problems a fresh quick-tunnel hostname can
 * hit.
 */
export function localAddresses(port: number): string[] {
  const out: string[] = [];
  for (const addresses of Object.values(networkInterfaces())) {
    for (const address of addresses ?? []) {
      // Node <18.4 reports family as a string, newer as a number.
      const isIPv4 = address.family === "IPv4" || (address.family as unknown as number) === 4;
      if (!isIPv4 || address.internal) continue;
      out.push(`http://${address.address}:${port}`);
    }
  }
  return out;
}

/**
 * Whether a bound host can only be reached from this machine.
 *
 * Decides one thing: whether to print the "On this network:" addresses. Those
 * come from the machine's interfaces rather than from what we bound, so when
 * bound to loopback every one of them is wrong — a LAN address that refuses
 * the connection, printed as if it were the way in.
 */
export function isLoopbackHost(host: string | undefined): boolean {
  if (!host) return false;
  return /^(localhost|127(\.\d{1,3}){3}|\[?::1\]?)$/.test(host);
}

export interface PrivateNetwork {
  iface: string;
  address: string;
}

/**
 * Interfaces that are a private overlay network rather than an ordinary LAN.
 *
 * Worth telling apart: binding one of these is the whole point of a private
 * deployment — only your own devices can reach it, there is no public inbound
 * port, and the address is stable across restarts in a way a quick-tunnel
 * hostname never is. A LAN address is none of those things, so the two must
 * not be offered as if they were the same choice.
 *
 * Matched by interface name for the usual suspects, and by the 100.64/10
 * carrier-grade NAT range regardless of name, because that is what Tailscale
 * hands out and the interface is not always called `tailscale0` (userspace
 * mode, and macOS, both name it something else).
 */
export function privateNetworks(): PrivateNetwork[] {
  const out: PrivateNetwork[] = [];
  for (const [iface, addresses] of Object.entries(networkInterfaces())) {
    for (const address of addresses ?? []) {
      const isIPv4 = address.family === "IPv4" || (address.family as unknown as number) === 4;
      if (!isIPv4 || address.internal) continue;
      const named = /^(tailscale|ts|wg|zt|tun|nebula)/i.test(iface);
      const cgnat = /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(address.address);
      if (named || cgnat) out.push({ iface, address: address.address });
    }
  }
  return out;
}

/**
 * How to reach a server that has no tunnel in front of it.
 *
 * Printed instead of the tunnel URL, because without it there is nothing on
 * screen saying how to get in from another device — which is the one thing a
 * private deployment needs to be told, and the reason people reach for the
 * quick tunnel when they did not need it.
 */
export function privateAccessHints(port: number, host: string | undefined, user: string, machine: string): string[] {
  const lines: string[] = [];
  if (isLoopbackHost(host)) {
    lines.push("  From another device, forward the port over SSH:");
    lines.push(dim(`    ssh -L ${port}:127.0.0.1:${port} ${user}@${machine}`));
    lines.push(dim(`    then open http://localhost:${port}`));
  }
  // Not the one we are already on: suggesting the binding you already chose
  // reads as though it had not worked.
  const overlays = privateNetworks().filter((n) => n.address !== host);
  if (overlays.length > 0) {
    lines.push(
      isLoopbackHost(host)
        ? "  Or bind a private network instead, reachable from your own devices:"
        : "  Private networks on this machine:",
    );
    for (const { iface, address } of overlays) {
      lines.push(dim(`    OTG_HOST=${address} ./start.sh --private   (${iface})`));
    }
  }
  return lines;
}

/**
 * Check the tunnel actually serves this app before the user goes looking.
 *
 * This runs from the host, so it proves cloudflared is routing to us — it
 * catches a config hijack or a dead origin. It cannot speak for the device the
 * user will browse from, which is the other common failure, so the caller
 * words the result accordingly.
 *
 * Retried over a generous window: a just-created quick-tunnel hostname
 * resolves intermittently for the first several seconds, and measurements on
 * the same tunnel had curl succeeding while fetch failed and then the reverse.
 * A single early attempt reports a perfectly good tunnel as broken.
 */
export async function probe(
  url: string,
  { timeoutMs = 6_000, attempts = 10, gapMs = 3_000 } = {},
): Promise<{ ok: boolean; detail: string }> {
  let last = "no attempt made";
  for (let attempt = 1; attempt <= attempts; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, { signal: controller.signal, redirect: "manual" });
      if (res.status >= 200 && res.status < 400) return { ok: true, detail: `HTTP ${res.status}` };
      last = `HTTP ${res.status}`;
    } catch (err) {
      last = (err as Error).name === "AbortError" ? "timed out" : (err as Error).message;
    } finally {
      clearTimeout(timer);
    }
    if (attempt < attempts) await new Promise((r) => setTimeout(r, gapMs));
  }
  return { ok: false, detail: last };
}
