/**
 * Runs untrusted code in an ephemeral, locked-down Docker container per execution.
 *
 * Isolation, not just process separation: each run gets its own container from a
 * clean language image, with no network access, capped CPU/memory/PIDs, a read-only
 * root filesystem, all Linux capabilities dropped, and a hard wall-clock timeout
 * enforced both by Docker and by us. Code is written to a temp file and bind-mounted
 * in read-only - never interpolated into a shell command. See README's Security
 * section for the full reasoning, including why this replaced an earlier plan to use
 * the Piston sandbox engine (its `isolate` backend needs cgroup v2, which this host's
 * Docker Desktop / WSL2 setup doesn't expose).
 */

import { spawn } from "node:child_process";
import { mkdtemp, rm, writeFile, chmod  } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { SUPPORTED_LANGUAGES, type SupportedLanguage } from "@/lib/languages";

export { SUPPORTED_LANGUAGES, type SupportedLanguage };

export type ExecuteResult = {
  stdout: string;
  stderr: string;
  exitCode: number | null;
  signal: string | null;
  timedOut: boolean;
  // Wall-clock time of the whole `docker run` invocation, not just the
  // user's program - includes container start-up and, for compiled
  // languages, the compile step. That's deliberate: it's the same
  // container-level vantage point exitCode/timedOut already report from,
  // and it's what "how long did Run take" means from the room's side of
  // the fetch() call. Isolating just the program's own runtime would need
  // per-language in-container timing (a `time` wrapper per run script) -
  // more invasive for a number that's mostly useful as a rough signal.
  durationMs: number;
};

const IMAGES: Record<SupportedLanguage, string> = {
  javascript: "node:20-alpine",
  python: "python:3.12-alpine",
  // Node 22.7+ can strip/transform types natively, so TypeScript runs from a
  // stock image with no compiler baked in (the container has no network, so
  // `npx tsx` isn't an option).
  typescript: "node:22-alpine",
  java: "eclipse-temurin:21-jdk-alpine",
  // The SDK image, not the runtime one: it carries the Roslyn compiler and
  // reference assemblies that the run script below compiles against.
  csharp: "mcr.microsoft.com/dotnet/sdk:10.0-alpine",
  // Official GCC image (Debian, ~1.5GB) - there's no small stock image with a
  // C++ toolchain, and the sandbox has no network to `apk add` one at run time.
  cpp: "gcc:14",
  c: "gcc:14",
  // Built locally, not pulled from a registry - see
  // deploy/go-sandbox/Dockerfile for why (a pre-warmed Go build cache baked
  // in at build time; there's no public image that has this).
  go: "pair-pad-go-sandbox:1.23-alpine",
  // Official image. Unlike Go, plain rustc needs no writable cache or extra
  // env to compile a single stdlib-only file, so this is a stock pull like
  // Java/C#/C++/C rather than a custom build like Go.
  rust: "rust:1-alpine",
  // Interpreted, like JavaScript/Python - no compiler, no writable cache,
  // and the default limits below are already enough (measured).
  ruby: "ruby:3.3-alpine",
  // Interpreted, same shape as Ruby - no compiler, no writable cache.
  php: "php:8.3-cli-alpine",
  // swift: "swift:5.10-jammy", - suspended, see languages.ts SUPPORTED_LANGUAGES
  // comment. (The full image, not "-slim" - slim is a runtime-only base with
  // no swiftc at all. No official Alpine/musl image exists - Swift's musl
  // support is still experimental - so this would be Ubuntu-based like the
  // .NET SDK and GCC images, at ~2.6GB.)
  // kotlin: "pair-pad-kotlin-sandbox:2.0.21", - suspended, see languages.ts
  // SUPPORTED_LANGUAGES comment. Locally built like Go: no Docker Official
  // Image exists, and the commonly-referenced community image
  // (zenika/kotlin) was unreliable when tested (404s, hanging pulls) - see
  // deploy/kotlin-sandbox/Dockerfile, which installs the official JetBrains
  // compiler on the same eclipse-temurin base Java already uses.
};

