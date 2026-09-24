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
  // Wall-clock time of the whole `docker run` invocation, including
  // container start-up and any compile step - not just the user's program.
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
  // Built locally, not pulled - see deploy/go-sandbox/Dockerfile for why
  // (a pre-warmed Go build cache baked in at build time).
  go: "pair-pad-go-sandbox:1.23-alpine",
  // Official image - unlike Go, rustc needs no writable cache to compile a
  // single stdlib-only file, so no custom build is needed here.
  rust: "rust:1-alpine",
  ruby: "ruby:3.3-alpine",
  php: "php:8.3-cli-alpine",
  // swift/kotlin: suspended, see languages.ts SUPPORTED_LANGUAGES comment.
  // swift: "swift:5.10-jammy",
  // kotlin: "pair-pad-kotlin-sandbox:2.0.21", - see deploy/kotlin-sandbox/Dockerfile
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
  // swift: "main.swift",
  // kotlin: "main.kt",
};

// `dotnet run Main.cs` isn't usable here: it restores from NuGet (no network
// in the sandbox) and wants a writable home directory. Calling the SDK's
// Roslyn compiler directly skips both.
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

// Compiled to /tmp (the exec tmpfs in LIMITS below) then run directly.
const CPP_RUN_SCRIPT = `set -e
g++ -std=c++20 -O2 -pipe -pthread main.cpp -o /tmp/main
exec /tmp/main
`;

// -lm is needed here (g++ links libm on its own, gcc doesn't) - without it,
// pow()/sqrt() on run-time values fail to link.
const C_RUN_SCRIPT = `set -e
gcc -O2 -pipe -pthread main.c -o /tmp/main -lm
exec /tmp/main
`;

// `go build` + exec, not `go run`: the latter always exits 1 on failure and
// prints "exit status N" as text instead of propagating the real exit code
// or signal. GOCACHE needs to be writable - see deploy/go-sandbox/Dockerfile
// for the pre-warmed cache this copies in.
const GO_RUN_SCRIPT = `set -e
export GOCACHE=/tmp/gocache GOPATH=/tmp/gopath GOPROXY=off GO111MODULE=off GOFLAGS=-mod=mod
cp -r /opt/gocache-warm "$GOCACHE"
go build -o /tmp/main main.go
exec /tmp/main
`;

const RUST_RUN_SCRIPT = `set -e
rustc -O main.rs -o /tmp/main
exec /tmp/main
`;

// Swift/Kotlin: suspended, see SUPPORTED_LANGUAGES in languages.ts. Kept
// commented out rather than deleted - both are working implementations.
//
// Swift needs HOME=/tmp (swiftc's module cache needs somewhere writable)
// and `1>&2` on the compile step (swiftc leaks a stray "error: fatalError"
// line onto stdout on any compile failure otherwise). SWIFT_BACKTRACE=no
// suppresses a ~40-line raw-address dump on runtime crashes.
//
// const SWIFT_RUN_SCRIPT = `set -e
// export HOME=/tmp SWIFT_BACKTRACE=enable=no
// (swiftc -O main.swift -o /tmp/main 1>&2)
// exec /tmp/main
// `;
//
// Kotlin: kotlinc's own JVM pays a large, largely fixed per-invocation
// startup cost that dwarfs compiling the user's code - even a trivial
// program takes ~18-24s best case after tuning (SerialGC, no tiered JIT,
// 2 CPUs), well past every other language here. See languages.ts for the
// full tradeoff.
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

// The JVM/Roslyn compile in-process before running, which is CPU-bound -
// hence the larger CPU share and timeout for java/csharp.
const LIMITS: Partial<Record<SupportedLanguage, Limits>> = {
  java: { timeoutMs: 15_000, memory: "256m", cpus: "1", pids: "128" },
  csharp: { timeoutMs: 15_000, memory: "256m", cpus: "1", pids: "128" },
  cpp: { timeoutMs: 15_000, memory: "256m", cpus: "1", pids: "128", tmpfs: "rw,exec,size=64m" },
  // gcc/g++ need the exec tmpfs to run their compiled binary; C stays at the
  // default memory/CPU since compiling it is much cheaper than C++.
  c: { ...DEFAULT_LIMITS, tmpfs: "rw,exec,size=64m" },
  // The warmed GOCACHE (~143MB) is copied into tmpfs fresh every run and
  // counts against --memory, hence the larger budget here.
  go: { timeoutMs: 15_000, memory: "256m", cpus: "1", pids: "128", tmpfs: "rw,exec,size=200m" },
  rust: { timeoutMs: 15_000, memory: "128m", cpus: "1", pids: "64", tmpfs: "rw,exec,size=64m" },
  // Swift/Kotlin: suspended, see EXTRA_FILES comment above for why.
  // swift: { timeoutMs: 15_000, memory: "256m", cpus: "1", pids: "128", tmpfs: "rw,exec,size=128m" },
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
