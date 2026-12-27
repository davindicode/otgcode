# Contributing to OTG Code

Thanks for your interest in improving OTG Code! This guide covers the dev
setup, conventions, and PR workflow. What the app does and how it is put
together is in [DOCS.md](DOCS.md).

## Prerequisites

- **Node.js** `>= 22.19`
- **pnpm** `>= 10.6` (`corepack enable` will provide it)

## Setup

```bash
pnpm install
```

### Run it

```bash
pnpm dev          # local dev server (no tunnel)
bash start.sh     # production build + server + Cloudflare quick tunnel
```

By default the app runs on http://localhost:7777 (override with `OTG_PORT`).

## Checks (run before opening a PR)

CI runs these on every PR; they must pass.

```bash
pnpm lint         # Biome lint + format check (biome ci)
pnpm format       # auto-fix formatting and safe lint issues
pnpm typecheck    # React Router typegen + tsc
pnpm test         # Vitest
pnpm build        # production build
```

### Before a release, or after touching accounts and sessions

```bash
pnpm verify:ui    # a real browser, at phone size, two devices
```

Builds the app, starts it on a throwaway config with three accounts, and
walks the flows the unit tests can only see one side of: sign-in, the account
cards, the dialogs that have to escape the Settings panel, removal, the four
viewers against the CSP, the device lock, **Back to login**, and — with two
live sessions — a password change signing out one account and not the other.
It also measures one row of the keyboard, since whether two controls line up
is not something jsdom can answer. Exits non-zero on the first thing that is
wrong, and leaves screenshots in `.verify-shots/`.

Not part of `pnpm test` or CI: it needs a Chromium (`CHROME_BIN`, one
Playwright has cached, or a system one) and a port, where `pnpm test` needs
neither. It earns its keep anyway — it is what caught a session being signed
in and locked out at the same time, which took the production bundle and two
devices to see.

## Code style

Formatting and linting are handled by [Biome](https://biomejs.dev) — config in
`biome.json`. Run `pnpm format` to auto-apply. Don't hand-format; let Biome
decide. Match the conventions of the surrounding code.

## Commit messages — Conventional Commits

This project uses [Conventional Commits](https://www.conventionalcommits.org).
It keeps history readable and makes the `CHANGELOG.md` easy to assemble per
release.

Common types:

- `feat:` — a new feature
- `fix:` — a bug fix
- `chore:`, `docs:`, `style:`, `refactor:`, `test:`, `ci:` — supporting changes

Example: `fix: flip file menu upward near the bottom of the pane`

Security fixes should use `fix:` and are listed under a **Security** section in
the changelog — there is no separate security-advisory file.

## Pull request workflow

1. Branch off `main`.
2. Make your change; keep commits focused and Conventionally named.
3. Ensure `pnpm lint`, `pnpm typecheck`, `pnpm test` and `pnpm build` pass.
4. Open a PR against `main` with a short description of what and why.

## Releasing (maintainers)

Releases are cut manually:

1. Update the version in `package.json` and add a section to `CHANGELOG.md`
   (group changes under Added / Changed / Fixed / Security).
2. Check `pnpm audit` is clean. If an advisory has no published fix, record it
   in `pnpm.auditConfig` with the reason it does not apply, so that a red audit
   always means something new.
3. Merge to `main`.
4. Tag and push: `git tag -a vX.Y.Z -m "Release vX.Y.Z" && git push origin vX.Y.Z`.
5. Create a GitHub Release for the tag, using the changelog section as the notes.

The in-app version (System Info popup) is read from `package.json` at build
time, so bumping `package.json` is enough to update it.

## Project layout

```
app/                  React Router (SSR) frontend
  components/         UI — shell, tab bar, browser/, files/, terminal/
  routes/             routes + routes/api/ (file ops, tmux, system info)
  stores/             Zustand stores
  lib/                shared client helpers (clipboard, socket, workspace, constants)
server/               Node backend
  index.ts            Express + Socket.IO entry
  dev.ts              the same server for `pnpm dev`, with Vite middleware
  auth.ts             accounts, password hashing, session tokens, config file
  auth-routes.ts      login, logout, passwords, and admin account management
  accounts-cli.ts     first-run account prompt and `pnpm user …`
  security-headers.ts CSP and friends, on the app's pages but not the proxy
  presence.ts         one device per account, with takeover
  pty-manager.ts      node-pty terminal sessions
  clipboard/          pbcopy/xclip/xsel/wl-copy, on PATH in those terminals only
  socket-handlers.ts  realtime terminal I/O
  cwd.ts              server-side CWD detection (/proc, lsof, tmux)
  cli.ts              terminal output, bind-address and private-network helpers
  proxy.ts            reverse proxy
  tunnel.ts           Cloudflare quick-tunnel management
  lifecycle.ts        in-app update and shutdown, keeping the port and the tunnel
  uploads.ts          streamed and chunked uploads
  progress.ts         upload progress accounting
  zip.ts              folder downloads
start.sh              builds, installs cloudflared, runs server; --private for no tunnel
```
