# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.3.2] - 2027-01-02

### Added

- **`n` beside `y` on the tmux keyboard.** A tmux tab shows the tmux keys
  instead of a CLI keyboard, so when a coding CLI inside that tab asks `(y/n)`
  the row had no way to answer no — and nor did tmux's own prompt, where Enter
  reads as no but nothing said so.

### Security

- **Signing an account out did not reach a socket it already had open.** The
  handshake's cookie was read once, when the socket connected, and never again
  — so an expired session, a password change, and even deleting the account
  left every open terminal working until that socket happened to drop, while
  HTTP was refused immediately. A connected socket is now re-checked every
  minute and dropped when its session no longer verifies; the client reconnects
  by itself, and the handshake decides whether that means carrying on or the
  lock screen.
- **The login backoff delayed each attempt but bounded no rate.** It was a
  sleep inside each request, so a hundred attempts at once each waited in
  parallel — and `scryptSync` blocks the event loop, so the same flood also
  starved the terminals of whoever was signed in. Password checks are now run
  one at a time across the server.
- **The session cookie carries `Secure` when the request arrived over HTTPS**,
  which through the quick tunnel is every request. Not unconditional: the
  default mode also binds the LAN over plain HTTP, where a `Secure` cookie
  would never be sent back. `X-Forwarded-Proto` is believed only from
  loopback, where `cloudflared` connects from.
- **Passwords must now be eight characters, up from six.** Existing ones are
  not invalidated, since nothing re-checks a password that already verifies —
  but six was the weakest number in front of a shell on a public URL.
- **`pnpm audit` is clean again** — 20 advisories had accumulated since 0.3.0,
  1 critical and 7 high. `ws`, under socket.io and so under every terminal, was
  the one in the request path; the rest are build and test dependencies. All
  closed by moving the version-scoped overrides forward, no major bumps — and
  pinned one release back where the newest was published the same day, since
  pnpm 12 refuses a lockfile entry younger than 24 hours and a same-day
  dependency is the thing that policy exists to stop.
- **The socket stopped hammering a handshake it cannot pass.** A refusal put
  the lock screen up but left `reconnectionAttempts: Infinity` retrying every
  second behind it. It stands down now and is rebuilt by the reload that
  signing back in does anyway.
- **Only the app itself may say a session is in use.** `active=1` is honoured
  on a same-origin request and ignored otherwise, so a link somebody clicked
  cannot extend a session under `SameSite=Lax`.

### Fixed

- **An in-app Update lost the tunnel URL whenever `lsof` was installed.**
  `start.sh` freed the port with `lsof -ti:PORT`, which lists every process
  with a connection to it, not only the one listening, and cloudflared holds
  one for each request it forwards. Update is clicked in a tab served through
  the tunnel, so cloudflared was always among them, and was killed with the
  old server; the new one found it gone and minted a new hostname. It now
  kills only the listener, as the `ss` path already did.
- **A restart gave up a live tunnel when this machine could not reach its own
  URL.** Taking the tunnel back over hung on fetching that URL from here, so
  a resolver that had not caught up, an egress filter or a Cloudflare hiccup
  on this host's path was enough to replace a working tunnel with a new
  hostname. cloudflared is now asked directly over loopback — which hostname
  it serves, and whether it is connected — before anything is given up, and a
  recorded pid is signalled only if it is still a cloudflared for this port,
  never whatever process inherited the number.
- **A 30-minute session expired while you were using it.** Both session
  lengths counted from the moment of signing in, so the login screen's "expires
  after 30 minutes idle" described something the server did not do. A request
  that the browser says came from somebody using the tab — typing in a terminal
  included, which the server otherwise never sees — now slides the deadline
  forward, at most once every five minutes. "Stay signed in" is unchanged and
  still the way to not be locked out while away from the machine.
- **The lock screen waited for a request to be refused.** The socket
  authenticates once, at its handshake, so an expired session was invisible
  until something next asked the server — usually a file save, which is the
  worst moment to discover it. The status response now says how long the
  session has left and the browser locks on time.
