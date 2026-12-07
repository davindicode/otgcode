import "dotenv/config";
import { createServer } from "node:http";
import express from "express";
import { Server as SocketIOServer } from "socket.io";
import { ensureFirstAccount } from "./accounts-cli.js";
import { authGate, gateSocketIO, mountAuthRoutes } from "./auth-routes.js";
import { mountCwdRoute } from "./cwd.js";
import { gatePresence } from "./presence.js";
import { mountProxy } from "./proxy.js";
import { registerSocketHandlers } from "./socket-handlers.js";
import { mountUploadRoutes } from "./uploads.js";

const PORT = parseInt(process.env.OTG_PORT || "7777", 10);
// Same meaning as in index.ts, so a loopback-only setup can be developed
// against rather than only run.
const HOST = process.env.OTG_HOST || undefined;

async function main() {
  // Same rule as production: dev must not be a way to reach a shell on a host
  // that has no account.
  await ensureFirstAccount();

  const app = express();
  const httpServer = createServer(app);

  // Suppress max listener warnings from proxy
  httpServer.setMaxListeners(50);

  // Socket.IO — uses /socket.io path, and no CORS: the client is served by
  // this same server, so every real socket is same-origin (see index.ts).
  const io = new SocketIOServer(httpServer, { path: "/socket.io" });
  gateSocketIO(io);
  // One device at a time; a second is told, and can take over.
  gatePresence(io);
  registerSocketHandlers(io);

  // The same login gate as production, so dev behaves the same.
  app.use(authGate);
  // A cached /api response is a stale filesystem — see server/index.ts.
  app.use("/api", (_req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    next();
  });
  // Reads the live pty table, so it lives here rather than in a route.
  mountCwdRoute(app);
  mountAuthRoutes(app);

  // Uploads stream, so they are Express routes rather than React Router ones.
  mountUploadRoutes(app);

  // Reverse proxy
  mountProxy(app, httpServer, PORT);

  // Reject known noise paths before they hit React Router
  app.use((req, res, next) => {
    if (req.url.startsWith("/apple-touch-icon") || req.url.startsWith("/.well-known/") || req.url === "/favicon.ico") {
      res.status(404).end();
      return;
    }
    next();
  });

  // Vite dev server
  const vite = await import("vite");
  const viteServer = await vite.createServer({
    server: {
      middlewareMode: true,
      hmr: { server: httpServer },
    },
    appType: "custom",
  });
  app.use(viteServer.middlewares);

  // React Router dev handler
  const { createRequestHandler } = await import("@react-router/express");
  app.all("/{*splat}", (req, res, next) => {
    try {
      createRequestHandler({
        build: () => viteServer.ssrLoadModule("virtual:react-router/server-build") as any,
      })(req, res, next);
    } catch (err) {
      next(err);
    }
  });

  // Global error handler
  app.use((err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    const failure = err instanceof Error ? err : new Error(String(err));
    console.error("SSR error:", failure.message);
    if (!res.headersSent) {
      res.status(500).send(`<pre style="color:red">${failure.stack || failure.message}</pre>`);
    }
  });

  httpServer.listen(PORT, HOST, () => {
    console.log(`\n  OTG Code dev server running on http://localhost:${PORT}${HOST ? ` (bound to ${HOST})` : ""}\n`);
  });
}

main().catch(console.error);