const FILE_NAMES: Record<SupportedLanguage, string> = {
  javascript: "main.js",
  python: "main.py",
  typescript: "main.ts",
  // Any name works: single-file source launch doesn't tie the file to the
  // public class, so users can name their class whatever they like.
  java: "Main.java",
  csharp: "Main.cs",
  cpp: "main.cpp",
  c: "main.c",
  go: "main.go",
  rust: "main.rs",
  ruby: "main.rb",
  php: "main.php",
  // swift: "main.swift", - suspended, see SUPPORTED_LANGUAGES in languages.ts
  // kotlin: "main.kt", - suspended, see SUPPORTED_LANGUAGES in languages.ts
};

// `dotnet run Main.cs` isn't usable here: it restores from NuGet (no network
// in the sandbox - it retried for ~2 minutes before failing) and wants a
// writable home directory. Calling the SDK's Roslyn compiler directly skips
// both, and the whole thing then only writes small files to /tmp. Shipped as a
// file next to the user's code, not `sh -c`, so no quoting through docker.
// Constant text - user code only ever reaches it as Main.cs.
const CSHARP_RUN_SCRIPT = `set -e
export DOTNET_EnableDiagnostics=0 DOTNET_NOLOGO=1 DOTNET_CLI_TELEMETRY_OPTOUT=1
CSC=$(echo /usr/share/dotnet/sdk/*/Roslyn/bincore/csc.dll)
REF=$(echo /usr/share/dotnet/packs/Microsoft.NETCore.App.Ref/*/ref/net10.0)
R=""
for f in "$REF"/*.dll; do R="$R -r:$f"; done
# What ImplicitUsings gives a normal .NET project, so snippets without
# "using System;" still compile.
printf 'global using System;\\nglobal using System.Collections.Generic;\\nglobal using System.IO;\\nglobal using System.Linq;\\nglobal using System.Net.Http;\\nglobal using System.Threading;\\nglobal using System.Threading.Tasks;\\n' > /tmp/globals.cs
printf '{"runtimeOptions":{"tfm":"net10.0","framework":{"name":"Microsoft.NETCore.App","version":"10.0.0"}}}' > /tmp/main.runtimeconfig.json
# csc reports diagnostics on stdout; send them to stderr where errors belong.
dotnet "$CSC" -nologo -target:exe -out:/tmp/main.dll -langversion:latest $R /tmp/globals.cs Main.cs 1>&2
exec dotnet /tmp/main.dll
`;

// Compiled straight to /tmp (the only writable place - see the exec tmpfs in
// LIMITS below). -std=c++20, not 23: measured on the same hello-world,
// c++23 compiled ~2s slower for no benefit to typical snippets. -O2 costs no
// noticeable compile time here and keeps the user's own loops fast; -pthread
// so std::thread links. g++ already reports diagnostics on stderr.
const CPP_RUN_SCRIPT = `set -e
g++ -std=c++20 -O2 -pipe -pthread main.cpp -o /tmp/main
exec /tmp/main
`;

// Same shape as C++ above. -lm is needed here (g++ links libm on its own,
// gcc doesn't): without it, pow()/sqrt() on run-time values fail to link.
// Default standard (gnu17) is left as-is - there's no compile-time cost to
// trade off the way there is for C++23.
const C_RUN_SCRIPT = `set -e
gcc -O2 -pipe -pthread main.c -o /tmp/main -lm
exec /tmp/main
`;

// `go run`/`go build` need a writable GOCACHE (see
// deploy/go-sandbox/Dockerfile). GOPROXY=off and GO111MODULE=off since
// there's no go.mod and no network to resolve one against - stdlib-only
// programs need neither, and this makes sure a typo'd import fails fast
// with a normal compile error instead of hanging on a proxy lookup.
// `go build` + exec, not `go run`: `go run` always exits 1 on a failure and
// prints "exit status N"/"signal: killed" as text instead of propagating
// the program's actual exit code or signal - building our own binary and
// exec'ing it keeps exit codes and OOM kills consistent with every other
// compiled language here.
const GO_RUN_SCRIPT = `set -e
export GOCACHE=/tmp/gocache GOPATH=/tmp/gopath GOPROXY=off GO111MODULE=off GOFLAGS=-mod=mod
cp -r /opt/gocache-warm "$GOCACHE"
go build -o /tmp/main main.go
exec /tmp/main
`;

