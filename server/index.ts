import "dotenv/config";
import { createServer } from "node:http";
import { hostname } from "node:os";
import express from "express";
import { Server as SocketIOServer } from "socket.io";
import { ensureFirstAccount } from "./accounts-cli.js";
import { loadConfig, localUsername } from "./auth.js";
import { authGate, gateSocketIO, mountAuthRoutes } from "./auth-routes.js";
import { dim, isLoopbackHost, localAddresses, privateAccessHints } from "./cli.js";
import { mountCwdRoute } from "./cwd.js";
import { mountLifecycleRoutes } from "./lifecycle.js";
import { gatePresence } from "./presence.js";
import { mountProxy } from "./proxy.js";
import { securityHeaders } from "./security-headers.js";
import { registerSocketHandlers } from "./socket-handlers.js";
import { startTunnel, stopTunnel } from "./tunnel.js";
import { mountUploadRoutes } from "./uploads.js";
import { mountZipRoute } from "./zip.js";

const PORT = parseInt(process.env.OTG_PORT || "7777", 10);
/**
 * Which interfaces to listen on. Unset binds all of them, which is what this
 * has always done and what the quick tunnel wants.
 *
 * Set it to `127.0.0.1` and the app is reachable only from the machine itself,
 * which is the point: an `ssh -L` forward, a Tailscale or WireGuard interface,
 * or a named tunnel then becomes the only way in, and the port is not sitting
 * open on whatever café network the laptop joined. `undefined` rather than a
 * default string because Node treats the two differently from how it looks —
 * an omitted host and an explicit `undefined` bind the same `::`, but any
 * string we invented as a default would not.
 */
const HOST = process.env.OTG_HOST || undefined;

const useTunnel = process.argv.includes("--tunnel");

