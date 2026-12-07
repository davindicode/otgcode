import type { NextFunction, Request, Response } from "express";
import { describe, expect, it, vi } from "vitest";
import { CSP, securityHeaders, wantsAppHeaders } from "./security-headers";

function run(path: string) {
  const headers: Record<string, string> = {};
  const next = vi.fn();
  securityHeaders(
    { path } as Request,
    { setHeader: (k: string, v: string) => (headers[k] = v) } as unknown as Response,
    next as NextFunction,
  );
  return { headers, next };
}

describe("the app's own security headers", () => {
  it("sets the policy on an app page and passes the request on", () => {
    const { headers, next } = run("/");
    expect(headers["Content-Security-Policy"]).toBe(CSP);
    expect(headers["X-Content-Type-Options"]).toBe("nosniff");
    expect(headers["Referrer-Policy"]).toBe("no-referrer");
    expect(next).toHaveBeenCalledOnce();
  });

  it("leaves proxied pages alone", () => {
    // They belong to whatever the user is running on localhost, and this
    // app's allowed origins are not theirs: a proxied app that loads its own
    // scripts would stop working.
    for (const path of ["/proxy", "/proxy/3000/", "/proxy/8080/main.js"]) {
      const { headers, next } = run(path);
      expect(headers, path).toEqual({});
      expect(next).toHaveBeenCalledOnce();
    }
    // Not a prefix match on the string: a route that merely starts with the
    // same letters is an app page.
    expect(wantsAppHeaders("/proxyless")).toBe(true);
  });

  it("still allows the origins the app loads code and fonts from", () => {
    // Tightening any of these breaks a feature in a way only a browser shows:
    // Monaco stops loading, PDFs render blank, the fonts fall back.
    const directive = (name: string) => CSP.split("; ").find((d) => d.startsWith(`${name} `)) ?? "";
    expect(directive("script-src")).toContain("https://cdn.jsdelivr.net");
    expect(directive("script-src")).toContain("https://unpkg.com");
    expect(directive("worker-src")).toContain("blob:");
    // The HTML preview is a blob: iframe; without this it cannot render.
    expect(directive("frame-src")).toContain("blob:");
    expect(directive("style-src")).toContain("https://fonts.googleapis.com");
    expect(directive("font-src")).toContain("https://fonts.gstatic.com");
  });

  it("keeps shut the directives that stop injected script phoning home", () => {
    expect(CSP).toContain("frame-ancestors 'none'");
    expect(CSP).toContain("object-src 'none'");
    expect(CSP).toContain("base-uri 'self'");
    expect(CSP).toContain("form-action 'self'");
    // No wildcard and no ws:/wss: host — Socket.IO reaches its own origin
    // under 'self', and anything broader is an open exfiltration channel.
    const connect = CSP.split("; ").find((d) => d.startsWith("connect-src ")) ?? "";
    expect(connect).not.toMatch(/\*|ws:|wss:/);
  });
});