- **A session that lapsed while the app was open lost the tabs and layout
  changed since.** The workspace write queue cleared itself before each
  request and swallowed the failure, so everything queued in the window
  between the session ending and the next request noticing it was discarded —
  and the reload after signing back in then read the copy on the host, which
  had never received it. A refused write is now held in `sessionStorage`,
  under the account that made it, and replayed over the host's copy on the
  next load.
- **After an in-app update the version row and the build row disagreed.** The
  update fetched `main` but not the tags, so `git describe` stamped the build
  with the distance from the previous release — `v0.3.1-2-gabec70b` beside a
  version row already reading 0.3.2 — and it stayed that way until something
  else fetched a tag.

## [0.3.1] - 2026-12-27

### Changed

- **0.3.0 declared Node 20.19 but never installed on it. The minimum is now
  Node 22.19, and pnpm 10.6**, and `start.sh` stops with the reason on anything
  older. node-gyp, which builds the terminal, crashes on Node 20 and on 22
  before 22.19, and the security overrides on tar and undici rule out an older
  node-gyp; Node 20 itself has had no security releases since April. pnpm
  10.0–10.4 rejected the settings file outright, and 10.5 skipped its overrides
  and rewrote the lockfile — a dirty checkout that blocked every in-app update
  after it.

  **Updating a host that runs Node 20:** install Node 22.19 or newer first.
  Until then Update stops before it touches the port, and the build you are on
  keeps serving — but the checkout has already moved to the new version, so a
  restart fails the same way until Node is upgraded.

### Fixed

- **Installing with pnpm 12 — what `npm install -g pnpm` gives you today —
  skipped node-pty's build and every security override.** pnpm 12 no longer
  reads the `pnpm` field in package.json, so the settings moved to
  `pnpm-workspace.yaml`, which pnpm 10.6 onwards and 12 both read.
- **A first install on a new machine could not build the terminal.** pnpm runs
  node-pty's build before it links the project's own `node-gyp`, so the
  install died with `node-gyp: command not found`; `start.sh` only got through
  by rebuilding afterwards, with a warning that a build script had failed. And
  the node-gyp it then used could not unpack Node's headers past the tar 8
  override (`extract needs input or file`) — invisible on any machine that
  already had them cached. node-gyp is now node-pty's own dependency, at 13.2,
  the first release written for tar 8.
- **A host without npm could not start, and Update took its server down.** The
  server was launched with `npx tsx`, and the in-app update spawned `npx` with
  no error handler — and npx comes with npm, which a distro's nodejs package or
  a standalone pnpm does not include. Both now run the project's own tsx.
- **Upgrading pnpm across a major stopped dependencies syncing.** Without a
  terminal, pnpm aborts rather than asking to rebuild a `node_modules` laid out
  by another major, and `start.sh` carried on with the old tree through every
  later update. It now lets pnpm rebuild it.
- **pnpm 12 left dotenv's agent skills awaiting approval on every install.**
  They are declined in `pnpm-workspace.yaml` now: nothing in this checkout
  should take instructions from a dependency.

## [0.3.0] - 2026-12-26

### Added

- **Update and stop the app from Settings → Application**, admin only.
  **Check for updates** describes this checkout against `main` rather than
  answering yes or no — behind by three, four uncommitted changes, on a branch
  of your own — since the machine this runs on usually is a working checkout.
  **Update** fast-forwards, rebuilds and restarts on the same port, taking the
  port only after the build succeeds, so a failed build costs no downtime.
  Never on a timer. **Stop OTG Code** takes the server and the `cloudflared` it
  started, leaving a named tunnel or a system service alone.
- **A restart keeps the quick-tunnel URL.** `cloudflared` is pointed at a port,
  not a process, so it now runs detached with its output on a file, its
  hostname is recorded in `~/.otgcode/tunnel.json`, and the launcher reclaims
  the port with `kill -9` so the old server's shutdown never runs. The next
  start keeps that tunnel only if it still answers — never two for one app. On
  a machine whose only way in is that hostname, a restart that minted a new one
  meant being locked out by your own update.
