# Mini Google Docs — Collaborative Code Editor

A browser-based, multiplayer code editor with live sandboxed execution.
Built incrementally, milestone by milestone — see status below.

## Status

- [x] **Milestone 1** — Single-user editor with sandboxed execution
- [ ] Milestone 2 — Real-time sync (Yjs)
- [ ] Milestone 3 — Presence (multiplayer cursors)
- [ ] Milestone 4 — Rooms and persistence
- [ ] Milestone 5 — Shared execution output + polish
- [ ] Milestone 6 — Deploy and document

## Getting started

Requires [Docker Desktop](https://www.docker.com/products/docker-desktop/)
running locally — code execution runs in Docker containers (see Security,
below).

```bash
npm install
npm run dev
```

Open [http://localhost:3000](http://localhost:3000). Write JavaScript or
Python in the editor, pick a language from the dropdown, and click **Run**.
The `node:20-alpine` / `python:3.12-alpine` images are pulled automatically
on first run if not already present; pull them ahead of time for a faster
first demo:

```bash
docker pull node:20-alpine
docker pull python:3.12-alpine
```

## Security

Code execution is the part of this project that matters most from a security
standpoint, so decisions here are called out explicitly rather than buried in
code comments.

**Execution sandbox — one ephemeral Docker container per run, self-managed.**
[src/lib/sandbox.ts](src/lib/sandbox.ts) writes submitted code to a temp file
and runs it via `docker run` in a fresh, locked-down container:
- No `eval`, no `child_process.exec` on user input. Code is written to a file
  and bind-mounted read-only; it's never interpolated into a shell string,
  and `child_process.spawn` is called with an argument array (no shell).
- `--network none` — no outbound network access from inside the container.
  Verified manually: a sandboxed process attempting an HTTP request fails
  with a connection error.
- `--memory=128m --memory-swap=128m --cpus=0.5 --pids-limit=64` — hard
  resource ceilings. Verified: a process that tries to allocate 500MB is
  OOM-killed (exit code 137) well before it can affect the host.
- `--read-only` root filesystem with a small `--tmpfs /tmp` for scratch
  space — the container can't persist or tamper with anything.
- `--cap-drop ALL --security-opt no-new-privileges` — no Linux capabilities,
  no privilege escalation inside the container.
- A wall-clock timeout (5s) enforced from both sides: our own `setTimeout`
  kills the container by name (`docker kill`) *and* the `docker run` client
  process, so a hung container can't hang our server. Verified: an infinite
  loop is killed at ~5s with `timedOut: true` in the response, and no
  orphaned container is left behind (`--rm` + explicit kill).
- Every run gets its own container name and temp directory (`crypto.randomUUID()`),
  so concurrent runs can't collide or see each other's files.

**Why not the original plan.** The initial approach was to send code to
[Piston](https://github.com/engineer-man/piston)'s public hosted API. That
turned out to be dead: as of Feb 2026 the public `emkc.org` endpoint is
whitelist-only and rejects all execution requests with 401. The next attempt
was self-hosting Piston's own engine via Docker — but Piston's sandboxer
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
- `language` is restricted to an allow-list (`javascript`, `python`) that
  maps to a fixed, known Docker image — no arbitrary image/language strings
  reach `docker run`.
- Output is capped at 100,000 characters while it's being read, not just
  truncated afterward, so a process that floods stdout can't grow our
  server's memory unbounded.
- Requests are rate-limited per client IP (10 runs/minute) via an in-memory
  sliding window ([src/lib/rateLimit.ts](src/lib/rateLimit.ts)). This is a
  single-process limiter — it resets on redeploy and doesn't coordinate
  across multiple server instances. That's acceptable for a single-instance
  deployment; a horizontally-scaled deployment would need a shared store
  (e.g. Redis) instead.

**Known limitation to revisit:** this all assumes the Next.js server itself
has trusted access to the Docker socket/daemon — appropriate for a
single-tenant local/portfolio deployment, but in a multi-tenant production
setting you'd want the execution service running as a separate, minimally
privileged component rather than sharing a process with the web server.

## Tech stack

- **Framework**: Next.js (App Router)
- **Editor**: Monaco Editor (`@monaco-editor/react`)
- **Execution**: direct per-run Docker containers (`node:20-alpine`,
  `python:3.12-alpine`) — see [src/lib/sandbox.ts](src/lib/sandbox.ts)

More (Yjs, MongoDB, GitHub OAuth, deployment) lands in later milestones.
