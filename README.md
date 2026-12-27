<p align="center">
  <img src="public/logo-square.png" alt="OTG Code" width="128" />
</p>

<h1 align="center">OTG Code</h1>
<p align="center"><em>On-The-Go Code — a mobile-first, terminal-focused development environment in the browser</em></p>

<p align="center">Work on your server from anywhere — phone, tablet, or desktop — with zero client-side installation. A mobile-first IDE in a browser tab optimised for managing coding agents: natively integrated tmux terminal tabs, file explorers and editors reachable by default through an account-protected Cloudflare Quick Tunnel.</p>

<p align="center">
  <img src="https://img.shields.io/github/package-json/v/davindicode/otgcode?color=blue" alt="Version">
  <a href="https://github.com/davindicode/otgcode/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/davindicode/otgcode/ci.yml?branch=main&label=CI" alt="CI"></a>
  <img src="https://img.shields.io/badge/status-alpha-orange" alt="Status: alpha">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-green" alt="License"></a>
  <img src="https://img.shields.io/badge/node-%3E%3D22.19-brightgreen" alt="Node >= 22.19">
  <img src="https://img.shields.io/badge/platform-Linux%20%7C%20macOS%20%7C%20WSL2-lightgrey" alt="Platform: Linux, macOS, WSL2">
  <img src="https://img.shields.io/badge/TypeScript-5.9-blue?logo=typescript&logoColor=white" alt="TypeScript">
  <img src="https://img.shields.io/badge/React_Router-v7-red?logo=reactrouter&logoColor=white" alt="React Router">
  <img src="https://img.shields.io/badge/PRs-welcome-brightgreen" alt="PRs Welcome">
</p>

<p align="center">
  <a href="public/videos/demo.gif" title="OTG Code on a desktop browser and on a phone"><img src="public/videos/demo.gif" alt="The same workspace on a desktop browser and on a phone: file explorer and markdown preview beside a terminal and tmux on the left, the phone running a coding CLI over the on-screen key rows on the right" width="900"></a>
</p>

## Features

### Mobile-native UX for terminal workflows

- **One tab strip, three kinds of tab.** Everything you open is a tab, VS Code
  style, and `+` offers exactly these three:

| | |
|---|---|
| **Terminal** | Your shell, in a pty on the host. It survives a minute without a connection |
| **tmux** | A tmux session. The tab is a client of it, so a dropped connection re-attaches |
| **Explorer** | A file browser. Files open in their own tab: Monaco for code, markdown with KaTeX equations, notebooks, PDFs, images, video, audio |

- **Task-specific action keyboards** under every terminal: `main` for the shell,
  `coding` for whichever CLI you pick beside it (claude, codex, agy, omp, pi,
  opencode), `git`, your own saved commands, and a directory picker. Each CLI's
  keys come from its own docs, including the one it uses to approve a tool call.
- **tmux session controls as buttons** — windows, panes, scrollback and find,
  no prefix chord. Only on a tmux tab.
- **A dedicated text input box** for a prompt, a commit message, a path. Sent as
  a paste, not as keystrokes, and nothing is submitted until you press Enter.
- **Split panes on a wide screen** — two side by side, each with its own tab
  strip, `+` and active tab; drag a tab across to move it. A narrow screen draws
  one at a time.

### Several accounts, each with a password

- **A username and password per person**, in two tiers: an **admin** adds,
  removes and promotes, a **normal account** signs in and cannot see that the
  others exist. The first one is created from the host's shell. Everyone
  changes their own password from the account menu.
- **Changing a password signs out that account only.** To change one you need
  that account's current password, unless you are an admin and it is a normal
  account — which is the case the role exists for.
- **Tabs, layout and theme are per account; the OS user is not.** Every account
  gets a shell as the user that started the server, so the tiers decide who
  manages accounts, not what anyone can do to the machine. tmux is shared too,
  so two people can drive one session together. One device signed in per
  account, with a deliberate takeover.

### Additional built-in features

- **Light and dark themes**, with seamless toggling.
- **Localhost previews** through a built-in `/proxy/:port`, over however you
  connected. HTTP and WebSockets, so a dev server's HMR works.
