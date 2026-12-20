# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.3.0] - 2026-12-20

### Added

- **Updating and stopping the instance from Settings → Application**, an
  admin-only section at the bottom — everyone still sees the version and build
  in System Info, since reading which build you are on is not the same as
  replacing it.
  **Check for updates** fetches `origin/main` and describes the checkout rather
  than answering yes or no (`3 commits behind main`, `4 uncommitted changes
  here`, `on v0.3.0, which has 17 commits main does not`), because the machine
  this runs on usually is a working checkout and a greyed-out button explains
  none of those. **Update** is a separate press behind a confirmation: it
  fast-forwards to `main`, rebuilds and restarts on the same port, with the
  port taken only after the build has succeeded — so a build that fails costs
  nothing, the old server having never stopped serving. Nothing is checked or
  applied on a schedule; an instance that updated itself unattended is a
  machine that changes under you mid-sentence, running code from a remote as
  the user who launched it. **Stop OTG Code** performs the shutdown `Ctrl+C`
  does: the server and the `cloudflared` it started, leaving a named tunnel or
  a system `cloudflared` service alone.
- **A restart keeps the tunnel URL.** `cloudflared` is pointed at a port rather
  than a process, so the new build is served by the tunnel the old one
  registered: it now runs detached with its output on `~/.otgcode/cloudflared.log`
  (on a pipe it dies shortly after the process holding the read end — measured,
  and it is what made every restart mint a new hostname), the hostname and pid
  are recorded in `~/.otgcode/tunnel.json`, and the launcher reclaims the port
  with `kill -9` so the old server's shutdown never runs. The next start probes
  that record and keeps the tunnel only if it still answers on that port,
  clearing it away otherwise — never two tunnels for one app. On a machine whose
  only way in is the quick-tunnel URL, a restart that minted a new hostname
  meant being locked out by your own update.
- **Who is online**, as a dot beside each account in Settings — admins only,
  since who else exists is not something a normal account is told. Driven by
  the same presence table the device lock uses, so a holder whose socket has
  gone is dropped rather than reported as connected.
- **A name for this instance**, set by an admin in Settings and shown on the
  lock screen. Defaults to the hostname; clear it to show nothing. It replaces
  the `user on host` line that used to sit there, which handed anyone with the
  URL an `ssh` target — a label an admin chooses does not, and the OS username
  stays hidden until sign-in either way.
- **Three launch modes.** `./start.sh` is the Cloudflare Quick Tunnel as
  before; **`--private`** binds loopback with no tunnel and nothing public;
  **`--no-tunnel`** skips the tunnel but binds as usual. `--private` respects
  an `OTG_HOST` you set yourself, so binding a Tailscale or WireGuard address
  is a first-class option rather than a workaround.
- **With no tunnel, the banner says how to reach it** — a ready-to-paste
  `ssh -L` line with the real user and host, plus the address of any Tailscale,
  WireGuard or ZeroTier interface it finds. There was previously nothing on
  screen about getting in from another device, which is the reason to reach for
  a public tunnel when you did not need one.
- **An unusable config file is explained and offered a way out.** On a terminal
  the startup says what is wrong with it — it will not parse, it has no
  accounts in it, an account has no password — and which release wrote it, or
  that it is not a shape this project ever wrote. It says what starting over
  costs and asks before deleting anything. Off a terminal it prints the path and
  stops, because a service must not delete the file that decides who may log
  in just because nobody was watching.
- **Accounts, with two tiers.** The single global password is replaced by named
  accounts, each with its own password. An **admin** adds, removes, promotes
  and demotes accounts in Settings; a normal account has no accounts section
  and cannot see that the others exist. Every account changes its own password
  from the account menu. The last admin cannot be removed or demoted.
- **One rule for who may set a password: you need that account's current one,
  unless you are an admin and it is a normal account.** Your own therefore
  always asks, which is what stops a borrowed cookie locking you out of your
  own account; a normal account an admin can simply set, which is the case the
  role exists for; and a peer admin's is protected, because managing accounts
  is not the same thing as being able to take one over. Removing or demoting
  that admin is still open to an admin, so this closes the silent takeover
  rather than every one.
- **A password change signs out that account alone**, wherever it is signed in,
  and so does removing one. Each account's session tokens are signed with a key
  derived from the instance secret and that account's password hash, so a new
  hash moves one key and leaves every other session standing. It replaces
  rotating a single instance-wide secret, which was the cheap way to be sure a
  cookie stopped working and signed everybody out as the price — including the
  admin who had just changed somebody else's password.
- **The layout a pre-accounts install kept comes across to the first account.**
  One `workspace.json` becomes `workspaces/<account>.json`, and the old file
  goes: tabs, theme, both font sizes, the split and the saved commands land as
  they were, since the shape never changed. It is the only thing carried
  across and the only place that knows that file existed — a shape that *had*
  changed would be mapped there too, and still nowhere else. Not the password
  beside it: that was shared with everybody who used the instance, and making
  a shared secret one person's login is not a migration.
- **The first account is seeded from the host's command line**, not the
  browser: `./start.sh` on a fresh host asks for a username and password and
  then starts. `pnpm user list | add | remove | password` manages accounts
  without one, with `--password-stdin` for scripts — held to the same minimum
  as a typed one — and deliberately no `--password` flag, since an argument is
  in the shell history and visible in `ps`.
- **Each account gets its own workspace** — open tabs, layout and theme — under
  `~/.otgcode/workspaces/`, so the theme follows the person to any device they
  sign in on instead of being a property of one browser.
- **tmux stays shared**, deliberately: sessions belong to the machine, so two
  accounts can attach to one and drive it together. Name your own session if
  you would rather not.
- **`omp` and `pi` keyboards**, for Oh My Pi and the harness it forked from,
  every key checked against the defaults omp 19.4.7 and pi 1.8.0 ship.
  omp gets its approval key (`Ctrl+Q`), plan-mode toggle, Agent Hub, role-model
  cycling and retry; pi gets its model picker, queued follow-up, session rename
  and jump-forward. Six coding CLIs have keyboards now.
