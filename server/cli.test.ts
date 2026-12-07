import { describe, expect, it } from "vitest";
import { isLoopbackHost, privateAccessHints, privateNetworks } from "./cli";

describe("isLoopbackHost", () => {
  it("knows the addresses that only this machine can reach", () => {
    for (const host of ["localhost", "127.0.0.1", "127.0.0.53", "::1", "[::1]"]) {
      expect(isLoopbackHost(host), host).toBe(true);
    }
  });

  it("treats unset as binding everything, which is the default", () => {
    // Not loopback: unset means every interface, and the network addresses are
    // then the useful thing to print.
    expect(isLoopbackHost(undefined)).toBe(false);
    expect(isLoopbackHost("")).toBe(false);
  });

  it("does not mistake a routable or lookalike host for loopback", () => {
    // The last two matter: a substring match would call both of these local
    // and suppress the addresses someone actually needs — or worse, imply a
    // binding that is open to the network is not.
    for (const host of ["0.0.0.0", "::", "10.0.0.1", "192.168.1.5", "127.0.0.1.example.com", "notlocalhost"]) {
      expect(isLoopbackHost(host), host).toBe(false);
    }
  });
});

describe("telling someone how to reach a server with no tunnel", () => {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: stripping ANSI is the point
  const ansi = /\x1b\[[0-9;]*m/g;
  const plain = (lines: string[]) => lines.map((l) => l.replace(ansi, "")).join("\n");

  it("offers an SSH forward when it is bound to loopback", () => {
    // The whole point of a private deployment, and the one thing nothing on
    // screen used to say: with no tunnel URL printed there was no hint at all
    // about how to get in from another device.
    const out = plain(privateAccessHints(7777, "127.0.0.1", "ada", "box"));
    expect(out).toContain("ssh -L 7777:127.0.0.1:7777 ada@box");
    expect(out).toContain("http://localhost:7777");
  });

  it("does not offer one when the port is already reachable", () => {
    // Bound to everything: a forward would be pointless advice.
    expect(plain(privateAccessHints(7777, undefined, "ada", "box"))).not.toContain("ssh -L");
  });

  it("never suggests the network it is already bound to", () => {
    // Repeating the binding you just chose reads as though it had not worked.
    for (const net of privateNetworks()) {
      expect(plain(privateAccessHints(7777, net.address, "ada", "box"))).not.toContain(net.address);
    }
  });

  it("only counts overlay networks as private, not the LAN", () => {
    // A LAN address is not a private network: everyone on the café wifi is on
    // it. Only interfaces that are an overlay — or a 100.64/10 address, which
    // is what Tailscale hands out whatever it calls the interface — qualify.
    for (const { iface, address } of privateNetworks()) {
      const named = /^(tailscale|ts|wg|zt|tun|nebula)/i.test(iface);
      const cgnat = /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(address);
      expect(named || cgnat, `${iface} ${address}`).toBe(true);
      expect(address.startsWith("192.168."), iface).toBe(false);
    }
  });
});