// -O (not the cargo-only "--release"): rustc alone has no notion of a
// release profile. No build cache to warm, unlike Go - a single stdlib-only
// file compiles straight to /tmp with nothing extra configured (verified:
// no writable $CARGO_HOME/registry needed unless pulling in external
// crates, which the sandbox's no-network policy already rules out).
// Diagnostics already go to stderr.
const RUST_RUN_SCRIPT = `set -e
rustc -O main.rs -o /tmp/main
exec /tmp/main
`;

// Swift is suspended (see SUPPORTED_LANGUAGES in languages.ts) - kept here,
// commented out rather than deleted, since it's a working implementation
// with two non-obvious fixes already found and verified:
//
// HOME=/tmp so swiftc's clang module cache (~/.cache/clang/ModuleCache, used
// to build the SwiftShims/Foundation C modules) lands somewhere writable -
// without it every compile fails outright ("Read-only file system"), even
// for a program that imports nothing. `1>&2` on the compile step: swiftc
// writes a generic "error: fatalError" wrapper line to stdout on ANY compile
// failure (confirmed - separate from the real diagnostic, which already
// goes to stderr), so without this a failed compile would leak that stray
// line into the program's own stdout.
// SWIFT_BACKTRACE=enable=no: a runtime crash (e.g. array-out-of-bounds)
// otherwise triggers Swift's own backtracer, which dumps ~40 lines of raw
// addresses to stderr (confirmed: correctly on stderr, not stdout, so this
// isn't a correctness fix like the compile-stdout one above) before the
// process exits with the same signal either way - not useful in a room's
// output panel, so this disables it for a plain, short signal message.
//
// const SWIFT_RUN_SCRIPT = `set -e
// export HOME=/tmp SWIFT_BACKTRACE=enable=no
// (swiftc -O main.swift -o /tmp/main 1>&2)
// exec /tmp/main
// `;

// Kotlin is suspended (see SUPPORTED_LANGUAGES in languages.ts) for a
// different reason than Swift: not resources so much as raw wall-clock
// time. kotlinc runs on its own JVM and pays a large, largely fixed
// per-invocation cost loading the compiler itself (measured: even a 1-line
// hello-world took ~41-48s unoptimized) that dwarfs the cost of compiling
// the user's actual code - a program with a genuine compile error still
// took ~34s to fail, since the frontend has to fully spin up before it can
// even report that. Tuning found a floor, not a fix:
// - JAVA_OPTS with -XX:+UseSerialGC -XX:TieredStopAtLevel=1 (same trick as
//   JAVA_RUN_COMMAND below) cut it from ~48s to ~24s.
// - 2 CPUs helped further (~18-19s); more CPUs past that barely moved it
//   (~17.5s at 4) - the cold-start cost isn't very parallelizable.
// - Skipping -include-runtime (put kotlin-stdlib.jar on the classpath
//   instead of bundling it into the output jar) saved almost nothing -
//   confirms the compiler's own startup dominates, not jar packaging.
// - Needs real memory headroom regardless of the -Xmx cap on its own heap:
//   512m reliably OOM-killed it (exit 137) even for a trivial program;
//   640-768m did not.
// None of this gets a typical run under ~18-24s, well past every other
// language here (worst case 15s, most well under 5s) - see the languages.ts
// comment for the tradeoff and reactivation steps.
//
// const KOTLIN_RUN_SCRIPT = `set -e
// export HOME=/tmp JAVA_OPTS="-Xmx384M -Xms64M -XX:+UseSerialGC -XX:TieredStopAtLevel=1"
// kotlinc main.kt -include-runtime -d /tmp/main.jar
// exec java -jar /tmp/main.jar
// `;

// Extra files written next to the user's code, per language.
const EXTRA_FILES: Partial<Record<SupportedLanguage, Record<string, string>>> = {
  csharp: { "run.sh": CSHARP_RUN_SCRIPT },
  cpp: { "run.sh": CPP_RUN_SCRIPT },
  c: { "run.sh": C_RUN_SCRIPT },
  go: { "run.sh": GO_RUN_SCRIPT },
  rust: { "run.sh": RUST_RUN_SCRIPT },
  // swift: { "run.sh": SWIFT_RUN_SCRIPT }, - suspended, see above
  // kotlin: { "run.sh": KOTLIN_RUN_SCRIPT }, - suspended, see above
};