- **An `agy` keyboard**, for Google's Antigravity CLI, beside claude, codex and
  opencode: its execution-mode cycle, artifact review, subagent approval and
  jump, swarm board, half-page scrolling and jump-to-top/bottom, plus 17 slash
  commands. It carries `y` and `n` too — it is the only one of the six that
  confirms a tool with a plain letter rather than a list you arrow through, so
  without them the keyboard could watch it ask for permission and not answer.
  Every binding is from the official CLI reference and cross-checked against
  the installed binary.
- **`OTG_HOST`, to bind one interface instead of all of them.** Unset keeps
  today's behaviour. `OTG_HOST=127.0.0.1` listens on loopback only, so the port
  is not open on whatever network the machine joined and an `ssh -L` forward, a
  private network interface, or a named tunnel becomes the only way in. The
  startup banner says so and leaves out the "On this network:" addresses, which
  would refuse the connection. Thanks to @justin-layerv for the idea.
- **A content security policy on the app's own pages**, where there was none.
  Its real job is `connect-src` and `form-action`: injected script now has
  nowhere to send what it reads, which is the part that would turn a scripting
  bug into a breach. It is not an anti-XSS wall — `script-src` carries
  `unsafe-inline` and `unsafe-eval` because Monaco needs both. Not applied to
  `/proxy`, whose pages belong to whatever you are running on localhost.
  `X-Content-Type-Options` and `Referrer-Policy` come with it.
- **A build row in System Info**, from `git describe`. A version number cannot
  identify a build between releases: every commit after a tag and before the
  next bump reports the same number. This gives the distance from the last tag
  and a `-dirty` marker, and is left out when there is no git to ask.

### Changed

- **Settings is two sections instead of four**, or one for a normal account,
  which gets no accounts section. The instance name was a section with a
  description and two hints for one field; it is a row in Appearance with one
  line under it. "Your account" said who you were signed in as and what your
  shell runs as, which the account popup in the header already answers, so it
  is gone and Change password sits under Sign out there.
- **A copy inside a CLI reaches your clipboard, not the host's.** "Copied!" in
  an OAuth flow or a coding CLI is an OSC 52 escape sequence addressed to the
  terminal the program is talking to, which is the browser — xterm has no
  handler for it, so the sequence was dropped and the text went nowhere.
  Scrolling back and selecting the screen by hand was the only way across.
  Handled now, with a toast saying whether the browser let it through. Reads
  are refused: a program asking what is already on your clipboard gets no
  answer, since the host is on the far side of a tunnel.
- **A CLI that copies through `pbcopy` or `xclip` reaches it as well.** Those,
  `xsel` and `wl-copy` are on `PATH` inside the terminals this server spawns —
  and nowhere else — resolving to a script that writes the same escape
  sequence. They shadow the host's own tools deliberately: on a headless host
  there was nothing to shadow and the copy failed, while on macOS `pbcopy`
  succeeded into a clipboard nobody is sitting in front of, which is the worse
  of the two for being silent. A read exits non-zero and says why, rather than
  answering with nothing — or, as it turns out, hanging on stdin forever.
  Inside tmux they ask tmux to send it, which it does whatever its
  `set-clipboard` is; a CLI's *own* sequence in a tmux tab still needs
  `set -s set-clipboard on`, because tmux keeps it to itself otherwise.
- **A terminal no longer inherits `$TMUX` from the server.** If `./start.sh`
  was itself run inside tmux, every shell it spawned believed it was in that
  session: a tmux tab refused to start, since tmux will not nest without being
  told to, and the tmux lookups elsewhere already dropped the variable for the
  same reason.
- **Keys and commands follow the host.** A keyboard button writes bytes into a
  pty on the machine the server runs on, so the browser never gets a say — but
  what the program there binds does vary, and so does which commands exist.
  `/api/auth/status` now says which kind of host it is, and a key carries what
  it is elsewhere beside what it is here: pi binds its two queue keys to
  `ctrl+q` and `alt+q` under WSL rather than `alt+enter` and `alt+up`, and the
  commands keyboard drops `nvidia-smi` on macOS while `free -h` becomes
  `vm_stat` and `lscpu` a `sysctl`. Four entries, no per-platform tables.
- **A CLI's slash commands line up with the selectors beside them.** They sit
  in a scrolling box carrying 4px of shadow room underneath, and that padding
  is part of what a centred row centres — so the chips sat 2px above the mode
  and CLI selectors, and above the `+` and `edit` on their own line. Measured
  in a browser, which is the only thing that can answer it, and `pnpm
  verify:ui` measures it now.
- **The keyboard's mode list is three, not eight.** A keyboard per CLI put
  claude, codex, agy, omp, pi and opencode in the same list as `main` and
  `git`, so the list grew with every CLI added and the one thing they share —
  a coding CLI's keyboard — had no name on screen. The modes are what you are
  typing at now: `main`, `coding` and `git`, with the CLI picked in a **CLI**
  selector beside `coding`, the way `main` already picks its key set and `git`
  its form. A selector with a label in front of it also says what it selects
  to a screen reader, which a bare `nav` never did.
- **An admin cannot remove or demote their own account.** Either one is a tap
  from locking yourself out of the thing you are holding, with no undo from
  inside the app and no need for one: another admin can do it, and `pnpm user`
  on the host can when nobody else is left. To yourself, only your password.
  It also carries the "there is always an admin" invariant on its own — the
  only caller who could reach the last admin is that admin — so the last-admin
  refusals are now a backstop for the CLI rather than the thing holding it up.
- **Each account is a collapsible card.** The list was a name and four verbs
  per row, with the name the shortest thing on it. Collapsed, a card is the
  overview — who exists, who is signed in, which one is you. Opened, it is
  that account's operations, and opening one closes the last. Remove is a bin
  icon behind the same confirmation as before. Admins only: a normal account
  has no accounts section, and your own card is listed but does not open,
  since everything inside one is something you may not do to yourself.
- **"Signed in" and "Online" are one line.** `6 Dec, 09:02 (4m online)` in the
  account popup and on each open card, rather than two rows telling the same
  fact from either end.
