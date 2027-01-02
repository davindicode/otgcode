# OTG Code — reference

The detail behind [the README](README.md): what each part does, how the server
is put together, and what to do when something does not start. Every release is
described in [CHANGELOG.md](CHANGELOG.md); working on OTG Code itself is
[CONTRIBUTING.md](CONTRIBUTING.md).

- [The tab system](#the-tab-system)
- [Panes and the split view](#panes-and-the-split-view)
- [Light and dark](#light-and-dark)
- [Action keyboards and the text input](#action-keyboards-and-the-text-input)
- [File explorer](#file-explorer)
- [Viewers and editors](#viewers-and-editors)
- [Accounts](#accounts)
- [Security](#security)
- [Updating, and stopping, from inside the app](#updating-and-stopping-from-inside-the-app)
- [Upgrading from 0.2.x](#upgrading-from-02x)
- [Environment variables](#environment-variables)
- [Localhost preview](#localhost-preview)
- [Settings and preferences](#settings-and-preferences)
- [Platforms](#platforms)
- [Scripts](#scripts)
- [Architecture](#architecture)
- [Troubleshooting](#troubleshooting)
- [Known limitations](#known-limitations)

## The tab system

Everything you open is a tab, in one strip, VS Code style.

**The same workspace on every device.** The tabs, their terminals, the split and
every preference live on the host, not the browser, so any two devices are one
session. Only what you are mid-way through — the keyboard you had open, a
half-typed command, which pane a narrow screen is showing — stays on the device
doing it.

### Three kinds of tab

`+` offers exactly these three:

| | What it is |
|---|---|
| **Terminal** | Your login shell, in a pty on the host. Its processes and scrollback belong to the tab, so closing it asks first |
| **tmux** | A tmux session. The tab runs `tmux new -A` — a client of the session, not a shell containing it — so a reconnect re-attaches. Closing the tab detaches and leaves the session running, so it closes without asking |
| **Explorer** | A file browser, with a breadcrumb and an editable path field |

### Files open as their own tabs

Pick a file in an explorer and it opens in a **viewer or editor tab** of its
own; closing it returns you to the explorer. An explorer spawns these, which is
why `+` offers three kinds and not four. The viewer follows the file type — see
[Viewers and editors](#viewers-and-editors).

### The strip

- **Drag the selected tab to reorder it**; dragging any other tab slides the
  whole strip, for when there are more tabs than fit. On a touch screen the
  selected tab needs a hold first, so a swipe still scrolls
- Tabs carry an icon for what they hold, a close button, and a name you can edit
  in place. **Renaming a tmux tab renames the session**: the tab title, tmux's
  own name and the name a reconnect attaches by are one value
- A background tab's terminal stays live, and **every tab keeps its own keyboard
  state** — typed text, open keyboard, chosen CLI
- Each tab's controls sit in the bottom bar and change with the tab. Localhost
  previews, system info, settings and your account are popups under the header
  icons
- A fresh start opens on an empty board; `+` makes the first tab. Installed to a
  home screen it runs standalone

### Terminal and tmux tabs

- **A short drop does not cost you the shell.** A plain terminal's process keeps
  running for a minute after the connection goes, and a reconnect picks it up
  where it was, with whatever it printed in the meantime. A minute and no more —
  anything longer is what tmux is for — and closing the tab ends it immediately.
  A tmux tab gets none of this: its client is dropped and re-attached cleanly,
  since tmux is what survives
- Picking **tmux** from `+` opens a picker: attach to a running session, start a
  new one, or kill one
- **Closing a tab asks first** only where it costs something: a terminal takes
  its processes and scrollback with it, and a file with unsaved edits says so. A
  tmux tab closes without asking, since the session keeps running on the host
- **System info** under the header — the OTG Code version and, between
  releases, which build; latency to the host; hostname, OS, kernel, CPU,
  memory, uptime, shell; and the versions of Node, tmux, git and Python. (It
  previously claimed to show a GPU and which coding CLIs were installed, and
  never did either.)

### One device per account at a time

Each account's tabs and terminals are one workspace on the host, so a second
device signed in to the same account is told who holds it and waits rather than
taking it over by accident. Two *different* accounts never wait for each other
— separate workspaces, separate terminals.

The gate appears after signing in, not before. It used to come before the
password, which was possible only because there was one global session; with
accounts, answering "is it busy?" before sign-in would mean taking a username
from an unauthenticated caller and telling them which names exist and which are
online. The socket handshake refuses the second device and offers the takeover
there, which is where the lock was always enforced.

Signing out, closing the tab or letting the session expire frees it. The gate
also offers **Back to login**, which signs this device out and brings the form
back — the lock is per account, so the device holding one is no reason not to
sign in as another. For two devices on one terminal, use tmux — those sessions
keep running regardless, and are shared across accounts on purpose.

## Panes and the split view

One pane, or **two side by side on a wide screen** — from Settings →
Appearance. A file on the left and a terminal on the right, with a divider to
drag; double-click it to even the panes up.

- Each pane has **its own tab strip, its own `+` and its own active tab**, and a
  tab moves across by being dragged onto the other strip
- On a narrow screen — under 900px, or taller than it is wide — one pane is
  drawn at a time and Settings grows a **Left / Right** switch for which one.
  Each pane still keeps its own tabs there, so the split you set on one device
  is the same workspace on another
- Which pane a device shows is per device, since on a narrow screen it is the
  only one visible. The pane **count** is shared: dropping to one pane merges
  the right pane's tabs into the left, and where a tab lives is workspace state

## Light and dark

A **Dark / Light switch in Settings → Appearance**. One semantic colour token
set drives the whole UI, the terminal's ANSI palette and the code editor's
theme, so everything switches at once. Resolved server-side, so there is no
flash on load.

## Action keyboards and the text input

A phone has no modifier keys, no arrows, no second mouse button and no Esc —
most of what a coding CLI is driven by. So a terminal or tmux tab carries its
own controls underneath: **task-specific action keyboards** in rows sized for a
thumb, and a **text input box**. Both are there on a desktop too.

Pick a keyboard from the row of tabs under the terminal. Which ones are offered
follows the tab.

### keyboard — the text input, and the keys a terminal needs

A **dedicated input box** for a prompt, a commit message, a path, with Send
beside it. One line that scrolls inside itself, so the bar keeps its height, and
per tab, so a half-written prompt stays with its session. What you send goes in
**as a paste, not as keystrokes** (see below).

**Send puts the text in; it does not submit it.** Nothing is appended, so a long
message can go over in several sends — read it back in the program's own prompt,
add to it, and press **Enter** on the row below when it reads right. In a tmux
tab that draft sits in the session, so it survives a reconnect. A newline in
what you send is one you typed.

Under it, one row of keys. A row longer than the screen can be dragged sideways,
or scrolled with a wheel on a desktop. A mode picks what those keys are — three
of them, each with its own selectors beside it for what it is showing:

- **main** — a key set (nav, numbers, letters, function, symbols) with a sticky
  modifier beside it (Shift, Ctrl, Ctrl+Shift, Alt or Alt+Shift)
- **coding** — one keyboard per coding CLI, chosen in the **CLI** selector
  beside the mode: that CLI's own shortcuts, a launch button, and **slash
  commands you can add yourself**, kept per CLI. `claude`, `codex`, `agy`,
  `omp`, `pi` and `opencode`, where `agy` is the Antigravity CLI, `omp` is Oh
  My Pi and `pi` the harness it forked from. Each carries the key its own docs
  name for approving a tool call — `y` for agy, `Ctrl+Q` for omp — rather than
  assuming every CLI asks with a list you arrow through. **Each also scrolls
  its own history**, so reading back does not mean changing keyboard: `agy`,
  `omp`, `pi` and `opencode` take the alternate screen and get the page keys
  they bind themselves, while `claude` and `codex` print into the terminal's
  scrollback and get that instead — tmux's on a tmux tab, the pane's own on a
  plain one
- **git** — status, log, diff, add, fetch, pull, push, stash, branch, commit
  with a message, and `user.name` / `user.email` setup. Plus `q`, because git
  pages `log` and `diff` by default

A few buttons follow the **host**, not the browser: they write bytes into a
pty on the machine the server runs on, so what varies is what the program
there binds and which commands exist on it. pi spells two of its own keys
differently under WSL and gets those; `free` and `nvidia-smi` are Linux's, so
macOS gets `vm_stat` and no GPU button.

Both of those carry the same shared keys first — **Enter, Esc, Tab, Bksp and
the arrows** — so a prompt can be answered, a completion asked for, a pager
left, and a generation stopped without changing keyboard. Esc is there because
that is how a generation is stopped. `Esc Esc` is not shared — it rewinds in
Claude and edits the previous message in Codex — so it sits in those two
keyboards instead, as does `Ctrl+L`, which means something different in every
one of them.

### commands — shell commands worth a button

Common ones (ls, top, df, free, nvidia-smi…), plus **your own** — add, edit and
remove, saved on the host.

### navigate — go somewhere else

A directory picker. The current directory is detected on the server, so it
tracks the shell as it moves, inside tmux too. If it cannot be determined the
picker says so and offers no buttons, since every button sends a `cd`.

### tmux — the session's own controls

Only on a tmux tab, so tmux keys can never be typed into a plain shell: windows
(new, next, prev, last, rename, kill, list, and any index by number), panes
(split, select, cycle, zoom, kill, layout), **scroll** and **find**.

**scroll** is reading back through a pane's output: in, page up and down, a line
at a time, and out again. **find** is the rest of copy mode — searching the
scrollback and pasting the buffer back. Scrolling works whichever way
`mode-keys` is set; starting a search is the one thing tmux binds differently,
so both keys are there and each says which mode it belongs to. Selecting and
copying are not buttons: tmux binds those with nothing in common between its
two key tables, while a drag copies under both, so that is the way to do it.

Esc, Enter, **y** and **n** sit above the groups, since any group can raise a
tmux list or prompt and the way out of one does not depend on which group is
open. `y` is there because tmux asks `(y/n)` before killing a window or a pane
and takes only that key — it reads Enter as no. `n` answers that prompt, and
the `(y/n)` a coding CLI inside the tab puts up: a tmux tab shows these keys
rather than a CLI keyboard, so this row is the only way to answer one.

### Copying out of a CLI lands on your clipboard

A program's "copied!" is an escape sequence (OSC 52) addressed to the terminal
it is talking to — which is this browser, not the machine it runs on. That is
handled, so a token an OAuth flow or a coding CLI copies is on the clipboard of
the device you are holding, and a toast says whether it got there. Nothing is
written to the host's clipboard, which nothing on your phone could reach
anyway.

Reads are refused. A program asking the terminal what is *already* on your
clipboard gets no answer: the host sits on the far side of a tunnel.

**Inside a tmux tab, a CLI's own sequence needs one tmux setting.** tmux is the
terminal the program is writing to, and it keeps the sequence to itself unless
you tell it otherwise — measured, against its default of `external`:

```tmux
# ~/.tmux.conf
set -s set-clipboard on
```

A CLI that copies by shelling out to `pbcopy`, `xclip`, `xsel` or `wl-copy`
needs none of that and works in a tmux tab as it is. Those four names are on `PATH` inside OTG Code's terminals —
and only there, never in your ssh sessions or anything the host runs on its
own — resolving to a script that writes the escape sequence instead. It
shadows the real tool on purpose: on a headless host there is nothing to
shadow and the copy used to fail, while on macOS `pbcopy` succeeded into a
clipboard nobody is sitting in front of, which is worse for being silent.
Inside tmux it asks tmux to do the sending, which tmux does whatever
`set-clipboard` says. Reading is refused the same way it is for the sequence —
`pbpaste`, `xclip -o` and friends say so and exit non-zero rather than
answering with nothing.

### Text goes in as a paste, not as keystrokes

Anything sent as a line — a prompt, a commit message, a `cd`, one of your own
commands — is wrapped in bracketed paste markers when the program has asked for
them. That tells a TUI it is holding text, not keys it may have bindings for.

A **command** carries its own Enter, since running it is the point: the git
keyboard's commit, the directory picker's `cd`, a command chip. The **input
box** does not — see above. Quick keys and the slash-command chips go as keys.

## File explorer

- Explorer tabs (renamable), breadcrumb and editable path navigation
- Create, rename, delete files and folders; multi-select for bulk download or
  delete; file info dialog; hidden files toggle
- **Move by dragging** — hold a row until it lifts, drag it onto a folder in the
  same listing and let go; dragging near the top or bottom scrolls the list. For
  a destination elsewhere, **Move** from the row's menu turns the explorer into
  the destination picker. Either way a move refuses to overwrite, to put a
  folder inside itself, or to land where it already is, and copies rather than
  renames across filesystems
- **A slow delete or move says so.** The dialog closes the moment you confirm.
  A delete spins on every row it is removing at once and takes nothing else
  away, so a recursive delete of something large can run while you carry on
  elsewhere in the tree; a move freezes the explorer under a `Moving…` spinner until the new
  listing is in — one confirmation, one operation
- Row menu on right-click, or by holding a row and letting go; file paths stay
  selectable and scrollable
- Drag-and-drop file upload with progress tracking and per-file cancel
- Chunked upload for large files (>80 MB) to bypass Cloudflare's 100 MB request
  limit
- **Reload a file in place** from its own bar, for every type. The editor
  carries the version it read, so a save onto a file changed since is refused
- Failures name the cause — `"TODO.md" is a file, not a folder`, `No such folder
  "saves"`, `Permission denied`

## Viewers and editors

- **Code editor** — Monaco with syntax highlighting and word wrap. Text opens in
  Plain and markdown in Preview; Edit is a deliberate switch. **Ctrl/Cmd+S
  saves** instead of opening the browser's save dialog, and undo/redo have
  buttons for touch
- **Markdown preview** — GitHub-flavored, with **equations typeset** by KaTeX:
  `$...$` inline, `$$...$$` display, including multi-line. Prices and shell
  variables are left alone
- **Jupyter notebook** — cells with type badges, rendered markdown, code, and
  outputs
- **HTML preview** — live rendered in a sandboxed iframe
- **PDF viewer** — pages render as they scroll into view, sized to the pane,
  with zoom and pinch-to-zoom
- **Image viewer** — zoom, pinch-to-zoom and drag-to-pan. 100% is the scale at
  which the whole image fits the pane
- **Video player** — mp4, webm, ogg, mov, mkv, avi
- **Audio player** — mp3, wav, ogg, flac, aac, m4a
- Anything else — a HEIC, a `.docx`, a format the browser cannot decode — gets
  one screen with the file's name, size and why, and offers the download or the
  raw bytes
- **Where you were is remembered, per file** — the mode, an image's zoom and
  pan, a PDF's zoom and page, how far you had read, and how far a video had
  got. The source and the preview keep their own offsets, since the same file
  is two documents of different heights. A pane whose content arrives late —
  images, equations, a PDF's pages — is put back as it grows rather than once
  at mount. Kept in the browser, so it is per device, and it outlives closing
  the tab: reopening a file lands where you left it

## Accounts

- **An account is required.** There is no way to turn the login off, and a host
  with no account does not start — so there is no moment when the app is
  reachable and has no way in
- **The first account is created from the host's own shell**, never from the
  browser. `./start.sh` or `pnpm start` on a fresh host asks for a username and
  a password and then carries on. There is no setup page, because a page
  reachable before anyone has signed in is a page that gives the admin account
  to whoever opens the URL first
- That first account is an **admin** and can add the others from Settings
- **Two tiers.** An **admin** adds, removes, promotes and demotes accounts in
  Settings. A normal account has no accounts section at all and cannot see that
  the others exist
- **Your own password is in the account menu**, for every account, and needs
  your current one — so a borrowed cookie cannot lock you out of your own
  account
- **To change an account's password you need that account's current password,
  unless you are an admin and it is a normal account.** One rule, three cases:
  your own always asks, a normal account an admin can simply set (the case the
  role exists for — somebody who cannot get in), and a peer admin's is
  protected, because managing accounts is not the same thing as being able to
  take one over. Removing or demoting that admin is still open to you, so this
  stops a silent takeover rather than a determined one
- **A password change signs out that account only**, wherever it is signed in.
  So does removing one. Nobody else's session is touched
- **To yourself, only your password.** An admin cannot remove or demote their
  own account: both are a tap from locking yourself out of what you are
  holding, neither can be undone from inside the app, and neither is needed —
  another admin can do it, and so can `pnpm user` on the host. It also means
  this instance always has an admin, since the only account that could reach
  the last one is that account. The last admin is refused removal and demotion
  as well, which the CLI still needs
- **Admins see who is online** — a green or grey dot beside each account in
  Settings, refreshed while the panel is open. A holder whose socket has gone is
  dropped first, so a missed disconnect cannot leave someone showing as online
- **A name for the instance**, set by an admin in Settings and shown on the lock
  screen, for telling two of them apart on a phone with several tabs open. It
  defaults to the machine's hostname and can be cleared to show nothing.
  Deliberately not the OS username that used to be printed there: that handed
  anyone holding the URL an `ssh` target, and the hostname alone does not
- Each account has **its own workspace** — open tabs, layout, theme — and its
  own terminals. One device per account at a time, with a deliberate
  takeover; two accounts never queue for each other
- **tmux is shared on purpose.** Sessions belong to the machine, so two
  accounts can attach to the same one and drive it together, which is what tmux
  is for. Name your own session if you would rather not

> [!IMPORTANT]
> **An account is not a sandbox.** Every account's terminals run as the one OS
> user that started the server, so everyone has that user's whole filesystem,
> its SSH keys, and whatever CLIs it is signed into — your `~/.claude`,
> `~/.gemini`, `~/.codex` tokens included. The roles decide **who manages
> accounts**, not what anyone can do to the machine.
>
> Add an account for someone you would hand the unlocked keyboard to. For
> anything less than that, give them their own OS user and their own OTG Code.

### From the command line

Useful before the first sign-in, and when nobody can get in:

```bash
pnpm user list
pnpm user add <username> [--admin]
pnpm user remove <username>
pnpm user password <username>          # set someone's password
pnpm user add ci --password-stdin < secret.txt
```

Passwords are typed at a hidden prompt, or read from stdin with
`--password-stdin`. There is deliberately no `--password` flag: an argument
lands in your shell history and is visible in `ps` to every other user on the
machine.

## Security

- Enforced on the server for every request, the localhost proxy (HTTP +
  WebSocket) and the Socket.IO handshake — not just the UI
- Salted **scrypt** hashes in `~/.otgcode/config.json` (mode 600); sessions are
  signed HttpOnly cookies naming the account, signed with a key derived from
  that account's password hash — so changing a password or removing the account
  signs out every device holding it, and only those. The cookie carries
  `Secure` when the request arrived over HTTPS, which through the tunnel is
  every request; over plain HTTP on the LAN it cannot, or the browser would
  never send it back
- **A signed-out session loses its terminal too.** A socket's credential is the
  cookie it connected with, so it is checked again every minute and the socket
  dropped when it stops verifying — otherwise a password change left the shell
  on an already-open socket running while HTTP was being refused
- Failed logins back off exponentially rather than locking out, so a stranger
  with the URL cannot deny you your own machine. One shared backoff, not one
  per name, so stalling cannot be used to discover which names exist — and one
  password check at a time across the server, so attempts sent in parallel wait
  their turn instead of bypassing the backoff and burning the CPU the terminals
  need
- A wrong username and a wrong password give the same answer, in the same time
- **The lock screen names neither the machine nor the OS user.** It used to,
  which handed anyone holding the URL the username to go and attack
- **A config file the server cannot read as accounts stops it** rather than
  falling back to letting anyone in — whether it will not parse, has no
  accounts in it, or holds one without a password. See
  [Upgrading](#upgrading-from-02x)
- **Previewing a file cannot run it.** Rendered markdown and a notebook's HTML
  outputs go through DOMPurify, and a file served inline carries
  `Content-Security-Policy: sandbox`
- **The app's own pages carry a CSP**, whose job is `connect-src` and
  `form-action`: script that got past the sanitiser has nowhere to send what it
  reads. Not applied to `/proxy`, whose pages are your own app's
- **Account popup** in the header — who you are signed in as, the OS user your
  shell actually runs as, the host, when the session started and how long ago,
  sign out, and Change password
- **Stay signed in until I close the browser** on the login screen. Nothing is
  written to disk either way; unticked, the session also ends after 30 minutes
  of nobody touching the tab. Using it slides that deadline forward — a key, a
  tap, a scroll or coming back to the tab, reported at most once every five
  minutes — so it is an inactivity timeout rather than a clock that runs out
  mid-session. The browser locks the app when the deadline passes, without
  waiting for a request to be refused

> [!WARNING]
> **Keep the tunnel URL private**, between designated users only — what is
> behind it is a shell. See [Accounts](#accounts).
>
> Locked out? An admin can set you a new password. If nobody can get in, delete
> `~/.otgcode/config.json` on the host and restart to start over — which means
> every account, not just yours.

## Updating, and stopping, from inside the app

Both live in **Settings → Application**, at the bottom, in a section only an
admin sees — everyone still sees the version and build in System Info, since
reading which build you are on is not the same as replacing it.

Nothing is checked on a schedule. **Check for updates** fetches `origin/main`
and says where this checkout stands; **Update** is a separate press, behind a
confirmation. An instance that updated itself unattended would be a machine
that changes under you mid-sentence, and the update runs code from a remote as
the user who launched the server.

### What the check reports

It describes the checkout rather than answering yes or no, because the machine
this runs on usually *is* a working checkout:

| What it says | What it means |
| --- | --- |
| `Up to date — main is at abc1234.` | Nothing to fetch |
| `3 commits behind main (abc1234).` | **Update** appears next to it |
| `4 uncommitted changes here — commit, stash or discard first.` | The fast-forward would destroy them |
| `This checkout is on v0.3.0, which has 17 commits main does not…` | A branch of your own; switch to `main` yourself |
| `This is the dev server — it already picks up the files you edit.` | `pnpm dev`, nothing to update |

The line under it is always the full picture — `ccc3333 — on v0.3.0, 17 ahead of
main, 4 uncommitted` — so "up to date" never reads as "everything here is on
main" when it is not.

### What the update does

`git fetch` → `git checkout main` → `git merge --ff-only`, then `start.sh`
installs, builds, takes the port and launches, in that order. Two consequences
worth knowing:

- **A failed build costs nothing.** The port is taken only after the build has
  succeeded, so until then the old server is still serving and the browser
  never notices.
- **The tunnel URL does not change.** `cloudflared` is pointed at a port rather
  than a process, so the new build is served by the tunnel the old one
  registered — see [Keeping the tunnel across a
  restart](#keeping-the-tunnel-across-a-restart).

The work runs in its own detached process, because the server that started it
is the one being killed. Progress is written to `~/.otgcode/update.json`, which
is what the overlay in the browser reads, and the launcher's own output goes to
`~/.otgcode/update.log`. The overlay waits for the old server to be gone *and*
the port to answer again before reloading — the old one answers for the whole
build, so an answer alone proves nothing.

Terminals end with the server they belong to; **tmux tabs survive** and
reattach, which is what they are for. Accounts, layouts and the tunnel record
live in `~/.otgcode/`, outside the checkout, so none of them are touched.

### Stopping it

**Stop OTG Code**, at the bottom of the same section, is the shutdown `Ctrl+C`
performs: the server and the `cloudflared` it started, and nothing else — a
named tunnel or a system `cloudflared` service on the same machine is left
running. Nobody can reach the instance again until someone starts it from a
terminal on the host.

### Keeping the tunnel across a restart

A quick tunnel outlives the server it was started by, so a restart keeps its
hostname. Three things make that work, and all three are already done for you:

- `cloudflared` runs detached with its output on a file
  (`~/.otgcode/cloudflared.log`). On a pipe it dies shortly after the process
  holding the read end — measured, and it is what made every restart mint a new
  URL.
- The hostname and the tunnel's pid are recorded in `~/.otgcode/tunnel.json`.
- `start.sh` reclaims the port with `kill -9`, which skips the old server's
  shutdown — the part that would otherwise take the tunnel down with it — and
  it signals only the process *listening* on the port. `cloudflared` holds a
  connection to it for every request it forwards, so anything matching on
  connections rather than the listener kills the tunnel as well, and an in-app
  Update is clicked through that very tunnel.

On the next start the recorded tunnel is probed through its public hostname
and kept if it answers. If it does not, cloudflared is asked over its own
loopback metrics which hostname it serves and whether it still holds a
connection to Cloudflare — because a resolver that has not caught up or an
egress filter on this machine is not the tunnel being dead, and giving a
working hostname up is a lockout on a machine reached only through it. Only a
tunnel that fails both is replaced, and the old process is cleared away, so
there is never a second tunnel for one app.

Coming from a build older than 0.3.0, the first update changes the URL: nothing
there records the tunnel for the new server to find.

### Not under a service manager

Both buttons assume this process owns its own lifecycle, so neither works under
`systemd`, `supervisord` or a Docker restart policy. Measured, not assumed, with
a `Restart=always` unit:

- **Update** races the supervisor for the port. The launcher kills the old
  server, the supervisor restarts its own copy, and both try to bind. The
  replacement won, the unit retried five times and ended `failed` — so the app
  is up and unsupervised while the service manager reports it down, and nothing
  will restart it when it next dies.
- **Stop OTG Code** is undone about a second later: the server came straight
  back with a new pid. The tunnel does not, since the shutdown that ran took it
  down, so what comes back is reachable on the port and on a different URL.

Supervising it is a reasonable thing to want; it is just the other way of owning
the lifecycle, and they do not combine. Pick one:

- **The supervisor owns it** — update with `git pull && pnpm install && pnpm
  build` and `systemctl restart`, and leave the Settings buttons alone. The
  quick tunnel does not survive this, so use a named tunnel or your own reverse
  proxy, both of which point at the port and are unaffected by a restart.
- **`start.sh` owns it** — run it from a terminal or a tmux session that
  outlives your shell, and the buttons work as described above.

## Upgrading from 0.2.x

0.3.0 replaces the single global password with accounts. A config file holding
that password has no accounts in it, which makes it one of the files the server
will not start on — there is no migration and no special case for it.

On a terminal the startup says what is wrong with the file, which release
wrote it — or that it is not a shape this project ever wrote — and offers to
delete it; answer yes and it asks for a username and password there and then. Without
a terminal to ask it prints the path and stops, so a service never deletes the
file that decides who may log in. Clear it yourself with:

```bash
rm ~/.otgcode/config.json
./start.sh                  # asks for a username and password, then starts
```

Refusing beats ignoring: an ignored file reads as "nobody has set this up", and
the server would ask for a new account on a machine that already had a working
password, with no word on why the old one stopped being accepted.

Your **layout does come across**: the one `workspace.json` a pre-accounts
install kept is handed to the first account created after it, under
`~/.otgcode/workspaces/<account>.json`, and the old file is taken away. Tabs,
theme, both font sizes, the split and your saved commands land as they were —
the shape never changed, so nothing is translated.

The password is not carried over, deliberately. It was shared with everybody
who used the instance, and turning a shared secret into one person's login is
not a migration.

## Environment variables

Set these in `.env` beside the repo, or in the environment before starting.
`.env.example` lists them.

| Variable | Default | What it does |
| --- | --- | --- |
| `OTG_PORT` | `7777` | Port to listen on |
| `OTG_HOST` | all interfaces | Interfaces to bind — see below |
| `DEFAULT_SHELL` | the login shell | Shell a new terminal spawns |
| `DEFAULT_CWD` | `$HOME` | Directory a new terminal starts in |
| `OTG_CONFIG_DIR` | `~/.otgcode` | Where accounts, the session secret and saved workspaces live |
| `CLOUDFLARED_BIN` | found on `PATH` | cloudflared binary to use |

### Running without public exposure

By default the app listens on every interface, which is what the quick tunnel
needs. `--private` binds loopback instead, starts no tunnel, and prints how to
get in from elsewhere:

```bash
./start.sh --private
```

```
  OTG Code running on http://localhost:7777
  Bound to 127.0.0.1 — reachable from this machine only
  Accounts: 2 — pnpm user list

  From another device, forward the port over SSH:
    ssh -L 7777:127.0.0.1:7777 you@host
    then open http://localhost:7777
  Or bind a private network instead, reachable from your own devices:
    OTG_HOST=100.101.102.103 ./start.sh --private   (tailscale0)
```

Nothing listens on a routable address, so there is no inbound port to find and
no public hostname to leak. `--no-tunnel` is the looser version: no tunnel, but
bound as usual, so your LAN can still reach it.

#### Over SSH

Nothing to configure — if you can already SSH to the machine, you can already
reach OTG Code:

```bash
ssh -L 7777:127.0.0.1:7777 you@host     # leave this open
```

Then open `http://localhost:7777` on the machine you ran that from. Your SSH
key authenticates you before anything is reachable, which makes the account
password a second layer rather than the only one.

#### Over Tailscale, WireGuard or ZeroTier

Bind the address that interface holds, and only peers on that network reach it
— no forward to keep open, and the address is stable across restarts:

```bash
tailscale ip -4                          # e.g. 100.101.102.103
OTG_HOST=100.101.102.103 ./start.sh --private
```

For WireGuard or ZeroTier, `ip -4 addr show wg0` (or `ztXXXXXXXX`) gives the
same thing. The startup banner lists any it finds, so you can copy the line it
prints rather than looking the address up.

Then open `http://100.101.102.103:7777` from any device on that network.

#### Behind your own proxy, or a named tunnel

Bind loopback and point a reverse proxy — nginx, Caddy, a named Cloudflare
tunnel — at `127.0.0.1:7777`, for a hostname that survives restarts instead of
a fresh quick-tunnel URL each run. Terminate TLS there.

> [!NOTE]
> None of this is a substitute for an account password. Whoever reaches the
> port gets a login screen, and on a shared machine that includes every other
> OS user on it — loopback is not private from them.

## Localhost preview

- Port list in a popup under the globe icon in the header
- Preview any localhost port in a new tab, via the built-in `/proxy/:port`
  reverse proxy
- Reachability checks with green/amber indicators, copy-URL and remove per port
- Previews route through the app's own tunnel — no second tunnel to set up

## Settings and preferences

- **Appearance** — the [Dark / Light switch](#light-and-dark), one pane or
  [two](#panes-and-the-split-view), which pane a narrow screen is showing, the
  terminal and editor font sizes, and — for an admin — the instance name shown
  on the lock screen
- **Accounts** — admins only: one collapsible card each, with a dot for who is
  signed in now. Opening a card closes the last and holds that account's
  operations — change a password, promote, demote, remove — with Add account
  under the list. Your own card is listed but does not open, since to yourself
  you may only set a password. A normal account has no accounts section.
  See [Accounts](#accounts)
- **Who you are signed in as, Sign out and your own password** are in the
  account popup in the header, not here: they act on your session rather than
  changing how the app behaves
- **Saved on the host, not in the browser, and per account** —
  `~/.otgcode/workspaces/<account>.json` holds the theme, both font sizes, your
  custom commands and slash commands, the split, and every open tab in order
  with its directory, file or tmux session. Written as you change them, so your
  setup follows you to any device you sign in on
- Errors arrive as toasts
- **Installable** — web app manifest, standalone display, maskable icons and iOS
  safe-area handling

## Platforms

| Platform | Status |
|----------|--------|
| Linux x64 | Supported — needs a C/C++ toolchain |
| Linux arm64 (Raspberry Pi, Graviton) | Supported, same toolchain path, less travelled |
| macOS (Intel / Apple Silicon) | Supported — nothing to compile, no toolchain needed |
| Windows | Through [WSL2](https://learn.microsoft.com/windows/wsl/install) only |

Native Windows is not supported: the terminal rests on a Linux/macOS pty.
`start.sh` stops with a pointer to WSL2 if you run it under Git Bash, MSYS or
Cygwin.

macOS needs no setup beyond Node and pnpm — `node-pty` ships a binary for it,
and `start.sh` clears the Gatekeeper quarantine flag on it for you.

On Linux, and anywhere else `node-pty` has no prebuilt binary, it compiles
`pty.node` from source and needs a **C/C++ toolchain and Python 3** — without
them the terminal cannot start. `node-gyp` is a devDependency of OTG Code itself, so
you do not need one installed:

| | |
|---|---|
| Debian / Ubuntu | `sudo apt install -y build-essential python3` |
| Fedora / RHEL | `sudo dnf group install -y "Development Tools"` |
| Alpine | `sudo apk add build-base python3 linux-headers` |
| Arch | `sudo pacman -S --needed base-devel python` |
| macOS | `xcode-select --install`, only if a prebuilt binary is ever missing |

`cloudflared` is downloaded to `.bin/` for Linux and macOS (x64/arm64) if it
isn't already on your PATH. `./start.sh` checks all of this before it builds and
names the command to install whatever is missing.

### Windows: running under WSL2

1. Install WSL2 and a distro — `wsl --install -d Ubuntu` in an admin
   PowerShell, then reboot.
2. Open the Ubuntu shell. Everything below happens **inside** WSL: the Windows
   copies of Node and pnpm will not work, because `pty.node` is a Linux binary.
3. Install Node, a toolchain and pnpm inside WSL:
   ```bash
   curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
   sudo apt install -y nodejs build-essential python3
   npm install -g pnpm
   ```
4. Clone into the **WSL filesystem** (`~/otgcode`), not `/mnt/c`. A checkout on
   the Windows drive is slow and breaks file watching.
5. Run `./start.sh`. The tunnel URL works from any device; from the Windows
   host's own browser `http://localhost:7777` reaches it too, since WSL2
   forwards localhost.

### Tunnel URL not resolving? Set your DNS to 1.1.1.1

The Quick Tunnel URL (e.g. `xxxx.trycloudflare.com`) resolves instantly on
Cloudflare DNS but may take time on ISP/router DNS servers, or fail entirely if
a stale NXDOMAIN gets cached. Set your DNS to **1.1.1.1** (Cloudflare) for
instant resolution.

**macOS:**
```bash
networksetup -setdnsservers Wi-Fi 1.1.1.1 1.0.0.1
sudo dscacheutil -flushcache && sudo killall -HUP mDNSResponder
# To revert: networksetup -setdnsservers Wi-Fi empty
```

**Linux (systemd-resolved):**
```bash
resolvectl dns $(ip route show default | awk '{print $5}') 1.1.1.1 1.0.0.1
# Or permanently via /etc/systemd/resolved.conf:
# [Resolve]
# DNS=1.1.1.1 1.0.0.1
# sudo systemctl restart systemd-resolved
```

**Windows (PowerShell as Admin):**
```powershell
Get-NetAdapter | Select Name, Status
Set-DnsClientServerAddress -InterfaceAlias "Wi-Fi" -ServerAddresses 1.1.1.1,1.0.0.1
ipconfig /flushdns
# To revert: Set-DnsClientServerAddress -InterfaceAlias "Wi-Fi" -ResetServerAddresses
```

## Scripts

| Command | Description |
|---------|-------------|
| `pnpm dev` | Dev server with HMR (Socket.IO + proxy on same port) |
| `pnpm build` | Production build |
| `pnpm start` | Production server |
| `pnpm start:tunnel` | Production server + Cloudflare tunnel |
| `./start.sh` | Install + build + start + tunnel (all-in-one); `--port N` to move off 7777 |
| `./start.sh --private` | Same, but loopback only and no tunnel — nothing public |
| `./start.sh --no-tunnel` | Same, but no tunnel; binds as usual, LAN included |
| `pnpm user list \| add \| remove \| password` | Accounts, without a browser |
| `pnpm typecheck` | React Router typegen + `tsc` |
| `pnpm test` | Vitest |
| `pnpm lint` | Biome lint + format check |
| `pnpm format` | Biome write |

## Architecture

React Router v7, Express, Socket.IO, node-pty, xterm.js, Monaco Editor, Zustand,
Tailwind CSS v4, TypeScript. A single Express server on one port handles
everything:

```
Express (port 7777)
├── Auth gate — accounts, ahead of every route below. Nothing starts without one
├── Security headers — CSP on the app's own pages, never on /proxy
├── Workspace API — layout, open tabs and preferences, per account in ~/.otgcode/workspaces/
├── React Router v7 — UI (SSR shell + client-side app)
├── Socket.IO — terminal I/O via node-pty, keyed by account, one device each
├── REST API — file operations (list, read, write, rename, move, delete, mkdir, upload, download)
├── Reverse Proxy — /proxy/:port/* forwards HTTP + WebSocket to localhost services
└── Cloudflare Tunnel — optional; --private serves without one
```

The file layout of the source itself is in
[CONTRIBUTING.md](CONTRIBUTING.md#project-layout).

### Reverse proxy

The `/proxy/:port` reverse proxy is how localhost previews work — no extra
tunnels or processes needed. It handles:

- **Path rewriting** — strips the `/proxy/:port` prefix before forwarding to
  `127.0.0.1:<port>`
- **WebSocket upgrades** — WS connections on `/proxy/:port/...` are forwarded
  (supports Vite HMR, webpack-dev-server, etc.)
- **Header stripping** — removes `X-Frame-Options` and CSP headers so content
  can embed in the preview iframe
- **Asset path rewriting** — rewrites absolute paths in HTML, CSS, and JS (src,
  href, url(), ES imports) to include the `/proxy/:port` prefix so assets load
  correctly through the proxy
- **Port blocking** — blocks privileged ports (1–1023, except 80/443) and the
  OTG server port itself

**Dev server notes:** most dev servers (Vite, webpack, Next.js) work out of the
box since both HTTP and WebSocket traffic are proxied. However, dev servers that
hardcode their WebSocket URL to `ws://localhost:<port>` in client-side code
(bypassing the proxy path) will fail over the tunnel — the HMR connection won't
reach the VPS. Vite works because its HMR client connects relative to the page
origin. If a dev server's HMR breaks, configure it to use a relative or custom
WebSocket path.

## Troubleshooting

### `Failed to load native module: pty.node`

`node-pty` never compiled. It ships prebuilt binaries for macOS and Windows
only, so everywhere else it builds `pty.node` during install — and **pnpm 10 and
newer skip a dependency's build scripts unless the package is allowlisted**,
while pnpm 10 still exits 0 and pnpm 12 fails the install. OTG Code allowlists it:

```yaml
# pnpm-workspace.yaml
onlyBuiltDependencies: [node-pty]   # pnpm 10
allowBuilds: { node-pty: true }     # pnpm 12
```

`node-gyp` is declared for the same reason: pnpm, unlike npm, does not supply
one, and node-pty's install script calls bare `node-gyp`. Without it the install
fails with `sh: node-gyp: command not found`, or silently uses whatever the
machine happens to have. It is a devDependency, which is what `start.sh`
rebuilds with, and also — through `packageExtensions` — a dependency of node-pty
itself. The second is the one the install needs: pnpm runs dependency build
scripts before it links the project's own `node_modules/.bin`, so on a fresh
clone the devDependency alone is not yet on that script's PATH.

```yaml
# pnpm-workspace.yaml
packageExtensions:
  node-pty@1:
    dependencies: { node-gyp: '^13.2.0' }
```

A fresh `pnpm install` therefore compiles it. If the compile failed, or you are
on an older checkout, `./start.sh` catches it at the **Native modules** step and
rebuilds. By hand, from the repo root:

```bash
cd node_modules/.pnpm/node-pty@*/node_modules/node-pty
"$OLDPWD/node_modules/.bin/node-gyp" rebuild
```

Install `build-essential` (or your platform's equivalent from
[Platforms](#platforms)) and `python3` first. Note that pnpm caches a build per
machine, so a compile that failed once is not retried by a later `pnpm install`
— use the command above, or `./start.sh`.

### The terminal crashes the server, or `pty.node` segfaults instead of erroring

A `pty.node` built by an outdated `node-gyp` can bind to the wrong Node ABI and
crash on every load rather than failing cleanly. Debian and Ubuntu ship
`node-gyp` 9.x as `/usr/bin/node-gyp`, which does exactly this against Node 24 —
measured at 0/10 successful loads, against 10/10 for the same source under a
current node-gyp.

The pinned `node-gyp` is what prevents it, so this only bites a checkout that
predates it. Rebuild with the local one:

```bash
cd node_modules/.pnpm/node-pty@*/node_modules/node-pty
"$OLDPWD/node_modules/.bin/node-gyp" rebuild
```

`start.sh` uses that same binary rather than `pnpm rebuild`, which would re-run
node-pty's install script and pick up whichever `node-gyp` is on PATH again.

### After switching Node versions, or on a `node_modules` shared between machines

`pty.node` is compiled for one Node ABI and one architecture. An `nvm` switch
across major versions, or a checkout shared over NFS between hosts, leaves a
binary that no longer loads. `start.sh` notices on every run — loading the
module *is* the check — and rebuilds it. By hand it is the same `node-gyp
rebuild`.

### No root on the machine

OTG Code itself needs no `sudo`; only installing a compiler does. On a shared or
HPC machine, bring your own toolchain instead:

```bash
conda install -c conda-forge gxx make    # or, on many clusters: module load gcc
```

Then re-run `./start.sh`.

## Known limitations

- **tmux controls belong to tmux tabs.** Running `tmux attach` by hand in a
  plain **terminal** tab works, but that tab keeps a terminal's controls. Use
  `+` → tmux for the session controls.
- **The in-app Update and Stop do not work under a service manager.** They
  assume this process owns its lifecycle; `systemd` and friends own it instead.
  See [Not under a service manager](#not-under-a-service-manager).
- **pnpm 12 can print `✗ 9 packages want Node.js ^22.22.2 || ^24.15.0 ||
  >=26.0.0`.** That is those packages' own claim, not ours: four are jsdom and
  what it pulls in, for the tests only, and five are node-gyp and its helpers,
  run once to build the terminal. Nothing the server loads is among them.
  OTG Code needs Node 22.19 or newer — the oldest node-gyp actually runs on,
  measured from a cold cache, and what CI builds on — and copying their range
  would refuse Node 22.19–22.22.1 and 24.0–24.14 for a warning. On Node 22.22.2,
  24.15 or newer the line does not appear.
- **The code editor loads from a CDN.** Monaco is fetched from jsDelivr at
  runtime rather than bundled, so the editor needs internet access even though
  everything else works offline.
- **Work in progress does not follow you between devices.** Tabs and layout are
  on the host, but an unsaved buffer, a half-written commit message and a
  viewer's zoom live in the browser that typed them. A file edited and not saved
  on one device opens from disk on another, with no sign a draft exists
  elsewhere — save before switching. In tunnel mode that browser-side state
  also ends with the tunnel, since a Quick Tunnel's hostname is new on every
  start; a bound address or your own hostname keeps the same origin, so it
  survives a restart.