- **Accounts, with two tiers.** The single global password is replaced by named
  accounts, each with its own. An **admin** adds, removes, promotes and demotes
  them in Settings; a normal account has no accounts section and cannot see
  that the others exist. Everyone changes their own password from the account
  menu. The last admin cannot be removed or demoted, and nor can your own
  account by you.
- **One rule for who may set a password: you need that account's current one,
  unless you are an admin and it is a normal account.** Your own therefore
  always asks, which is what stops a borrowed cookie locking you out of it; a
  peer admin's is protected, because managing accounts is not the same thing as
  being able to take one over.
- **A password change signs out that account alone**, wherever it is signed in,
  and so does removing one. Each account's tokens are signed with a key derived
  from its own password hash, instead of one instance-wide secret that signed
  everybody out — including the admin who had just reset somebody else's.
- **The first account is seeded from the host's shell**, never the browser:
  `./start.sh` on a fresh host asks for a username and password before it
  serves anything. `pnpm user list | add | remove | password` manages accounts
  without one, with `--password-stdin` for scripts and deliberately no
  `--password` flag, since an argument is in the shell history and visible in
  `ps`.
- **Each account gets its own workspace** — tabs, layout, theme, both font
  sizes and saved commands — so they follow the person to any device instead of
  belonging to one browser. The layout a pre-accounts install kept comes across
  to the first account created; the password beside it does not, since it was
  shared with everybody who used the instance.
- **tmux stays shared**, deliberately: sessions belong to the machine, so two
  accounts can attach to one and drive it together.
- **Who is online**, as a dot beside each account in Settings, admins only.
- **A name for this instance**, set by an admin and shown on the lock screen.
  Defaults to the hostname; clear it to show nothing.
- **Three launch modes.** `./start.sh` is the Quick Tunnel as before;
  `--no-tunnel` skips the tunnel but binds as usual; `--private` binds loopback
  with nothing public, and respects an `OTG_HOST` you set yourself.
- **`OTG_HOST`, to bind one interface instead of all of them.** Unset keeps
  today's behaviour. `OTG_HOST=127.0.0.1` makes an `ssh -L` forward, a private
  network interface or a named tunnel the only way in. Thanks to
  @justin-layerv for the idea.
- **With no tunnel, the banner says how to reach it** — a ready-to-paste
  `ssh -L` line with the real user and host, plus the address of any Tailscale,
  WireGuard or ZeroTier interface it finds. There was previously nothing on
  screen about getting in from another device, which is the reason to reach for
  a public tunnel when you did not need one.
- **An unusable config file is explained and offered a way out.** On a terminal
  the startup says what is wrong with it and which release wrote it, says what
  starting over costs, and asks before deleting anything. Off a terminal it
  prints the path and stops: a service must not delete the file that decides
  who may log in just because nobody was watching.
- **`omp`, `pi` and `agy` keyboards**, beside claude, codex and opencode. Every
  binding checked against the defaults those CLIs ship — omp 19.4.7 and pi
  1.8.0 read from their own tables, agy from Google's reference. agy carries
  `y` and `n` as well: it is the only one of the six that confirms a tool with
  a plain letter rather than a list you arrow through.
- **A content security policy on the app's own pages**, where there was none.
  Its real job is `connect-src` and `form-action`: injected script has nowhere
  to send what it reads. Not an anti-XSS wall — `script-src` carries
  `unsafe-inline` and `unsafe-eval` because Monaco needs both — and not applied
  to `/proxy`, whose pages belong to whatever you are running on localhost.
- **A build row in System Info**, from `git describe`: a version number cannot
  tell two builds between releases apart.

### Changed

- **Settings is two sections instead of four**, or one for a normal account.
  "Your account" said what the account popup already answers, so it is gone and
  Change password sits under Sign out there.
