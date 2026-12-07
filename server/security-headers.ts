import type { NextFunction, Request, Response } from "express";

/**
 * Content-Security-Policy for the app's own pages.
 *
 * The app renders markdown and file contents, so an injection that got past
 * DOMPurify would run with a terminal and the whole filesystem behind it. What
 * this policy is really for is the second half of that: `connect-src` and
 * `form-action` mean injected script has nowhere to send what it reads, which
 * is the part that turns a scripting bug into a breach.
 *
 * `unsafe-inline` and `unsafe-eval` are in script-src because Monaco needs
 * both, so this is not an anti-XSS wall and does not pretend to be one. The
 * directives that cost nothing and still hold — frame-ancestors, object-src,
 * base-uri, form-action — are the rest of the value.
 *
 * The allowed origins are the ones the app actually loads from: Monaco from
 * jsdelivr, the pdf.js worker from unpkg, and Google Fonts. Worth saying
 * plainly that this is real third-party trust — two CDNs serve executable code
 * at runtime, and vendoring them is the only way out of it.
 *
 * `img-src` allows any https origin rather than 'self'. A README with badges
 * in it is an ordinary thing to preview, and blocking those to close an
 * image-beacon channel while connect-src is already shut is a bad trade.
 *
 * One inheritance to know about: the HTML preview renders into a `blob:`
 * iframe, and a local-scheme document inherits its parent's policy, so a
 * previewed file gets this one too. Inline script and eval still run, but a
 * resource it pulls from another origin will not load. That iframe is
 * sandboxed without allow-same-origin, so it is contained either way and this
 * only costs fidelity. `frame-src blob:` is what lets it render at all.
 */
export const CSP = [
  "default-src 'self'",
  "base-uri 'self'",
  "object-src 'none'",
  "frame-ancestors 'none'",
  "form-action 'self'",
  "script-src 'self' 'unsafe-inline' 'unsafe-eval' blob: https://cdn.jsdelivr.net https://unpkg.com",
  "worker-src 'self' blob:",
  "frame-src 'self' blob:",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://cdn.jsdelivr.net",
  "font-src 'self' data: https://fonts.gstatic.com https://cdn.jsdelivr.net",
  "img-src 'self' data: blob: https:",
  "connect-src 'self' https://cdn.jsdelivr.net https://unpkg.com",
].join("; ");

/**
 * Whether this app's own headers belong on the response.
 *
 * False for /proxy, whose pages belong to whatever the user is running on
 * localhost: this app's allowed origins are not theirs, and imposing them
 * would break any proxied app that loads anything at all. The proxy is also
 * why frame-ancestors can be 'none' — it opens in a tab, never an iframe.
 */
export function wantsAppHeaders(path: string): boolean {
  return !(path === "/proxy" || path.startsWith("/proxy/"));
}

/** CSP and the two cheap headers beside it, on everything but the proxy. */
export function securityHeaders(req: Request, res: Response, next: NextFunction): void {
  if (wantsAppHeaders(req.path)) {
    res.setHeader("Content-Security-Policy", CSP);
    res.setHeader("X-Content-Type-Options", "nosniff");
    // No URL from here belongs in another site's logs: the tunnel hostname is
    // itself the secret that fronts this app.
    res.setHeader("Referrer-Policy", "no-referrer");
  }
  next();
}