const RUN_COMMAND: Record<SupportedLanguage, string[]> = {
  javascript: ["node", "main.js"],
  python: ["python", "main.py"],
  // transform-types (not just strip-types) so enums, namespaces and
  // constructor parameter properties work. This erases types without
  // checking them - type errors don't stop a run. --no-warnings hides the
  // "experimental feature" notice that would otherwise prefix every stderr.
  typescript: ["node", "--experimental-transform-types", "--no-warnings", "main.ts"],
  // `java Main.java` compiles in memory and runs, so no javac step or class
  // files written to the read-only filesystem. SerialGC and C1-only keep the
  // JVM's thread count and startup cost down under the limits below.
  java: ["java", "-XX:+UseSerialGC", "-XX:TieredStopAtLevel=1", "Main.java"],
  csharp: ["sh", "run.sh"],
  cpp: ["sh", "run.sh"],
  c: ["sh", "run.sh"],
  go: ["sh", "run.sh"],
  rust: ["sh", "run.sh"],
  // No run script needed - unlike the compiled languages above, nothing
  // here is written to disk or needs a writable cache. Same shape as
  // javascript/python.
  ruby: ["ruby", "main.rb"],
  // display_errors=stderr: PHP CLI's default sends warnings/fatal errors to
  // stdout, mixed in with the program's own output (unlike every other
  // language here) - this routes them to stderr instead, where they belong.
  php: ["php", "-d", "display_errors=stderr", "main.php"],
  // swift: ["sh", "run.sh"], - suspended, see EXTRA_FILES comment above
  // kotlin: ["sh", "run.sh"], - suspended, see EXTRA_FILES comment above
};

type Limits = {
  timeoutMs: number;
  memory: string;
  cpus: string;
  pids: string;
  // Options for the /tmp mount. Docker mounts tmpfs noexec by default, which
  // is what we want - except for languages that compile to a binary in /tmp
  // and then have to run it.
  tmpfs?: string;
};

const DEFAULT_TMPFS = "rw,size=16m";

const DEFAULT_LIMITS: Limits = { timeoutMs: 5_000, memory: "128m", cpus: "0.5", pids: "64" };

// The JVM compiles the source in-process before running it, and that's
// CPU-bound: measured on Docker Desktop, hello-world took ~15s at 0.5 CPU
// but ~4-7s at 1 CPU (plus ~2s of Docker's own start-up). Hence the larger
// CPU share and timeout; memory/PIDs are raised for javac and JVM threads.
// C# is the same shape (Roslyn compile, then a runtime start): ~4-5s at 1 CPU
// vs ~7s at 0.5.
const LIMITS: Partial<Record<SupportedLanguage, Limits>> = {
  java: { timeoutMs: 15_000, memory: "256m", cpus: "1", pids: "128" },
  csharp: { timeoutMs: 15_000, memory: "256m", cpus: "1", pids: "128" },
  // g++ compile is ~1-2s of CPU at 1 CPU (a heavier STL/threads snippet ~4s)
  // on top of Docker's own start-up; exec tmpfs is what lets the binary run.
  cpp: { timeoutMs: 15_000, memory: "256m", cpus: "1", pids: "128", tmpfs: "rw,exec,size=64m" },
  // gcc on C is ~0.3s above the container's own start-up even at 0.5 CPU /
  // 128m, so C keeps the ordinary limits and only needs the exec tmpfs.
  c: { ...DEFAULT_LIMITS, tmpfs: "rw,exec,size=64m" },
  // The warmed GOCACHE is ~143MB, copied fresh into tmpfs on every run
  // (nothing persists between runs - see go-sandbox/Dockerfile); tmpfs
  // counts against --memory on Linux, so both need real headroom above
  // that. Measured: ~192m/176m OOM-kills the link step on a net/http
  // program; 256m/200m at 1 CPU runs the same program in ~5-6.5s.
  go: { timeoutMs: 15_000, memory: "256m", cpus: "1", pids: "128", tmpfs: "rw,exec,size=200m" },
  // Unlike Go, memory stays at the default 128m - measured fine even for a
  // threads+HashMap+format! snippet. Only CPU needs raising: the same
  // snippet took ~12s at 0.5 CPU vs ~6-7s at 1 CPU (monomorphization and
  // codegen for generics are CPU-bound, same shape as the other compiled
  // languages above).
  rust: { timeoutMs: 15_000, memory: "128m", cpus: "1", pids: "64", tmpfs: "rw,exec,size=64m" },
  // Swift (suspended, see EXTRA_FILES comment above) was the slowest of the
  // compiled languages here: a program that `import Foundation`s (common -
  // JSON, dates) took ~13s at the default 0.5 CPU / 128m, down to ~6-7s at
  // 1 CPU / 256m. Bare-stdlib programs are much quicker (~4-5s) but there's
  // no way to tell which a given snippet needs ahead of time, so it would
  // need the larger budget on every run:
  // swift: { timeoutMs: 15_000, memory: "256m", cpus: "1", pids: "128", tmpfs: "rw,exec,size=128m" },
  // Kotlin (suspended, see EXTRA_FILES comment above): the highest budget
  // of any language here by a wide margin, and still only just enough - see
  // the KOTLIN_RUN_SCRIPT comment for the measurements behind these numbers.
  // 768m/2cpu was the measured floor before the run either OOM-kills (below
  // ~640m) or the ~20-30s typical case blows well past a tighter timeout.
  // kotlin: { timeoutMs: 40_000, memory: "768m", cpus: "2", pids: "256", tmpfs: "rw,exec,size=128m" },
};