- **Three ways to connect** — the default Cloudflare Quick Tunnel, exposed to
  the internet, or two private modes that expose nothing. See
  [Connection entry modes](#connection-entry-modes).

Full feature list, architecture and troubleshooting: **[DOCS.md](DOCS.md)**.
Every release is described in [CHANGELOG.md](CHANGELOG.md).

## Requirements

- **Linux, macOS, or Windows via [WSL2](https://learn.microsoft.com/windows/wsl/install)** — the terminal rests on a Unix pty
- **Node.js** 22.19 or newer, and **pnpm** 10.6 or newer (`npm install -g pnpm`)
- **A C/C++ toolchain and Python 3 on Linux** — `node-pty` compiles there
  (`sudo apt install -y build-essential python3` on Debian/Ubuntu). macOS needs
  nothing extra

`./start.sh` checks all of this before it builds and names what to install. See
[Platforms](DOCS.md#platforms) for the other distros and the WSL2 walkthrough.

## Quick start

```bash
git clone https://github.com/davindicode/otgcode.git
cd otgcode

# Optional: port, shell, starting directory, bind address
cp .env.example .env

./start.sh
```

On a fresh host this asks you to create an admin account **in the terminal**,
then starts. Nothing is served until that account exists — not the terminal,
not the files, not the proxy. `pnpm user list | add | remove | password`
manages accounts later without a browser, and reads a password from stdin with
`--password-stdin` when a script needs one.

## Connection entry modes

Three ways in, and the tunnel is the convenient one rather than the only one.

```bash
./start.sh                     # Cloudflare Quick Tunnel + your LAN
./start.sh --private           # loopback only, no tunnel, nothing public
./start.sh --no-tunnel         # your LAN only, no tunnel

./start.sh --port 8080         # any of the above on another port
```

| Mode | Reachable from | Use it when |
| --- | --- | --- |
| **default** | localhost, your LAN, anyone with the tunnel URL | You want a URL on your phone in ten seconds |
| **`--private`** | the machine itself — you bridge in | A VPS, or anything you would not put a public hostname on |
| **`--no-tunnel`** | localhost and your LAN | Home network, no public exposure wanted |

### Default — a public Cloudflare Quick Tunnel

Binds every interface and prints a fresh `https://….trycloudflare.com`, with no
Cloudflare account, no DNS and no inbound port opened. **That URL is on the
public internet**: anyone holding it reaches your login screen, so keep it
private. The hostname is new on every start.

Not resolving on your phone? [Set its DNS to 1.1.1.1](DOCS.md#tunnel-url-not-resolving-set-your-dns-to-1111).

### `--private` — exposes nothing; you bridge in

Binds loopback and starts no tunnel. The banner prints the way in from another
device: a ready `ssh -L` line, and the address of any Tailscale, WireGuard or
ZeroTier interface it finds.

```
  From another device, forward the port over SSH:
    ssh -L 7777:127.0.0.1:7777 you@host
    then open http://localhost:7777
  Or bind a private network instead, reachable from your own devices:
    OTG_HOST=100.101.102.103 ./start.sh --private   (tailscale0)
```

Binding that private address drops the forward: your own devices reach it
directly, with no public inbound port. Either way you authenticate — SSH key or
private network — *before* anything is reachable, which makes the account
password a second layer rather than the only one. Walkthrough per route:
[Running without public exposure](DOCS.md#running-without-public-exposure).

### `--no-tunnel` — exposes your LAN only

Binds as usual but starts no tunnel, so it is reachable at localhost and the
machine's LAN address and nowhere else. Fine on a home network you trust, not
on a VPS.

### Any fixed address or hostname

`OTG_HOST` binds one interface instead of all of them: a Tailscale address, or
loopback behind your own nginx, Caddy or a **named** Cloudflare tunnel — for a
hostname that survives restarts. See
[Environment variables](DOCS.md#environment-variables).

`pnpm dev` runs the same app with HMR if you are working on OTG Code itself.

### Updating later, from inside the app

**Settings → Application → Check for updates**, admin only. It fast-forwards
the checkout to `main`, rebuilds and restarts on the same port, and **the tunnel
URL does not change** — which is what makes it usable on a machine the tunnel is
the only way into. A failed build costs nothing: the port is taken only after
the build has succeeded. Nothing is ever checked or applied on a schedule.
Beside it, **Stop OTG Code** shuts the server and its tunnel down. Details:
[Updating, and stopping, from inside the app](DOCS.md#updating-and-stopping-from-inside-the-app).


> [!WARNING]
> Anyone who signs in reaches a shell on your host, as the user that launched
> OTG Code, with read/write access to that user's files. An **account is not a
> sandbox** — the tiers decide who manages accounts, not what anyone can do to
> the machine. See [Accounts](DOCS.md#accounts).
>
> **Keep the tunnel URL private**, between designated users only: a password in
> front of a public URL is one layer, not two. `./start.sh --private` removes
> the public part entirely.
>
> Upgrading from 0.2.x? The old single-password config is not reused — see
> [Upgrading](DOCS.md#upgrading-from-02x).

## Docs

| | |
|---|---|
| [DOCS.md](DOCS.md) | Features in full, platforms, scripts, architecture, troubleshooting, known limitations |
| [CHANGELOG.md](CHANGELOG.md) | What changed in each release |
| [CONTRIBUTING.md](CONTRIBUTING.md) | Dev setup, conventions, PR workflow |

## License

[MIT](LICENSE)