- **A copy inside a CLI reaches your clipboard, not the host's.** "Copied!" in
  an OAuth flow is an OSC 52 sequence addressed to the terminal the program is
  talking to — a browser on your phone — and xterm shipped no handler for it,
  so the text went nowhere. Handled now, with a toast saying whether the
  browser let it through. Reads are refused: the host is on the far side of a
  tunnel.
- **A CLI that copies through `pbcopy` or `xclip` reaches it as well.** Those,
  `xsel` and `wl-copy` resolve to the same path inside the terminals this
  server spawns, and nowhere else. On a headless host there was nothing to
  shadow and the copy failed; on macOS `pbcopy` succeeded into a clipboard
  nobody was sitting in front of, which is the worse of the two for being
  silent. Inside tmux they ask tmux to send it, which it does whatever its
  `set-clipboard` is.
- **A terminal no longer inherits `$TMUX` from the server.** If `./start.sh`
  was itself run inside tmux, every shell it spawned believed it was in that
  session, and a tmux tab refused to start.
- **Keys and commands follow the host.** What a program binds varies by
  platform and so does which commands exist, so `/api/auth/status` says which
  kind of host it is: pi's two queue keys differ under WSL, and the commands
  keyboard drops `nvidia-smi` on macOS while `free -h` becomes `vm_stat`.
- **The keyboard's mode list is three, not eight.** `main`, `coding` and `git`
  are what you are typing at; which CLI `coding` means is a **CLI** selector
  beside it. A keyboard per CLI grew that list with every CLI added and never
  named the thing they share.
- **An admin cannot remove or demote their own account.** Either is a tap from
  locking yourself out with no undo inside the app, and no need for one:
  another admin can do it, and `pnpm user` on the host can when nobody is left.
- **Each account is a collapsible card** rather than a name and four verbs per
  row, with the name the shortest thing on it. Opening one closes the last.

### Fixed

- **Signing in could land you straight back on the lock screen.** Any 401 from
  our own API read as "your session ended", which is wrong for a request that
  left before the session began — a queued workspace write answering after the
  new session had started. Requests now only speak for the session they were
  issued under.
- **A config write only reached half the server.** The accounts file is cached
  in module state, and that module exists twice in a running server: once as
  Node ESM for Express, once inside the Vite SSR build serving the React Router
  routes. Only the copy that performed a write knew about it, so a cookie that
  should have died kept working on the routes the other copy serves while fresh
  ones were refused there. The cache is keyed to the file's mtime now, which
  also means `pnpm user password` on the host takes effect without a restart.
- **A dialog opened from Settings was trapped inside the Settings panel.**
  `.glass` carries a `backdrop-filter`, which makes the panel a containing
  block, so `fixed inset-0` meant the panel rather than the viewport. They
  portal into `document.body` now, and Settings leaves its own dismissal alone
  while one is open.
- **Killing a tmux session from the picker did nothing.** The confirmation sat
  inside the picker's dismiss-on-mousedown overlay, which a React portal does
  not escape — events bubble up the component tree, not the DOM — so Kill
  dismissed the picker and unmounted the dialog before the click landed.
- **Nothing but the other device could get you off the "already open" gate.**
  There is a **Back to login** button now; the lock is per account, so another
  one was always available to sign in to.
- **Deleting a folder looked like the explorer had hung.** The rows being
  removed spin in place now, labelled, while the rest of the tree stays live,
  and a selection goes out in one go rather than draining from the top.
- **A coding CLI's keyboard could not scroll that CLI.** Each now carries the
  paging keys its own build binds. Claude Code and Codex take no screen of
  their own, so theirs reach for what actually holds that history: tmux's
  scrollback on a tmux tab, the pane's own on a plain one.
- **`Ctrl+L` was offered as a key every coding CLI shares, and is not one.** It
  clears the input in Claude, the view in Codex and agy, opens the model picker
  in pi — and starts live voice mode in omp, so a button labelled "clear" would
  have started recording. It and `Esc Esc` moved into the vendor sets.