const MAX_OUTPUT_BYTES = 100_000;

export async function executeCode(
  language: SupportedLanguage,
  code: string
): Promise<ExecuteResult> {
  const runId = crypto.randomUUID();
  const dir = await mkdtemp(path.join(tmpdir(), "sandbox-"));
  const fileName = FILE_NAMES[language];

  try {
    const files = { ...EXTRA_FILES[language], [fileName]: code };
    await chmod(dir, 0o755);
    for (const [name, contents] of Object.entries(files)) {
      await writeFile(path.join(dir, name), contents, "utf8");
      await chmod(path.join(dir, name), 0o644);
    }
    return await runInContainer(language, dir, `sandbox-${runId}`);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

function runInContainer(
  language: SupportedLanguage,
  hostDir: string,
  containerName: string
): Promise<ExecuteResult> {
  const limits = LIMITS[language] ?? DEFAULT_LIMITS;
  const args = [
    "run",
    "--rm",
    "--name",
    containerName,
    "--network",
    "none",
    `--memory=${limits.memory}`,
    `--memory-swap=${limits.memory}`,
    `--cpus=${limits.cpus}`,
    `--pids-limit=${limits.pids}`,
    "--cap-drop",
    "ALL",
    "--security-opt",
    "no-new-privileges",
    "--read-only",
    "--tmpfs",
    `/tmp:${limits.tmpfs ?? DEFAULT_TMPFS}`,
    "-v",
    `${hostDir}:/code:ro`,
    "-w",
    "/code",
    IMAGES[language],
    ...RUN_COMMAND[language],
  ];

  return new Promise((resolve, reject) => {
    const startedAt = Date.now();
    const child = spawn("docker", args);
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    let settled = false;

    const timer = setTimeout(() => {
      timedOut = true;
      // The `docker run` client process may not be the container's PID 1, so also
      // explicitly remove the container by name to guarantee it actually stops.
      // `rm -f` (not `kill`): under load, a container can still be in the
      // "Created" state when the timeout fires - it was never actually
      // started - and `docker kill` only works on a running container,
      // silently no-op-ing and leaving it orphaned. `rm -f` works regardless
      // of container state (stops it first if running, then removes it).
      spawn("docker", ["rm", "-f", containerName]);
      child.kill("SIGKILL");
    }, limits.timeoutMs);

    child.stdout.on("data", (chunk: Buffer) => {
      if (stdout.length < MAX_OUTPUT_BYTES) stdout += chunk.toString("utf8");
    });
    child.stderr.on("data", (chunk: Buffer) => {
      if (stderr.length < MAX_OUTPUT_BYTES) stderr += chunk.toString("utf8");
    });

    child.on("error", (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(err);
    });

    child.on("close", (exitCode, signal) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({
        stdout: stdout.slice(0, MAX_OUTPUT_BYTES),
        stderr: stderr.slice(0, MAX_OUTPUT_BYTES),
        exitCode,
        signal,
        timedOut,
        durationMs: Date.now() - startedAt,
      });
    });
  });
}