- **The README is laid out around what you do with it.** The three kinds of tab
  sit with the mobile keyboards they are driven by rather than in a section of
  their own, accounts have their own section instead of one bullet, and "How to
  reach it" is now **Connection entry modes**, with a subsection per mode —
  including what the default Quick Tunnel actually puts on the public internet,
  which the table alone never said.
- **DOCS now walks through each way in without a tunnel** — SSH forward,
  Tailscale/WireGuard/ZeroTier, and your own proxy — with the commands to find
  the address rather than telling you to go and find it. The section it
  replaced predated `--private` and still said `pnpm start`, which skips the
  build, the port check and the node-pty repair.
- **Trimmed the interface copy back to what it has to say.** Settings explained
  why a password is required, what the roles do and do not mean, and who a
  terminal runs as; the account list explained who to add. The operational
  facts stayed — you are signed in as this account, your shell runs as this OS
  user, removing someone signs them out — and the reasoning moved here and to
  DOCS, where it belongs. Same pass over the save-conflict and unplayable-media
  notices.
- The **copy** group is now **find**. Nothing in it could copy, and nothing
  could be added: tmux binds selecting and copying with no key in common
  between `copy-mode` and `copy-mode-vi`, and emacs reads vi's select key as
  page-down. A drag copies under either, so that is the way to do it and the
  group is named for the half that is keys.
- Dropped **q nums** from the pane group. `display-panes` wants a digit within
  a second and the tmux tab has no digits, so it could not be answered before
  the numbers went away; the arrows and `o`/`;` already move between panes.
- Took the patch and minor dependency updates: React 19.3.1, Tailwind 4.3.5,
  dompurify 3.5.0, zustand 5.1.0, isbot 5.2.5. React Router 8, jest-dom 8 and
  http-proxy-middleware 4 are left alone — a major is its own migration.

### Fixed

- **A coding CLI's keyboard could not scroll that CLI.** Only agy had anything
  that moved its transcript, so reading back a few screens meant leaving the
  keyboard you were working in. Each CLI now carries the paging keys its own
  build binds, read out of its keybinding table rather than assumed. The two
  that keep no screen of their own — Claude Code and Codex print into the
  terminal's scrollback instead of taking the alternate screen — reach for
  what actually holds that history: tmux's scrollback on a tmux tab, the
  pane's own on a plain one.
- **`pnpm verify:ui` could fail on its first step.** It waited a fixed 1.2s
  after each navigation, which on a loaded machine left it typing into the
  "Loading OTG Code" splash. It now waits for the page to paint and for the
  app to have replaced that splash.
- **Deleting a folder looked like the explorer had hung.** Confirming it froze
  the whole tab behind one small banner at the top, which a recursive delete of
  anything large sat under for as long as it took. The rows being removed now
  spin in place, labelled, while everything else stays live — browsing,
  uploading, deleting something else — and the listing reloads afterwards only
  if you are still in the directory you started the delete in. A selection goes
  out in one go rather than in turn, so its rows clear as each one lands
  instead of draining from the top.
- **Signing in could land you straight back on the lock screen.** Any 401 from
  our own API is read as "your session ended", which is right for an expiry
  and wrong for a request that left before the session began — a queued
  workspace write, a poll still in flight. Its answer arrived after the new
  session had started and locked a browser that had just signed in
  successfully. Requests now only speak for the session they were issued
  under. Reproducible before this: sign out and back in on a browser that had
  the app open.
- **Nothing but the other device could get you off the "already open" gate.**
  Signing in as an account that is open elsewhere put up a screen whose only
  button asked the server again, so the way to use a different account was to
  clear the cookie by hand. It offers **Back to login** now — the lock is per
  account, so another one was always available to sign in to.
- **`./start.sh --port` with no number printed nothing and quit.** `shift 2`
  over a missing value fails under `set -e`, so the script exited before the
  "not a number" message written for exactly this case — and an empty
  `OTG_PORT` then falls through to the default, which after the first attempt
  at a fix would have started a server on 7777 for someone who had asked for
  another port. It is its own error now, like an unknown flag.
- **A server that could not start exited 0.** `main().catch(console.error)`
  logged the reason and left the exit code clean, so a missing build, a taken
  port or an unreadable config looked to systemd like a service that had done
  its job and stopped.
- **A dialog opened from Settings was trapped inside the Settings panel.**
  Change password centred and clipped itself in a 20rem panel instead of
  covering the screen: `.glass` carries a `backdrop-filter`, which makes the
  panel a containing block for a fixed-position child, so `fixed inset-0` meant
  the panel rather than the viewport. Both that and the new account dialogs go
  through one popup that portals into `document.body`, and Settings leaves its
  own dismissal alone while one is open — otherwise the mousedown that submits
  a portalled dialog counts as outside the panel, closes it, and unmounts the
  dialog before the click lands.
- **The startup banner advertised addresses that refuse the connection.** It
  listed every interface on the machine regardless of what was bound, so a
  loopback bind printed LAN addresses as the way in, and a bind to one specific
  address printed all the others too. Only an unbound server can honestly offer
  the whole list.
- **`Ctrl+L` was offered as a key every coding CLI shares, and is not one.** It
  clears the input in Claude, clears the view in Codex and agy, is bound to
  nothing in opencode, opens the model picker in pi — and starts live voice mode
  in omp, so a button presented as "clear" would have started recording. It and
  `Esc Esc`, which only Claude and Codex bind, moved into the vendor sets where
  each is worded for the CLI it belongs to.
- **Killing a tmux session from the picker did nothing.** The confirmation
  dialog sat inside the picker's own dismiss-on-mousedown overlay, and a React
  portal does not escape that — events bubble up the component tree, not the
  DOM — so pressing Kill dismissed the picker and took the dialog with it
  before the click landed. The request was never sent and nothing said so.
- **An empty tmux host and one that could not be read looked the same.**
  `tmux list-sessions` exits non-zero for both, and the route answered `[]`
  either way — so a socket it could not read, or a server left over from an
  older tmux, showed as "No sessions yet" beside sessions it was hiding. Only
  the messages that mean there is no server are read as empty now; anything
  else is reported as the failure it is.
- **A reattached terminal could be handed a severed escape sequence.** The
  buffer held for a detached session was trimmed at whatever index the bound
  put the cut, including the middle of a `\x1b[` — which makes the replay print
  its parameters as text, or swallow the rest. It is cut on a line boundary
  now, which no control sequence spans.
