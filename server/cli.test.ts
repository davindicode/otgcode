import { describe, expect, it } from "vitest";
import { isLoopbackHost } from "./cli";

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
