# pair pad - Collaborative Code Editor

A browser-based, multiplayer code editor with live sandboxed execution.
Built incrementally, milestone by milestone - see status below.

## Demo

[docs/demo.mp4](docs/demo.mp4) - 70 seconds, two browser windows (Chidi
Okafor and Folake Adeyemi) side by side, silent, no narration. Shows, in
order: typing in one window landing live in the other with a visible
presence cursor; running the code and watching the same "Running…" state
and the same result appear in both; switching the language from the *other*
window and watching everyone's syntax highlighting follow; running Python
from there; copying the room link. Not staged - this is the actual app,
actually doing the thing, driven by
[docs/demo-recording/record-demo.mjs](docs/demo-recording/record-demo.mjs)
(Playwright, choreographing both windows, each opened with a `?name=`
override so presence shows real names instead of the random anonymous ones)
while `ffmpeg` recorded the screen. That directory also has the
window-foregrounding helper the recording needed and the exact commands
used, in case this is worth re-running after a future milestone.

_(To get a GitHub-hosted playable embed instead of a repo file link: drag
`docs/demo.mp4` into a GitHub issue or PR comment box, which uploads it to
GitHub's asset CDN and gives back a `github.com/user-attachments/assets/...`
URL - swap that in above. That upload step needs the GitHub web UI, so it's
a manual follow-up, not something done here.)

## Architecture

```mermaid
flowchart LR
    subgraph Clients
        A["Browser A<br/>Monaco + Yjs"]
        B["Browser B<br/>Monaco + Yjs"]
    end

    subgraph Server["Single VM (see Deployment, below)"]
        Next["Next.js app<br/>pages, /api/execute, /api/auth"]
        WS["Collab WS server<br/>Yjs sync + awareness"]
        Docker[("Docker Engine<br/>one container per run")]
        Mongo[("MongoDB<br/>room snapshots")]
    end

    GH["GitHub OAuth"]

    A <-- "HTTPS" --> Next
    B <-- "HTTPS" --> Next
    A <-- "WSS /collab/*" --> WS
    B <-- "WSS /collab/*" --> WS
    Next -- "docker run (per execution)" --> Docker
    WS <--> Mongo
    Next <--> GH
```

Client and collab-server traffic share one public origin - Caddy (see
Deployment, below) proxies `/collab/*` to the WebSocket server and
everything else to Next.js, so there's one hostname and one TLS certificate,
not two separate services to point at. Locally, the same split exists but as
two plain ports (`:3000` and `:1234`) with no proxy in front.

**Why Yjs (CRDTs) over Operational Transformation.** Google Docs popularized
OT: every edit is transformed against every other concurrent edit so all
clients converge on the same result. It works, but the transform functions
are a well-known source of subtle real-world bugs, and the model fundamentally
wants a central server to serialize and transform operations in a specific
order - which pushes toward an always-online, client-authoritative
architecture. CRDTs take a different approach: operations are constructed so
that merging two divergent copies of a document is commutative and
deterministic *by construction*, regardless of arrival order or how long a
client was offline. That's not an abstract preference here - it's directly
why [server/collab-server.mjs](server/collab-server.mjs)'s `Room` class
contains zero conflict-resolution logic; it just relays opaque binary
updates and appends them to a `Y.Doc`, with all the actual merge logic
living inside Yjs itself. It's also why the disconnect-handling verified in
Milestone 5 (see "Shared execution output + polish", below) needed no
special-case code: since edits apply locally regardless of connection state
and only need to be *exchanged*, not *transformed*, with peers, offline-first
editing falls out of the CRDT model for free rather than needing to be
engineered. The tradeoff: a Yjs document can carry more over-the-wire and
in-memory overhead than a raw OT operation log for very long edit histories
(CRDTs generally retain some tombstone/metadata), and reasoning about CRDT
internals from the outside is less intuitive than a linear op log. For a
project this size, that trade is an easy one - a mature, well-tested library
over hand-rolled conflict resolution, consistent with this project's stated
preference for established libraries over reinventing sync.

## Status