- **The tmux keys could not answer tmux's own `(y/n)`.** Killing a window or a
  pane goes through `confirm-before`, which takes `y` and reads Enter as no, so
  both kill keys raised a prompt the tab had no way through. `y` now sits
  beside Esc and Enter above the groups, and both kill keys say a confirmation
  follows.

- **Esc could not be pressed from the coding-CLI keyboards.** It is how a
  generation is stopped in all three, and only `Esc Esc` was on the row — which
  is rewind in Claude and edit-previous in Codex, so reaching for it to stop
  also opened something, and actually stopping meant switching keyboards. Esc
  and Tab now sit with Enter in a set shared by every program keyboard.
- **The git keyboard had no keys, only commands.** git pages by default, so a
  `log` or a `diff` opened a pager with no way out of it, and a `pull` that
  opened an editor or a `push` that asked for a name could not be answered
  either. It has the shared keys now, plus `q` to close the pager.

### Security

- **A login is mandatory, and a host with no account does not start.** Both
  halves of that were holes. "No password" was an option, and an instance that
  had not yet answered the question read as *no password required* — so a fresh
  machine handed a shell to anyone with the tunnel URL for as long as it took
  the owner to reach the setup screen, with nothing on screen to say so.
  There is now no reachable-but-unconfigured state at all: the first account is
  seeded from the host's own shell, so the browser never has a way to create
  one and the "first visitor becomes the admin" race does not exist. That
  mattered more once `OTG_HOST` made a fixed, guessable address the normal
  setup rather than a random quick-tunnel hostname.