- **Esc could not be pressed from the coding-CLI keyboards**, which is how a
  generation is stopped in all of them. Only `Esc Esc` was on the row, and that
  is rewind in Claude and edit-previous in Codex.
- **The tmux keys could not answer tmux's own `(y/n)`.** Killing a window or
  pane goes through `confirm-before`, which takes `y` and reads Enter as no.
- **The git keyboard had no keys, only commands**, so a `log` opened a pager
  with no way out of it.
- **An empty tmux host and one that could not be read looked the same.**
  `tmux list-sessions` exits non-zero for both, so an unreadable socket showed
  as "No sessions yet" beside sessions it was hiding.
- **A reattached terminal could be handed a severed escape sequence.** The
  buffer held for a detached session was trimmed at whatever index the bound
  fell on, including the middle of a `\x1b[`. It is cut on a line boundary now.
- **The startup banner advertised addresses that refuse the connection.** It
  listed every interface regardless of what was bound. Only an unbound server
  can honestly offer the whole list.
- **`./start.sh --port` with no number printed nothing and quit.** `shift 2`
  over a missing value fails under `set -e`, so the script exited before the
  message written for exactly that case.
- **A server that could not start exited 0**, so a missing build, a taken port
  or an unreadable config looked to a service manager like a job well done.
- **`pnpm verify:ui` could fail on its first step**, having waited a fixed 1.2s
  per navigation rather than for the app to replace its loading splash.

### Security

- **A login is mandatory, and a host with no account does not start.** "No
  password" used to be an option, and an instance that had not yet answered the
  question read as *no password required* — so a fresh machine handed a shell
  to anyone with the tunnel URL until its owner reached the setup screen, with
  nothing on screen to say so. There is no reachable-but-unconfigured state
  now: the first account comes from the host's shell, so the browser has no way
  to create one and the "first visitor becomes the admin" race does not exist.
- **A config file this server cannot read as accounts stops it** instead of
  being ignored, which a file holding only the old global password is one of.
  Ignoring it would have read as "nobody has set this up". See
  [Upgrading](DOCS.md#upgrading-from-02x).
- **Terminals are keyed by account, not by tab id alone.** Tab ids come from
  the client, so one account could have asked for another's session id and been
  handed that live shell with everything it had buffered while detached.
- **Session cookies name their account, under the signature.** Without that,
  becoming somebody else is a matter of editing one field of your own cookie.
- **The lock screen no longer names the machine or the OS user.** `user on
  host` above the password field handed anyone holding the URL an `ssh` target
  and told them nothing they needed.
- **The single-device lock is per account.** Correct only because the workspace
  and the pty keys are scoped at the same time — a per-account lock over a
  shared workspace would have been worse than one global lock.
- **`pnpm audit` is clean**, which it had not been for either release before
  this one: 31 advisories, 27 high. React Router 7.18.7 closes an
  unauthenticated denial of service and a prototype pollution; http-proxy-
  middleware 3.0.11 closes request smuggling and an unauthenticated gateway
  crash, which matters here because that is the localhost proxy. The rest are
  version-scoped overrides on transitive packages — `engine.io`, `ws`,
  `minimatch` and `tar`, the last reached only by node-gyp at build time, where
  it is verified by rebuilding node-pty. Majors stay for their own migration.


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

[Unreleased]: https://github.com/davindicode/otgcode/compare/v0.3.2...HEAD
[0.3.2]: https://github.com/davindicode/otgcode/compare/v0.3.1...v0.3.2
[0.3.1]: https://github.com/davindicode/otgcode/compare/v0.3.0...v0.3.1
[0.3.0]: https://github.com/davindicode/otgcode/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/davindicode/otgcode/compare/v0.1.1...v0.2.0
[0.1.1]: https://github.com/davindicode/otgcode/compare/v0.1.0...v0.1.1
[0.1.0]: https://github.com/davindicode/otgcode/releases/tag/v0.1.0