async function main() {
  const app = express();
  const httpServer = createServer(app);

  // Socket.IO
  // No CORS. The client is always served by this same server, so every real
  // socket is same-origin; `origin: "*"` only ever helped a page on another
  // origin talk to it. That was one declaration away from being a hole:
  // nothing but the cookie's SameSite=Lax stops a third-party page opening a
  // socket here, and this is the layer that should not depend on it.
  const io = new SocketIOServer(httpServer, { path: "/socket.io" });
  // Reject unauthenticated sockets before any handler can create a PTY.
  gateSocketIO(io);
  // One device at a time; a second is told, and can take over.
  gatePresence(io);
  registerSocketHandlers(io);

  // Remove default request size limits for uploads
  httpServer.maxHeadersCount = 0;

  // The login gate, mounted ahead of every route below
  // (uploads, zip download, proxy, React Router) so nothing is reachable while
  // the app is locked, and ahead of the auth router so that changing the
  // password still requires a valid session once one is set.
  // Before the gate: a locked app still serves the login screen, and that page
  // wants the same policy as every other one.
  app.use(securityHeaders);
  app.use(authGate);
  // Every /api response is a snapshot of the filesystem or the live host, so a
  // reused one is wrong by definition. None of them said so: no Cache-Control,
  // no ETag, no Last-Modified — which leaves a browser free to answer from the
  // copy it already has, the URL being identical every time. That is what made
  // a reloaded file show its old contents and a changed-on-disk check keep
  // reporting the version it first saw. Set here rather than per route so a
  // route added later cannot forget it.
  app.use("/api", (_req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    next();
  });
  // Reads the live pty table, so it lives here rather than in a route.
  mountCwdRoute(app);
  mountAuthRoutes(app);
  // Checking for an update, applying one, and stopping the instance. Express
  // rather than a React Router route: it spawns the replacement, so it needs
  // the port and the launch mode this process was actually given.
  mountLifecycleRoutes(app, { port: PORT, tunnel: useTunnel });

  // Uploads stream, so they are Express routes rather than React Router ones.
  mountUploadRoutes(app);

  // Zip download for a folder, or for a multi-select group.
  mountZipRoute(app);

  // Reverse proxy (before RR handler so it gets priority)
  mountProxy(app, httpServer, PORT);

  // React Router handler (production build)
  const buildPath = new URL("../build/server/index.js", import.meta.url).pathname;
  const build = await import(buildPath);

  // Serve static assets from client build
  app.use(
    "/assets",
    express.static(new URL("../build/client/assets", import.meta.url).pathname, {
      immutable: true,
      maxAge: "1y",
    }),
  );
  app.use(express.static(new URL("../build/client", import.meta.url).pathname, { maxAge: "1h" }));

  // Reject known browser probe paths before they hit React Router
  app.use((req, res, next) => {
    if (req.url.startsWith("/apple-touch-icon") || req.url.startsWith("/.well-known/") || req.url === "/favicon.ico") {
      res.status(404).end();
      return;
    }
    next();
  });

  // React Router request handler.
  //
  // Its responses carry no Cache-Control of their own, and the document is the
  // one file that names the hashed assets — so a browser that keeps a copy
  // keeps the whole build it came from, assets included, since those are
  // served immutable for a year quite correctly. Safari does keep one: it will
  // cache a 200 with no validators on a heuristic, which is how a rebuilt app
  // kept coming up as the previous version there while Chrome picked up the
  // new one. Mounted after the static handlers so the hashed assets keep their
  // year.
  app.use((_req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    next();
  });
  const { createRequestHandler } = await import("@react-router/express");
  app.all("/{*splat}", createRequestHandler({ build }));

  // Error handler. Unmatched routes make React Router throw "No route matches
  // URL" — on a public tunnel that's constant bot/scanner noise (probes for
  // /test.cgi, /whois.cgi, etc.), not real errors. Respond 404 quietly instead
  // of letting Express log a full stack trace for each. Real errors still log.
  app.use((err: unknown, _req: express.Request, res: express.Response, next: express.NextFunction) => {
    const failure = err as { status?: number; statusCode?: number; message?: string } | null;
    const status = failure?.status ?? failure?.statusCode;
    if (status === 404 || /No route matches URL/.test(failure?.message ?? "")) {
      if (!res.headersSent) res.status(404).end();
      return;
    }
    console.error(err);
    if (!res.headersSent) res.status(500).end();
    else next(err);
  });

  // Before the port opens, both of them. A config that cannot be parsed, or
  // that is from before accounts existed, is a hard failure (see `loadConfig`)
  // — and the difference between reading it here and reading it in the banner
  // below is the difference between refusing to start and dying with the
  // socket already accepting.
  //
  // Then the account itself: nothing is served without one, so this asks for
  // it on a terminal and stops with instructions anywhere else. A fresh host
  // therefore has no window in which it is reachable and has no account, which
  // is what a setup page in the app could never avoid being.
  await ensureFirstAccount();
  const accounts = loadConfig().users.length;

  await new Promise<void>((ready) => {
    httpServer.listen(PORT, HOST, () => {
      console.log(`\n  ${dim(`OTG Code running on http://localhost:${PORT}`)}`);
      // What is actually reachable, which is not the same as what interfaces
      // exist. `localAddresses` enumerates all of them, so printing it
      // unconditionally advertised addresses that refuse the connection:
      // every LAN address under a loopback bind, and every *other* interface
      // under a bind to one specific address. Only the unbound case can
      // honestly offer the whole list.
      if (isLoopbackHost(HOST)) {
        console.log(dim(`  Bound to ${HOST} — reachable from this machine only`));
      } else if (HOST) {
        console.log(dim(`  Bound to ${HOST}:        http://${HOST}:${PORT}`));
      } else {
        // On the same network this skips DNS and Cloudflare entirely, which is
        // both faster and immune to a fresh tunnel hostname's resolver lag.
        for (const address of localAddresses(PORT)) {
          console.log(dim(`  On this network:    ${address}`));
        }
      }
      // Always at least one by here, or the server would have stopped above.
      console.log(`  Accounts: ${accounts}${dim(" — pnpm user list")}`);
      // With no tunnel there is otherwise nothing on screen saying how to
      // reach this from another device, which is the one thing a private
      // deployment needs told — and the reason people reach for the quick
      // tunnel when they did not need public exposure at all.
      if (!useTunnel) {
        const hints = privateAccessHints(PORT, HOST, localUsername(), hostname());
        if (hints.length > 0) console.log(`\n${hints.join("\n")}`);
      }
      console.log("");
      ready();
    });
  });

  if (useTunnel) {
    // cloudflared is a child process, and Node does not take children with it
    // on exit. start.sh pkills them, but running the server directly (pnpm
    // start:tunnel) would otherwise leave the tunnel alive after Ctrl+C.
    const shutdown = (signal: NodeJS.Signals) => {
      stopTunnel();
      process.kill(process.pid, signal);
    };
    process.once("SIGINT", () => {
      process.removeAllListeners("SIGINT");
      shutdown("SIGINT");
    });
    process.once("SIGTERM", () => {
      process.removeAllListeners("SIGTERM");
      shutdown("SIGTERM");
    });

    await startTunnel(PORT);
  }
}

// Non-zero, so a service manager sees a failed start rather than a clean
// exit: this is reached when the build is missing, a port is taken, or the
// config cannot be read.
main().catch((err) => {
  console.error(err);
  process.exit(1);
});