- [x] **Milestone 1** - Single-user editor with sandboxed execution
- [x] **Milestone 2** - Real-time sync (Yjs)
- [x] **Milestone 3** - Presence (multiplayer cursors)
- [x] **Milestone 4** - Rooms and persistence
- [x] **Milestone 5** - Shared execution output + polish
- [~] **Milestone 6** - Deploy and document (docs done; deploy in progress -
  see Deployment, below)

## Getting started

Requires [Docker Desktop](https://www.docker.com/products/docker-desktop/)
running locally - code execution runs in Docker containers (see Security,
below), and MongoDB (for room persistence) runs in one too.

```bash
npm install
cp .env.local.example .env.local   # fill in AUTH_GITHUB_ID/SECRET, AUTH_SECRET - see Auth below
docker compose up -d                # starts MongoDB on localhost:27018
npm run dev:all                     # Next.js on :3000 + the collab server on :1234
```

(or run `npm run dev` and `npm run dev:ws` in separate terminals.)

Open [http://localhost:3000](http://localhost:3000), click **New room**, and
open the room URL in a second tab - edits in one appear live in the other.
Write JavaScript or Python in the editor, pick a language from the dropdown,
and click **Run**. TypeScript, Java, C#, C++, C, Go, Rust, Ruby and PHP also
run, but only for Pro accounts. The `node:20-alpine` / `python:3.12-alpine` /
`node:22-alpine` / `eclipse-temurin:21-jdk-alpine` /
`mcr.microsoft.com/dotnet/sdk:10.0-alpine` (~800 MB) / `gcc:14` (~1.5 GB) /
`rust:1-alpine` (~1 GB) / `ruby:3.3-alpine` (~70 MB) / `php:8.3-cli-alpine`
(~110 MB) images are pulled automatically on first run if not already
present, but a pull outlasts the run timeout - so the first run of each
language will time out unless you pull ahead of time:

```bash
docker pull node:20-alpine
docker pull python:3.12-alpine
docker pull node:22-alpine
docker pull eclipse-temurin:21-jdk-alpine
docker pull mcr.microsoft.com/dotnet/sdk:10.0-alpine
docker pull gcc:14
docker pull rust:1-alpine
docker pull ruby:3.3-alpine
docker pull php:8.3-cli-alpine
```

Swift and Kotlin support both exist in the codebase (commented out in
[src/lib/sandbox.ts](src/lib/sandbox.ts)) but are suspended for now, for two
different reasons:
- **Swift**'s image is the only one here without an Alpine/musl variant, at
  ~2.6GB, more than the current VPS has free. Reactivate by adding
  `"swift"` back to `SUPPORTED_LANGUAGES`/`PRO_LANGUAGES` in
  [src/lib/languages.ts](src/lib/languages.ts), uncommenting the `swift:`
  entries in sandbox.ts, and `docker pull swift:5.10-jammy` (or build it
  locally, same as Go, if disk space stays tight).
- **Kotlin**'s compiler (`kotlinc`) has an unavoidable ~20-30s cold-start
  cost on every single run, even for trivial code - see the `KOTLIN_RUN_SCRIPT`
  comment in sandbox.ts for the measurements. No official Docker image
  exists either, so this one would be locally built, same as Go -
  [deploy/kotlin-sandbox/Dockerfile](deploy/kotlin-sandbox/Dockerfile) is
  already written (installs the official JetBrains compiler on the same
  `eclipse-temurin` base Java uses) but not referenced by setup-server.sh.
  Reactivate the same way as Swift, plus
  `docker build -t pair-pad-kotlin-sandbox:2.0.21 deploy/kotlin-sandbox`.

Go needs one more, one-time step: it's a locally-built image, not a pull -
[deploy/go-sandbox/Dockerfile](deploy/go-sandbox/Dockerfile) explains why
(`go run`/`go build` need a writable build cache the sandbox can't give
them, and a cold one means minutes of compiling the standard library from
scratch on every run - so this bakes a warmed one in ahead of time).

```bash
docker build -t pair-pad-go-sandbox:1.23-alpine deploy/go-sandbox
```

Mongo runs on host port **27018**, not the default 27017 - deliberately, to
avoid colliding with any other local MongoDB instance already using 27017.
Override with `MONGODB_URI` (read by
[server/collab-server.mjs](server/collab-server.mjs)) if needed.

## Deployment

**Live demo:** _pending - see status above_.

**Why one VM, not the Vercel/Fly/Atlas split the original plan called for.**
The execution sandbox works by shelling out to `docker run` on the host
running the Next.js process (see Security, below) - that's fundamentally
incompatible with Vercel's serverless functions, which don't expose a Docker
socket. The options were: (a) run everything on one VM with real Docker
access, same architecture as local dev, no rewrite; (b) split hosting as
originally planned but disable code execution in production; or (c) split
hosting and rewrite the sandbox to call a cloud VM-per-execution API (e.g.
Fly Machines) instead of local Docker. (a) was chosen - it keeps the actual
security work that's the point of this project live in the deployed demo,
with no rewrite risk.

**Stack:** a single Ubuntu VM (DigitalOcean/Linode/Hetzner - provider
doesn't matter, nothing here is provider-specific) running the Next.js app
and the collab server as systemd services, MongoDB in Docker, and
[Caddy](https://caddyserver.com/) as a reverse proxy that gets HTTPS
automatically via Let's Encrypt - using an [sslip.io](https://sslip.io)
address (`<ip-with-dashes>.sslip.io`, which just resolves to that IP) rather
than a purchased domain, since this is a demo, not a product. Caddy proxies
`/collab/*` to the WebSocket server and everything else to Next.js, so the
whole app is served from one origin (see Architecture, above).

Everything needed to stand this up lives in [deploy/](deploy/):
- [setup-server.sh](deploy/setup-server.sh) - idempotent first-time
  provisioning: installs Docker, Node.js, and Caddy; creates a dedicated
  `pairpad` service user (in the `docker` group, so it can run the sandboxed
  `docker run` calls without being root); clones the repo; builds; installs
  and starts the systemd services; configures Caddy and the firewall
  (only SSH + 80/443 reachable from outside - the app, collab, and Mongo
  ports are all localhost-only).
- [redeploy.sh](deploy/redeploy.sh) - pulls the latest commit, rebuilds, and
  restarts both services, for every deploy after the first.
- [Caddyfile](deploy/Caddyfile), [docker-compose.yml](deploy/docker-compose.yml),
  and the two systemd unit files are the actual configs those scripts
  install.

## Security

Code execution is the part of this project that matters most from a security
standpoint, so decisions here are called out explicitly rather than buried in
code comments.

**Execution sandbox - one ephemeral Docker container per run, self-managed.**
[src/lib/sandbox.ts](src/lib/sandbox.ts) writes submitted code to a temp file
and runs it via `docker run` in a fresh, locked-down container:
- No `eval`, no `child_process.exec` on user input. Code is written to a file
  and bind-mounted read-only; it's never interpolated into a shell string,
  and `child_process.spawn` is called with an argument array (no shell).
- `--network none` - no outbound network access from inside the container.
  Verified manually: a sandboxed process attempting an HTTP request fails
  with a connection error.
- `--memory=128m --memory-swap=128m --cpus=0.5 --pids-limit=64` - hard
  resource ceilings (Java, C# and C++ get 256m / 1 CPU / 128 PIDs, since compiling is
  CPU-bound - see `LIMITS` in sandbox.ts; Go gets 256m / 1 CPU / 128 PIDs too, since
  its warmed build cache alone is ~143MB and has to be copied into place on every
  run - see go-sandbox/Dockerfile; Rust only needs the CPU bump to 1, memory stays
  at the default 128m). Verified: a process that tries to allocate 500MB is
  OOM-killed (exit code 137) well before it can affect the host.
- `--read-only` root filesystem with a small `--tmpfs /tmp` for scratch
  space - the container can't persist or tamper with anything. The tmpfs is
  `noexec` (Docker's default), except for C, C++, Go and Rust, which have to
  compile to a binary in /tmp and run it: there it's mounted `exec` (64m for
  C/C++/Rust, 200m for Go's larger build cache). Verified: a fork bomb stops
  at the PID cap and a disk-fill stops at the tmpfs size.
- `--cap-drop ALL --security-opt no-new-privileges` - no Linux capabilities,
  no privilege escalation inside the container.
- A wall-clock timeout (5s - Ruby and PHP included, neither needs more; 15s
  for Java, C#, C++, Go and Rust) enforced from both sides: our own `setTimeout`
  force-removes the container by name (`docker rm -f`) *and* kills the
  `docker run` client process, so a hung container can't hang our server.
  Verified: an infinite loop is killed at ~5s with `timedOut: true` in the
  response, and no orphaned container is left behind under load, including 5
  concurrent timeouts fired at once - `docker rm -f`, not `docker kill`,
  matters here: under load a container can still be in the `Created` state
  (never actually started) when the timeout fires, and `docker kill` only
  works on a *running* container, silently no-op-ing and leaving it orphaned.
  Found this the hard way during Milestone 5 testing (rapid automated runs
  surfaced a stuck `Created` container); `docker rm -f` works regardless of
  container state.
- Every run gets its own container name and temp directory (`crypto.randomUUID()`),
  so concurrent runs can't collide or see each other's files.

**Why not the original plan.** The initial approach was to send code to
[Piston](https://github.com/engineer-man/piston)'s public hosted API. That
turned out to be dead: as of Feb 2026 the public `emkc.org` endpoint is
whitelist-only and rejects all execution requests with 401. The next attempt
was self-hosting Piston's own engine via Docker - but Piston's sandboxer
(`isolate`) requires cgroup v2, which this machine's Docker Desktop / WSL2
setup doesn't expose (confirmed: `cgroup on ... type cgroup` mount, not
`cgroup2`), and fixing that means reconfiguring WSL2 system-wide and
restarting it, which would have killed every other unrelated container
running on the host. Writing a small, direct Docker-per-run executor sidesteps
both problems (no dependency on a third party's execution engine or policy,
no nested-cgroup requirement) and is arguably the more defensible design for
a security-focused portfolio piece: every isolation guarantee above is
something *this project* enforces, not something borrowed from an opaque
external service.

**Server-side enforcement (independent of the sandbox itself):**
- `code` is capped at 20,000 characters before it's ever written to disk
  ([src/app/api/execute/route.ts](src/app/api/execute/route.ts)).
- `language` is restricted to an allow-list (`javascript`, `python`,
  `typescript`, `java`, `csharp`, `cpp`, `c`, `go`, `rust`, `ruby`, `php`) that maps to a fixed, known Docker image - no arbitrary image/language strings
  reach `docker run`.
- Output is capped at 100,000 characters while it's being read, not just
  truncated afterward, so a process that floods stdout can't grow our
  server's memory unbounded.
- Requests are rate-limited per client IP (10 runs/minute) via an in-memory
  sliding window ([src/lib/rateLimit.ts](src/lib/rateLimit.ts)). This is a
  single-process limiter - it resets on redeploy and doesn't coordinate
  across multiple server instances. That's acceptable for a single-instance
  deployment; a horizontally-scaled deployment would need a shared store
  (e.g. Redis) instead.

**Known limitation to revisit:** this all assumes the Next.js server itself
has trusted access to the Docker socket/daemon - appropriate for a
single-tenant local/portfolio deployment, but in a multi-tenant production
setting you'd want the execution service running as a separate, minimally
privileged component rather than sharing a process with the web server.

## Real-time sync

[src/app/room/[roomId]/page.tsx](src/app/room/%5BroomId%5D/page.tsx) binds a
Yjs document to the Monaco model via `y-monaco`'s `MonacoBinding`, connected
through `y-websocket`'s `WebsocketProvider` to the standalone server in
[server/collab-server.mjs](server/collab-server.mjs). Editor content is a
CRDT (`Y.Text`), not React state - edits from any connected client merge in
automatically, without last-write-wins conflicts.

The server itself is a small custom implementation of Yjs's wire protocol
(`y-protocols/sync` + `y-protocols/awareness` over `ws`), not `y-websocket`'s
old bundled server - as of `y-websocket@3`, that helper (`bin/utils.js`) was
dropped from the package, so there was nothing left to import.

**Binding/seeding is sequenced, not just parallel `.then()`s.** Early on,
`MonacoBinding` creation and the "seed default starter code into a brand-new
empty room" check ran as two independent async callbacks (one off the
`y-monaco` dynamic import, one off the provider's `sync` event). A fast
typist landing in a brand-new room could type before both had resolved,
racing their own keystrokes against the seed insertion and corrupting the
CRDT with interleaved text. Fixed by `Promise.all`-ing both preconditions and
doing the bind-then-seed check in one synchronous block, so nothing can type
through the binding before the seed decision is already made.

## Rooms and persistence

Every room is a URL: `/room/<id>`. The landing page
([src/app/page.tsx](src/app/page.tsx)) either generates a short id
(`nanoid(8)`) for **New room**, or takes a pasted code to join an existing
one. The room id *is* the Yjs document name - passed straight through to
`WebsocketProvider` client-side and used as the WebSocket connection path
server-side - so there's no separate room registry to keep in sync.

Persistence is periodic snapshots, not `y-mongodb-provider`'s append-only
update log - this server implements the Yjs wire protocol itself (see
above), so a snapshot-per-room approach fits its existing `Room` class
directly, whereas the adapter expects to plug into the *old* `y-websocket`
server's persistence hook, which doesn't exist here. Each `Room`
(`server/collab-server.mjs`) debounces a save 3s after its last update, and
unconditionally flushes on its last client disconnecting - at which point
the `Y.Doc` is evicted from memory. The next client to open that room id
triggers a fresh `Room`, which loads and applies the persisted state (if
any) *before* any client is allowed to see or edit it - room creation and
loading share one `Map<string, Promise<Room>>`, so two people opening a
brand-new room at the same instant can't both decide to create it and race
each other's Mongo writes.

If MongoDB is unreachable at startup, the server logs a warning and runs
with persistence disabled rather than refusing to start - live collaboration
(Milestones 2-3) still works, rooms just don't survive everyone leaving.

Verified: created a room, typed into it, closed every tab (triggering the
last-disconnect flush), reopened the same room URL in a fresh tab, and
confirmed the exact same content loaded back - both by reading the live
Monaco/Yjs state directly and by inspecting the row MongoDB actually stored.

## Auth

GitHub OAuth via [Auth.js v5](https://authjs.dev) (`next-auth@beta` - there
is no stable v5 release yet, but it's the current standard for App Router;
v4's App Router support is comparatively bolted-on) is built and working
([src/auth.ts](src/auth.ts),
[src/app/api/auth/[...nextauth]/route.ts](<src/app/api/auth/[...nextauth]/route.ts>),
`layout.tsx` fetching the session server-side and handing it to
`<SessionProvider>`) but **the sign-in button is currently commented out of
the UI**, not removed. A real account only earns its keep once there's
something to actually attach to it - room ownership, history, that kind of
thing - and building that is being postponed rather than rushed just to
have a working OAuth flow. Name-based identity (below) covers what's needed
right now: it's what actually shows up in a room today.

If re-enabled, the priority order is unchanged: a signed-in GitHub session
always wins, with its name and a color *deterministically* derived from the
account (`colorForSeed` in [src/lib/identity.ts](src/lib/identity.ts)) -
same person, same color, every session. Verified (while the button was
still live): the sign-in redirect reaches `github.com`'s OAuth authorize
page with the correct client id, callback URL
(`/api/auth/callback/github`), and scopes.

## Admin / usage analytics

A `/admin` page tracks how the app actually gets used - room joins, code runs
(by language, exit code, duration), language switches, chat activity, video
calls, sign-ins, and Pro checkout/activation/cancellation - without ever
storing what anyone actually typed. See
[src/lib/analytics.ts](src/lib/analytics.ts) for the exact event list: each
one records that an action happened (room, user if known, a few small
non-sensitive fields like language or message length), never chat text,
submitted source code, or execution output. That's a deliberate line, not an
oversight - this is a tool people use to share real code and real
conversation, and the tracking shouldn't be able to read either.

Events land in a new MongoDB `events` collection
([src/lib/mongo.ts](src/lib/mongo.ts)), written via a small `logEvent()`
helper that never throws - like room history, analytics is a nice-to-have,
not something that should be able to break running code or joining a room.
Client-triggered events (language change, chat sent, etc.) go through a
rate-limited Server Action
([src/app/room/[roomId]/actions.ts](<src/app/room/[roomId]/actions.ts>))
that only accepts a fixed allowlist of event types - a visitor's own browser
can report "I joined a room," never "a Pro subscription was activated."

Access to `/admin` is a single shared secret (`ADMIN_SECRET` in
`.env.local`, generated the same way as `AUTH_SECRET`), not a GitHub
account - entered at `/admin/login`, not through sign-in. The secret itself
never reaches the browser: logging in issues a signed, 24-hour session
token (an HMAC over an issued-at timestamp, keyed by `ADMIN_SECRET`) in an
httpOnly cookie, so a leaked cookie expires rather than handing over the
real secret. Login attempts are rate-limited (5 per 15 minutes per IP, see
[src/app/admin/login/actions.ts](src/app/admin/login/actions.ts)) and
compared with `crypto.timingSafeEqual` over fixed-length hashes rather than
the raw strings - a key-only gate is exactly the kind of thing that gets
brute-forced if the comparison leaks timing information or nothing stands
between a wrong guess and the next one. Failed attempts are logged with the
source IP (the one deliberate exception to the metadata-only policy above -
this is a security signal, not user content) so repeated brute-force
attempts are visible in `/admin` itself.

## Presence (multiplayer cursors)

**Identity today is name-based, not account-based.** The first time an
anonymous visitor lands in a room, a modal asks what to call them (or offers
a random name instead, if they'd rather not decide); whatever they pick is
saved to `localStorage` on that device, so they're recognized as the same
person on every future visit without being asked again. Clicking your own
chip in the header reopens the same modal to change it. Color is always
`colorForSeed(name)` (see [src/lib/identity.ts](src/lib/identity.ts)) - a
simple deterministic hash into a fixed palette - so the same name always
gets the same color, whether it came from typing, the random-name button, or
(if re-enabled) a GitHub account.

Reading `localStorage` can't happen during the server render at all (unlike
`Math.random()`, which just produces a *different* value there and causes a
hydration-mismatch warning, this would throw - `localStorage` doesn't exist
in Node), so it's deferred to a `useEffect`, same pattern already established
for the random-fallback identity this replaces (see git history for that
one). A `?name=...` query param still works exactly as before, taking
priority over `localStorage` entirely without touching it - useful as a
non-persistent override for screen recordings (see
[docs/demo-recording/](docs/demo-recording/)) without polluting whatever
name is actually stored on the recording machine.

Renaming (or the initial random/anonymous identity resolving after mount)
no longer tears down and reconnects the whole Yjs session to take effect.
The connection effect and the "publish identity to awareness" effect are
split - the former depends only on `[editorInstance, roomId]`, the latter
only on `[identity]`, communicating through a ref rather than a shared
dependency - so a name change is just a `setLocalStateField` call on the
already-open connection, not a fresh `WebsocketProvider`.

`MonacoBinding` already does most of the work: it publishes local
cursor/selection changes to awareness automatically, and renders remote
selections/cursors as Monaco decorations tagged with per-client class names
(`yRemoteSelection-<clientID>`, `yRemoteSelectionHead-<clientID>`). What it
*doesn't* do is supply a color or name label - those class names carry no
styling on their own.
[src/app/room/[roomId]/page.tsx](src/app/room/%5BroomId%5D/page.tsx) listens
for `awareness.on("change", ...)`, builds a `clientID -> {name, color}` map
from the other connected clients' states, and renders one `<style>` tag with a
CSS rule per remote client (border color, selection background, and an
`::after` pseudo-element carrying the name as literal `content`). Shared,
non-client-specific rules (position, label shape) live in
[globals.css](src/app/globals.css) - they have to be plain global CSS, not
CSS Modules, since Monaco's decorations live outside React's DOM and the
class names come from `y-monaco` verbatim.

Verified with two headless browser tabs: each correctly renders the other's
cursor position, in its assigned color, with its name label, live.

**Two dependency/config issues hit while wiring this up, worth knowing if
you touch this code:**
- `y-monaco@0.1.6` statically imports a deep `monaco-editor` path
  (`monaco-editor/esm/vs/editor/editor.api.js`) that predates `monaco-editor`
  adding a package.json `exports` map; current `monaco-editor` (pulled in by
  `@monaco-editor/react`) blocks that exact path. Fixed with a Turbopack
  `resolveAlias` in [next.config.ts](next.config.ts) rather than pinning an
  older `monaco-editor` version.
- `y-monaco` (and therefore `monaco-editor`) can only load in the browser -
  it touches `window` at module scope, which crashes Next.js's server render
  of "use client" components. Fixed by dynamically `import()`-ing `y-monaco`
  inside a `useEffect`, never at module top level.
- The anonymous identity itself hit the same class of bug once it started
  being rendered into the DOM (Milestone 5's user-chip list): generating it
  with `Math.random()` during the initial render gives the server and the
  client different values for the *same* render, which fails React's
  hydration check the moment that value shows up in markup rather than only
  being used internally (as it was pre-M5, for awareness). The fix isn't
  `useId()` - tried first, but it's deterministic by render-tree position, so
  every fresh page load produces the identical id and every anonymous
  visitor would get the same name/color, defeating the point. The actual fix:
  start with `null`, generate a real random identity in a `useEffect` (after
  hydration has already completed, so nothing needs to match). The random
  fallback itself has since been superseded by the name-prompt/`localStorage`
  flow (see Presence, above), but it established the "defer to `useEffect`"
  pattern that flow reuses for the same underlying reason.

## Shared execution output + polish

Running code, its result, and the currently-selected language are shared
room state, not local UI state - stored as a `Y.Map` (`ydoc.getMap("execution")`)
on the *same* document used for the code text. Clicking
**Run** anywhere in a room writes `status: "running"` (and who ran it) into
that map; every connected client observes the map and re-renders from it, so
everyone sees the same "Running…" state and, once the sandboxed execution
finishes, the same output - for free, through the sync infrastructure
already built for Milestone 2, no new message type or server relay required.
The same map also holds `language`, so switching JavaScript/Python updates
everyone's dropdown and syntax highlighting together, rather than each
person viewing the shared code through a different, arbitrarily-chosen
language.

Also added: a connection-status dot (`provider.on("status", ...)`, green/
amber/red) and a row of colored initials for everyone currently in the room
(self plus `awareness`'s remote states) - the "who's here" list explicitly
deferred from Milestone 3.

**Disconnects are graceful by construction, not by special-casing.** Yjs is
local-first: edits apply to the local `Y.Doc` and Monaco model immediately
regardless of `WebsocketProvider`'s connection state, and only get queued for
sync until it reconnects (which it does automatically, with backoff). Rather
than writing disconnect-handling logic, this only needed making the existing
connection state *visible* (the status dot). Verified by killing the collab
server mid-session: the dot turns red then amber (reconnect attempts, logged
as expected `ERR_CONNECTION_REFUSED` console messages), typing still works
and lands correctly in the model the whole time, and everything resyncs
automatically once the server comes back - turns green again with no
manual reconnect and no data loss.

## Video calling

Each room can also carry a live video/audio call, entirely peer-to-peer -
every participant's browser connects directly to every other participant's
(a mesh), with no media server and no third party in between.

**Why not an embed.** The first attempt embedded `meet.jit.si` (Jitsi's free
public server) in an iframe; that server intentionally disconnects any
embedded (non-`meet.jit.si`-origin) call after 5 minutes, to push embedders
toward Jitsi's paid hosted product. The next attempt switched to Daily.co,
which supports real embedding - but requires a credit card on file just to
get a usable API key, a hard blocker for a project with no revenue behind
it. Self-hosting a media server (Jitsi's own stack, or something like
LiveKit) was the remaining "supported" path, but adds a genuinely heavy new
always-on service to what's otherwise a single-VM deployment. A DIY
peer-to-peer mesh sidesteps all three problems at once, at the cost of not
scaling past a handful of participants - an easy trade for pair-pad's
actual room sizes (pairing sessions, interviews).

**Signaling rides a second WebSocket connection, not the Yjs one.**
`y-websocket`'s `WebsocketProvider` (used for the editor sync connection,
see Real-time sync above) exclusively owns its connection's `onmessage`
handler and only understands two message types - an unrecognized third type
logs an error rather than being ignored. Yjs awareness (already used for
cursor presence) was also considered and rejected: it's a last-write-wins
state broadcast per client, a poor fit for a sequence of trickled ICE
candidates that could clobber each other before being read. Instead, the
room page opens a *second*, independent `WebSocket` straight to
`server/collab-server.mjs`, on a path distinguished by prefix
(`/webrtc/<roomId>` vs. the existing `/<roomId>`) - see
`handleSignalingConnection` in that file. It's a plain JSON relay (join a
room, get the current peer roster, forward SDP offers/answers and ICE
candidates to a named target peer) with zero Yjs or MongoDB involvement,
structurally independent of the `Room`/`Y.Doc` logic in the same file. No
deploy changes were needed - `deploy/Caddyfile` already proxies all of
`/collab/*` to this same process.

**Perfect negotiation** (the standard pattern for WebRTC connections where
either side might initiate an offer) resolves the glare that happens when
two peers' connections both fire `onnegotiationneeded` around the same
time - unavoidable in a mesh with no server-assigned "who offers first"
role. Each pair of peers deterministically agrees on which side is "polite"
(a plain string comparison of their session-local peer IDs - both sides
compute the same answer independently, no coordination needed), and the
polite side backs off on a collision instead of both sides racing.

**Known limitation: STUN only, no TURN.** NAT traversal uses a public STUN
server; there's no TURN relay, since running one (e.g. `coturn`) would be
exactly the kind of new always-on server process this feature was built to
avoid. A peer behind symmetric NAT or a restrictive corporate/campus
firewall may fail to connect to others in the same room specifically, while
everyone else connects fine.

## Tech stack

- **Framework**: Next.js (App Router)
- **Editor**: Monaco Editor (`@monaco-editor/react`)
- **Sync**: Yjs + `y-websocket` + `y-monaco`, with a custom WebSocket relay
  server (see Real-time sync, above)
- **Rooms/persistence**: MongoDB, periodic Yjs snapshot-per-room (see Rooms
  and persistence, above)
- **Auth**: GitHub OAuth via Auth.js v5 (`next-auth@beta`) - see Auth, above
- **Execution**: direct per-run Docker containers (`node:20-alpine`,
  `python:3.12-alpine`, `node:22-alpine`, `eclipse-temurin:21-jdk-alpine`, `mcr.microsoft.com/dotnet/sdk:10.0-alpine`, `gcc:14`,
  `rust:1-alpine`, `ruby:3.3-alpine`, `php:8.3-cli-alpine`, `pair-pad-go-sandbox:1.23-alpine` - locally built, see
  [deploy/go-sandbox/Dockerfile](deploy/go-sandbox/Dockerfile)) - see [src/lib/sandbox.ts](src/lib/sandbox.ts)
- **Video calling**: peer-to-peer WebRTC mesh, signaled over a second
  WebSocket connection on the same collab server - see Video calling, above
- **Admin/analytics**: usage events in a MongoDB `events` collection, an
  env-var email allowlist for `/admin` - see Admin / usage analytics, above

Deployment lands in a later milestone.