- **A config file this server cannot read as accounts stops it instead of
  being ignored**, which a file holding only the old global password is one of.
  Ignoring it would have read as "nobody has set this up", so a machine with a
  working password would have stopped and asked for a new account with no
  explanation of why the old one no longer worked. See
  [Upgrading](DOCS.md#upgrading-from-02x).
- **Terminals are keyed by account, not by tab id alone.** Tab ids come from
  the client, so with two accounts signed in one could ask for the other's
  session id and be handed that live shell along with everything it had
  buffered while detached. Verified by a test that fails without the account
  prefix.
- **Session cookies name their account, under the signature.** Without that,
  becoming somebody else would have been a matter of editing one field of your
  own cookie. A shorter token, which named no account, is refused rather than
  accepted with the account unknown.
- **The lock screen no longer names the machine or the OS user.** It printed
  `user on host` above the password field, which handed anyone holding the URL
  the username to go and attack, and told them nothing they needed.
- **`pnpm audit` is clean again**, which it had not been for either release
  before this one: 31 advisories, 27 of them high. React Router 7.18.7 closes
  an unauthenticated denial of service and a prototype pollution in its
  vendored turbo-stream; http-proxy-middleware 3.0.11 closes a request
  smuggling and an unauthenticated gateway crash, which matters here because
  that is the localhost proxy. The rest are version-scoped overrides on
  transitive packages — `engine.io` 6.6.13 (socket upgrade DoS), `ws` 8.23.1
  (pong-flood memory exhaustion), `minimatch` 11.0.10 and `tar` 8 (ten symlink
  containment and parser advisories, reached only by node-gyp at build time,
  where it is verified by rebuilding node-pty). React Router stays on 7.x.
- **A config write now reaches every part of the server.** The accounts file is
  cached in module state, and that module exists twice in a running server:
  once as Node ESM for Express, once inside the Vite SSR build that serves the
  React Router routes. A cache held for the life of the process meant only the
  copy that performed a write knew about it — so after a password change the
  other copy went on signing against the hash it had read first. Two halves to
  that: a cookie that should have died kept working on the routes that copy
  serves, and freshly issued cookies were refused there, which showed up as
  `/api/workspace` answering 401 to a session every other route accepted. The
  cache is now keyed to the file's modification time, which also means
  `pnpm user password` on the host takes effect without a restart.
- **The single-device lock is per account.** Two accounts never queue for each
  other; each still admits one device at a time with the same deliberate
  takeover. Correct only because the workspace and the pty keys are scoped at
  the same time — a per-account lock over a shared workspace would have been
  worse than one global lock.

## [0.2.0] - 2026-11-20

A rebuilt interface: one tab strip in place of the fixed split panels and the
separate mobile tab bar, with the split now an optional two panes on a wide
screen; tmux as a tab kind, an access password on by default, light and dark
themes, and a workspace that is saved on the host rather than in the browser.

### Added

- **tmux tabs.** A tmux tab runs `tmux new -A` rather than a shell, so a
  dropped phone or a closed laptop re-attaches to the same session instead of
  landing in a fresh shell beside it. `+` → tmux session opens a picker to
  attach, create or kill, and closing the tab only detaches. Renaming the tab
  renames the session, so the strip and the picker cannot disagree.
- **In-session tmux controls** on tmux tabs — windows, panes, scroll, copy and
  session actions, with any window reachable by index rather than only the
  first few. Scrolling has its own group rather than sitting behind `copy`:
  in, page up and down with the same PgUp/PgDn the keyboard offers, a line at a
  time, and out. Every key in it is bound the same way under `mode-keys emacs`
  and `copy-mode-vi`, so none of them depends on which is set.
- **An access password, set up on first run.** A fresh install asks for one
  before the app opens; declining takes a deliberate second step that repeats
  what the tunnel exposes. Enforced server-side on every route, the localhost
  proxy including WebSocket upgrades, and the Socket.IO handshake, so the
  terminal cannot be reached by talking to the socket directly. Stored as a
  salted scrypt hash in `~/.otgcode/config.json` (mode 600); sessions are
  signed cookies, and changing or removing the password signs every device out.
  Failed logins back off exponentially rather than locking out, so a stranger
  with the URL cannot deny you your own machine.
- **Stay signed in until I close the browser**, on the login screen. Nothing is
  written to disk either way, so closing the browser ends the session;
  unticked, it also expires after 30 minutes. Password fields have a show/hide
  toggle, on the login screen and when setting one.
- **An account popup** under its own header icon: the user the shell runs as,
  how long the session has been open, and sign-out. Setting or changing a
  password is its own dialog.
- **One device at a time.** The open tabs and their terminals are a single
  workspace on the host, so the server admits one device and tells a second who
  holds it and since when. There is no take-over button — anyone who reached
  the tunnel URL could otherwise pull a live terminal away from whoever was
  using it — so the second device waits, with **Check now** to ask again. tmux
  sessions keep running throughout, and two devices on one terminal is what a
  tmux tab is for.
- **A confirmation before a close that cannot be undone, and only then.** A
  terminal says it takes its processes and scrollback with it, a file with
  unsaved edits says they are lost, and killing a session from the picker gets
  a red button. A tmux tab and a file with nothing unsaved just close.
- **Light theme**, with a Dark/Light switch in Settings. Every colour resolves
  to a semantic token defined once, including the terminal and editor palettes,
  and the theme is rendered server-side so there is no flash of the wrong one
  on load.
- **The workspace is saved on the host** — `~/.otgcode/workspace.json` keeps the
  theme, both font sizes, custom commands, and every open tab in order with its
  directory, file or tmux session. Preferences save as you change them and
  follow you across refreshes, reconnects and devices.
- **Installable as an app** — manifest, standalone display, maskable icons, iOS
  home-screen meta and safe-area padding.
- **A split view on a wide screen.** Appearance offers one pane or two side by
  side, with a divider to drag — a file in the left pane and a terminal in the
  right. Each pane keeps its own tab strip, its own `+` and its own active tab,
  and a tab moves between them by being dragged onto the other strip. Below
  900px, or on a screen taller than it is wide, one pane is drawn at a time and
  Settings grows a Left / Right switch for which one. Each pane still keeps its
  own tabs there, so turning a tablet landscape restores both columns with
  everything where it was.
- **One action keyboard**, with five modes: `main` plus a keyboard per
  CLI — claude, codex, opencode — and git. `main` carries the key set (nav,
  numbers, letters, function, symbols) and a sticky modifier (Shift, Ctrl,
  Ctrl+Shift, Alt, Alt+Shift) beside it. The keys row never grows, so opening
  the keyboard cannot change how much terminal you can see.
- **Bksp and the arrow keys sit beside Enter** in a coding CLI's keys, since its
  prompts are an arrow-key list and its typos are taken back with Bksp.
- **Each CLI's keys read from what that CLI actually binds.** opencode drives
  almost everything from a leader key, so its buttons send `ctrl+x` and the key
  together — the sidebar, sessions, agents, models, compaction, undo and redo
  are all reachable now. Claude Code gained its todo list, fast mode, queue and
  send-now, stop-all-agents and undo.
- **A launch button per CLI**, bare and without permission flags — start it,
  then confirm in the CLI itself.
- **Custom commands and custom slash commands**, added, edited and removed from
  the keyboard and saved on the host. Slash commands are kept per CLI, so the
  same label can mean different things in claude and codex.
- **Move mode in the explorer** — pick an entry, browse to where it belongs,
  drop it there. Refuses to overwrite, refuses a folder into itself, and copies
  instead of renaming across filesystems.
- **Multi-select in the explorer**, with select all/none, a count, and group
  download or delete.
- **Folder downloads and uploads** — a folder downloads as a recursive zip and a
  group download bundles the whole selection; folders upload by picker or by
  dragging them in, with the nested structure recreated on the host. The tree is
  walked before the archive is written, so an unreadable file is named in an
  `UNREADABLE.txt` inside it rather than truncating it; a symlinked file arrives
  as its bytes, and a symlinked directory is left out rather than followed.
- **Drag-and-drop upload**, with progress and per-file cancel, and chunked
  upload above 80 MB to clear Cloudflare's request limit.
- **Reload a file in place**, for every type, since a file can change under an
  open tab.
- **A file changing on disk is noticed, and never overwritten unasked** — the
  editor carries the version it read, and a save that would land on something
  newer is refused and says so.
- **Ctrl/Cmd+S saves** in the editor instead of opening the browser's save
  dialog, with undo/redo buttons for phones.
- **One screen for a file the app cannot display**, naming the file and its
  size, explaining why, and offering the download, with raw bytes one tap away.
  Unsupported formats are detected from content rather than an extension list,
  so HEIC, `.docx` and whatever arrives next are all covered.
- **A reset for terminal and tmux tabs** that both resets the modes and
  repaints, which is what recovers a terminal a program left capturing the
  mouse.
- **Viewer tabs are restored on reload** along with terminal and explorer tabs.
- **Toasts** for what used to fail silently — a failed navigation, a tmux
  listing, a directory picker.
- **Startup output worth reading**: a progress spinner per step with its
  duration, the LAN addresses beside the tunnel URL, a check that the tunnel
  actually serves the app, and a privacy warning naming the user whose shell
  the URL exposes. Animation is TTY-only, so a piped log prints each step once.
- **Connection latency** in System Info, coloured by quality.
- `start.sh --port N` for running on something other than 7777.
- The lock screen names the user and host — `deploy on bastion` — which is what
  tells several open tabs apart.
- Media previews explain a browser, codec or network failure instead of failing
  blank, and offer the download.
- GIF replay, an audio/video loop toggle, and a Cancel while a large file loads.
- **A short drop no longer costs you the shell.** A plain terminal's process
  keeps running for a minute after the connection goes, and a reconnect picks
  it up where it was with whatever it printed in the meantime — so a walk past
  a dead spot does not kill a build. A minute and no more: longer is what tmux
  is for, and closing the tab still ends it there and then. A tmux tab needs
  none of this and gets none, since tmux is already the thing that survives.
- **Equations are typeset in markdown preview** — `$...$` inline and `$$...$$`
  display through KaTeX, including the multi-line form. Prices and shell
  variables are left as written.
- **Work in progress survives a page torn down under you.** A phone evicts a
  backgrounded tab and reloads it silently, and the workspace used to come
  back with every editor showing what was on disk — which looks like nothing
  was lost, and is exactly when something was. An editor's unsaved buffer, a
  half-written commit message, an explorer's directory and how a file was
  being looked at are kept in the browser, bounded and expiring — the mode, an
  image's zoom and pan, a PDF's zoom and place, how far down a file or a
  preview had been read, how far a video had got. A preview keeps its own
  offset, since a file's source and the document it renders to are different
  heights, and a pane whose content arrives late is put back as it grows
  rather than once at mount. Closing a tab is a decision, so it throws its
  buffer away.
- **The session gate comes before the password.** Another device holding the
  session is answered by the status endpoint now, so a second device is told
  who has it rather than asked for a password that could only land on the same
  screen with the first device's tabs showing through it.
- **Drag a row onto a folder to move it there.** Hold a file or folder in the
  explorer until it lifts, then drag it onto any folder in the listing and let
  go. A mouse skips the hold and drags straight away. The destination-picking
  mode is still there for a folder that is not in front of you; this is for
  the one that is. Holding and letting go without moving opens the row's menu,
  as the long press always did. Near the top or bottom of a long listing the
  rows creep past, so a destination off the screen is still reachable.

### Changed

- **One tab strip.** The fixed split panels, per-panel tab rows and separate
  mobile tab bar are gone: every tab — terminal, tmux, explorer or an open file
  — lives in one VS Code-style strip, and `+` asks which kind to create. Opening
  a file spawns its own tab, so an explorer stays a file browser; the tab lands
  next to the explorer it came from, and closing it returns there. A split is
  now something you ask for rather than the shape of the app — see **A split
  view on a wide screen** above.
- **The nano, vim and tmux command wrappers are gone**, replaced by tmux as a
  tab kind.
- **A fresh start opens on an empty board** rather than a shell you did not ask
  for, and closing every tab stays that way across a reload.
- **Drag a tab to reorder it** — hold-and-drag on a phone, so a swipe still
  scrolls the strip. The order is saved.
- **Each tab keeps its own keyboard state** — open keyboard, typed text, chosen
  CLI, commit message — instead of carrying your half-typed command between
  sessions.
- **The action keyboards are three tabs**: keyboard, commands and navigate, plus
  a tmux tab's own session controls. The text input is one line and scrolls
  inside itself rather than moving the bar below it as you type, and the git
  keyboard's commit and config forms share one line. Send puts the text into
  the program's own prompt and stops there — nothing is submitted until you
  press Enter, so a long message can be built up over several sends and read
  back before it goes, and in a tmux tab that draft survives a reconnect.
- **100% zoom means the whole image or page is visible**, measured from the
  pane, rather than one image pixel per screen pixel — a phone photo is
  thousands of pixels wide, so 100% used to mean a corner of it. The tooltip
  gives the true ratio.
- **Text files open in Plain and markdown in Preview**, never straight into
  Edit.
- **A material system for controls** — a vertical gradient, a lit top edge, a
  tight drop shadow and a real pressed state, at developer-tool density.
  Overlays that float above content are frosted glass; list rows and the
  terminal stay flat, since a backdrop filter over a canvas costs a lot and
  buys nothing. Two radii, 6px for controls and 10px for panels.
- **Content recedes and chrome advances in both themes.** The terminal is the
  darkest surface in dark mode and shares the explorer's paper in light; the
  header sits a step apart from the tab strip; light-theme ANSI colours were
  re-checked against the new ground. Light mode inverts the dark layering
  deliberately rather than washing it out, which is what lets a near-white
  control read as raised.
- **Every text input shares one definition**, replacing seven near-duplicates
  that had drifted apart in surface, border and focus ring. Rejected input
  shows it on the field itself.
- **Every popup behaves the same way**: its trigger toggles it, stays
  highlighted while open, and opening one closes any other. Popup headers stay
  put while their content scrolls.
- **Font sizes are global settings**, one control each for terminal and editor,
  and the editor's is remembered rather than reset on every file open. The
  default terminal size is 8.
- **Localhost previews moved into a popup** under a globe icon, since every row
  was one line and Go opens a real browser tab.
- The header dropped its online/offline pill — losing the connection raises the
  full-screen gate anyway — and its version number, which moved into System
  Info.
- Tabs carry an icon for what they hold, and every tab has a close button.
- Theme switching cross-fades; input drawers slide.
- Switching to a labelled selector's menu highlights its label, rather than
  moving a caret at a slightly different vertical centre.
- The empty board says **"No tabs open"**, which fits a phone.
- The terminal's controls are pinned right, matching the explorer's.
- **Filesystem errors say what went wrong** — `"TODO.md" is a file, not a
  folder`, `No such folder "saves"`, `Permission denied` — rather than relaying
  an errno and a syscall name.
- File downloads and inline media stream from disk with range support, so
  large video seeks without buffering the file in server memory, and images,
  PDFs, video and audio are no longer read as text first.
- PDFs render pages as they scroll into view rather than mounting every page.
- The explorer toolbar scrolls when its controls outgrow a narrow pane.
- **Platform support is a statement rather than a half-implementation**: Linux,
  macOS, and Windows through WSL2. `start.sh` stops immediately under Git Bash,
  MSYS or Cygwin with a pointer to WSL2, instead of failing later on the native
  module. The docs gained a support matrix, per-distro prerequisites, a WSL2
  walkthrough and a troubleshooting section.
- `start.sh` prints a failing step's real log and exit code instead of hiding
  it behind tidy output.
- **A tab crossing panes looks like a tab being moved.** The drag drew its own
  brighter blue ring, on the tab in the strip it left and on the ghost showing
  where it would land, so taking a tab to the other pane read as a different
  kind of operation from reordering one in place. Both are the selected tab's
  own pill, shaded — the difference between the two cases is that crossing
  panes keeps the original in place as well, which is the duplicate, not a
  colour.
- **The tab strip and the pane divider each do one thing.** Dragging the
  selected tab reorders it and dragging any other slides the strip, with no
  stray selection where a drag ends and nothing for Safari's own scrolling to
  fight. The divider is a grid track of its own, so neither pane puts anything
  under it — an editor's scrollbar used to take the press — and it stays lit
  for the whole drag.
- **The lock screen's session note is a tooltip** beside the tick rather than a
  line of footer, and only the tick and its words toggle it. The
  already-open screen is down to one line too — what to do about it, with no
  paragraph underneath explaining the app to someone already using it.

### Fixed

- **The tmux picker said tmux was not installed while it was still looking for
  sessions.** An absent version is how the server reports no tmux on the host,
  and an absent version was also what not having asked yet looked like — so the
  warning was on screen for as long as the listing took, with the loading line
  below it unreachable. The popup now spins while it asks, and a request that
  fails says so rather than blaming tmux.
- **The explorer accepted a delete or a move silently and left its buttons
  live.** Deleting a deep folder or moving something large takes a while, and
  the confirmation dialog stayed up with its button pressable for the whole of
  it — a second tap ran the whole thing again. Every write to the tree now
  closes its dialog first and then runs with the explorer frozen under a
  `Deleting big...` / `Moving big...` / `Renaming...` spinner, the way an
  upload already reported itself, so nothing is clickable and nothing is
  unexplained until the new listing is in. The same window after an upload
  finishes is covered too: navigating in it used to reset you to the upload
  directory.

- **The caret jumped to the end of the file while editing.** Saving sends the
  buffer and the pane hands back what it wrote, which the editor took up as
  though the file had changed underneath it. Over a tunnel a write takes long
  enough to keep typing through, and when the older bytes came back Monaco
  replaced its whole document with them — the caret landing at the end of the
  file, and the characters typed in the meantime gone. A save's own echo is
  recognised now and left alone, and the unsaved mark comes from the save
  itself: clean if the buffer still matches what was written, dirty if it has
  moved on.
- **Text sent from the input box reached the terminal as keystrokes.** Send
  wrote the message down the same channel as a keypress, so to the program on
  the other end it was someone typing four hundred characters in a
  millisecond — and every one of them a key it might have a binding for.
  opencode binds a bare `!` to its shell mode and the check that gates it does
  not re-run inside a burst, so a question with a `!` in it flipped the prompt
  partway through and the whole thing went to bash, which answered `syntax
  error near unexpected token '('`. Text is now sent as a paste, wrapped in
  the bracketed paste markers when the program has asked for them, which is
  what tells a TUI it is holding text and not keys. Everything that composes a
  command line goes the same way — the git drawer's commit message, the
  directory drawer's `cd`, your own saved commands — because a path or a
  commit message is as free to hold a `!` as a sentence is, and quoting it for
  the shell never said anything about the program in between. A command carries
  its own Enter as a keystroke of its own, so the newline that used to ride
  along inside the text is gone with it; the input box sends no Enter at all.
  Quick keys and the slash-command chips still go as keys: reaching the
  program's own bindings is what they are for.
- **A large GIF opened at the wrong size and then jumped.** The viewer waited
  for `onLoad` to learn the image's dimensions, which for an animated GIF is
  the last frame — seconds after the first one is already on screen, during
  which it rendered at 1:1 and filled the pane with a corner of itself. It is
  capped to the pane until then, so the first paint is already fitted.
- **`./start.sh` on Linux crashed with `Failed to load native module:
  pty.node`.** node-pty ships binaries for macOS and Windows only and compiles
  elsewhere, but pnpm 10 skips a dependency's build scripts unless it is
  allowlisted — while still exiting 0, so the failure surfaced later as a stack
  trace. node-pty is allowlisted, `node-gyp` is a devDependency because pnpm
  supplies none, and a Native modules step loads the module to check:
  a compile that runs is not the same as one that worked, and an outdated
  node-gyp produces a `pty.node` that segfaults on every load. The same check
  catches a binary built for another Node version or machine, so an nvm switch
  or a shared `node_modules` repairs itself.
- A missing toolchain stops with the install command for your distro, and a
  note for machines without `sudo`, rather than a page of compiler output.
- **A file with a non-ASCII name could not be downloaded at all.** Both header
  APIs reject a character above 255, so `ファイル.txt` failed its own download —
  500 from the zip route, 400 from the single-file one — while an accented Latin
  name slipped through only because it fits in one byte. Downloads now send the
  RFC 6266 pair: a flattened ASCII `filename` and a percent-encoded UTF-8
  `filename*`. The same flattening closes the zip route's name, which comes
  from the query, against a newline that would otherwise add a header.
- **An uploaded file with a non-ASCII name arrived mangled** — `テスト.txt`
  was written as `ãã¹ã.txt`, every UTF-8 byte having become its own
  character, because the multipart parser defaults a filename to latin1 while
  browsers send UTF-8.
- **Switching away from a terminal tab and back could kill a running TUI**, with
  its mouse reporting left on. A hidden pane has no measurable size, so the
  terminal was being resized to a fraction of its real one; it is only measured
  while on screen.
- **A terminal left capturing the mouse recovers.** Escape sequences printing as
  text on every pointer move mean a program enabled mouse reporting and exited
  without turning it off. The modes were only reset when the connection
  dropped, and here nothing dropped.
- **A tab stopped responding after a reconnect.** Recreating terminals keyed off
  a status field that could disagree with the server, leaving a tab that looked
  fine, ignored every keystroke and never redrew. Each session now carries the
  connection its terminal was created in.
- **The directory picker reported the wrong directory** on both tab kinds,
  answering with the home directory for a shell sitting somewhere else. It
  rested entirely on /proc, which macOS does not have, so there it could never
  read a directory at all and handed back the default every time — most
  visibly on reopening the drawer, which reset the picker to the login
  directory while the terminal had not moved. A tab's tmux client is found by
  the device its own pty is attached to rather than by hunting the process tree
  for something named `tmux`, and a plain shell's directory comes from /proc or
  from `lsof` depending on the platform. A directory it cannot establish is
  reported as one it cannot establish: the picker says so and offers no
  buttons, because every button in it sends a `cd` and a wrong one moves the
  terminal somewhere nobody chose.
- Stopping the server with Ctrl+C shuts the Cloudflare tunnel down; running the
  server directly used to leave it alive.
- **`start.sh` no longer kills cloudflared tunnels it did not start** — its exit
  trap reached other projects' and other users' tunnels on a shared machine.
- Terminal reconnects clear stale tmux mouse and focus modes before a
  replacement shell starts, and multi-byte controls are sent as one operation
  so trailing keys cannot cross a reconnect. Stale callbacks can no longer
  write to, resize or kill a newly reconnected terminal.
- **Markdown and notebook previews are sanitised.** `marked` passes raw HTML
  through by design, and a notebook's outputs are HTML, so a `<script>` or an
  `onerror` in a file ran in the app's own origin — the origin holding the
  session that drives the terminals. A README from a repo you cloned is enough,
  and "preview this file" should not be a sentence that can reach a shell.
  Everything bound for the DOM goes through DOMPurify.
- **An inline file no longer runs in the app's own origin either.** `inline=1`
  renders a file off the host under this origin and markdown preview links
  straight at it, so a local `.html` was the same hole one step out. Those
  responses carry `Content-Security-Policy: sandbox` and `nosniff`, which
  leaves the images, video and audio a preview actually loads untouched.
- **The editor's find bar could not be closed with the mouse.** Monaco's own
  tooltip opens above its button, which on a short widget means over it, and
  swallows the press — so Escape was the only way out of Ctrl+F, on every
  control in the bar.
- **A browser could pin the app to one build** by answering the document from
  its own cache after an update.
- Socket.IO no longer announces itself to every origin; the client is served by
  the same server, so a cross-origin socket was never a real one.
- The header regained its top padding, lost to a safe-area inset that replaced
  it on any device without a notch.
- File sizes format consistently — three copies of the helper had drifted, so
  the same file read `1.5 kB` in a viewer and `1.5 KB` in the explorer.
- The server console no longer floods with stack traces for bot probes on the
  public tunnel; real errors still log.
- Breadcrumb navigation is disabled while the path is being edited, so the tree
  cannot desync from the field, and a Go button submits it on a phone.
- A file with no extension no longer reports its whole path as its type.
- **Every opencode key did the wrong thing.** They were the old TUI's plain
  Ctrl chords, and on current builds `Ctrl+X` is the leader rather than cancel,
  `Ctrl+A` jumps to the start of the line rather than switching session, and
  the rest reached nothing. `Ctrl+L` is also described correctly now: it clears
  the input in Claude Code, not the screen.
- **A file's contents could be served from the browser's cache after it changed
  on disk.** Nothing under `/api` carried a `Cache-Control` header, an ETag or
  a `Last-Modified`, and every request for one file is the same URL — so a
  browser was free to answer a re-read from the copy it already had. A reloaded
  file showed its old contents, and the changed-on-disk watcher could keep
  reporting the version it first saw, which is why the notification sometimes
  never arrived. Nothing under `/api` is cacheable now; it all answers from the
  filesystem or the live host.
- **The navigate drawer showed the directory a terminal tab started in.** Its
  listing was fetched once, when the drawer was tapped open, and the drawer
  stays open across a tab switch — so returning to a tab re-showed the login
  directory however far the shell had moved. The directory is re-detected
  whenever the drawer is on screen, from the live pty or, on a tmux tab, from
  the window that tab's own client is looking at.

### Security

- **Every dependency advisory this release could take is taken, and `pnpm audit`
  exits clean.** The `react-router` family moves to 7.18.4 (DoS, XSS, CSRF,
  turbo-stream RCE, RSC-mode CSRF bypass), `http-proxy-middleware` to 3.0.7
  (multipart field injection / router bypass), and version-scoped overrides pin
  patched transitive dependencies.
- **`engine.io` and `socket.io-parser` were the urgent ones**, because both sit
  on the pre-auth path of a tunnel anyone with the URL can reach: the Socket.IO
  gate runs after the handshake and after a frame has been parsed. Three
  advisories land there — polling-transport connection exhaustion, a
  protocol-revision mismatch on upgrade, and zero-attachment memory exhaustion.
- **`minimatch` crosses a major rather than sitting on an advisory.** 10.x has
  no patched release, so the override takes archiver's `readdir-glob` to
  ^11.0.1, which still exports the `Minimatch` class it asks for. No advisory
  is suppressed: the audit ignore list is gone, since every one of them now has
  a fix in the tree.

## [0.1.1] - 2026-06-13

### Added
- **Download** action in the file explorer dropdown — download any file without
  opening it first (works on mobile and desktop).
- **Copy path** action in the file explorer dropdown — copy the absolute path of
  a file or folder to paste into the CLI, with a clipboard fallback for contexts
  where the Clipboard API is unavailable.
- Editor **Plain** view mode backed by a native textarea, so mobile native
  selection and Select-All work for copying code/logs (Monaco's custom-rendered
  editor does not support this on touch). Available on desktop too.
- Image viewer: desktop **click-and-drag to pan** a zoomed image (hand tool),
  matching the touch swipe/pinch controls on mobile.

### Changed
- Arrow keys are now pinned to the end of the persistent terminal key bar
  (Enter · Bksp → Esc · Tab · PgUp · PgDn · y · n → ↑ · ↓ · ← · →).
- Moved y/n keys into the persistent nav bar and removed duplicate code-tab keys.

### Fixed
- Cloudflare quick tunnel robustness: cloudflared output is now logged, the
  promise resolves immediately on early exit instead of a 30s silent wait, and
  startup retries up to 3 times before falling back to local-only.
- Quick tunnel is isolated from any system-wide `cloudflared` config so a global
  ingress catch-all can no longer hijack quick-tunnel traffic.
- File explorer dropdown menu now stays attached to its entry on scroll, clamps
  to the pane boundary instead of overflowing on mobile, and flips upward for
  bottom entries so it is never clipped.
- Markdown preview now renders local images/video referenced by relative or
  absolute on-disk paths (e.g. a README's `public/logo.png`) by routing them
  through the file API, instead of showing a broken-media icon.
- Per-terminal `cd` picker state and correct tmux pane resolution.

## [0.1.0] - 2026-04-19

- Initial public release.

[Unreleased]: https://github.com/davindicode/otgcode/compare/v0.3.0...HEAD
[0.3.0]: https://github.com/davindicode/otgcode/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/davindicode/otgcode/compare/v0.1.1...v0.2.0
[0.1.1]: https://github.com/davindicode/otgcode/compare/v0.1.0...v0.1.1
[0.1.0]: https://github.com/davindicode/otgcode/releases/tag/v0.1.0
