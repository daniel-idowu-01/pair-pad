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
  durationMs: number;
};

const IMAGES: Record<SupportedLanguage, string> = {
  javascript: "node:20-alpine",
  python: "python:3.12-alpine",
  typescript: "node:22-alpine",
  java: "eclipse-temurin:21-jdk-alpine",
  csharp: "mcr.microsoft.com/dotnet/sdk:10.0-alpine",
  cpp: "gcc:14",
  c: "gcc:14",
  go: "pair-pad-go-sandbox:1.23-alpine",
  rust: "rust:1-alpine",
  ruby: "ruby:3.3-alpine",
  php: "php:8.3-cli-alpine",
};

const FILE_NAMES: Record<SupportedLanguage, string> = {
  javascript: "main.js",
  python: "main.py",
  typescript: "main.ts",
  java: "Main.java",
  csharp: "Main.cs",
  cpp: "main.cpp",
  c: "main.c",
  go: "main.go",
  rust: "main.rs",
  ruby: "main.rb",
  php: "main.php",
};

// Compiles with Roslyn directly: `dotnet run` needs NuGet (no network here) and a writable home.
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

const CPP_RUN_SCRIPT = `set -e
g++ -std=c++20 -O2 -pipe -pthread main.cpp -o /tmp/main
exec /tmp/main
`;

// gcc, unlike g++, needs -lm to link libm.
const C_RUN_SCRIPT = `set -e
gcc -O2 -pipe -pthread main.c -o /tmp/main -lm
exec /tmp/main
`;

// go build + exec, not go run, which hides the program's real exit code.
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

const EXTRA_FILES: Partial<Record<SupportedLanguage, Record<string, string>>> = {
  csharp: { "run.sh": CSHARP_RUN_SCRIPT },
  cpp: { "run.sh": CPP_RUN_SCRIPT },
  c: { "run.sh": C_RUN_SCRIPT },
  go: { "run.sh": GO_RUN_SCRIPT },
  rust: { "run.sh": RUST_RUN_SCRIPT },
};

const RUN_COMMAND: Record<SupportedLanguage, string[]> = {
  javascript: ["node", "main.js"],
  python: ["python", "main.py"],
  // transform-types, not strip-types, so enums and namespaces work; types are erased unchecked.
  typescript: ["node", "--experimental-transform-types", "--no-warnings", "main.ts"],
  java: ["java", "-XX:+UseSerialGC", "-XX:TieredStopAtLevel=1", "Main.java"],
  csharp: ["sh", "run.sh"],
  cpp: ["sh", "run.sh"],
  c: ["sh", "run.sh"],
  go: ["sh", "run.sh"],
  rust: ["sh", "run.sh"],
  ruby: ["ruby", "main.rb"],
  // Send PHP warnings to stderr instead of mixing them into stdout.
  php: ["php", "-d", "display_errors=stderr", "main.php"],
};

type Limits = {
  timeoutMs: number;
  memory: string;
  cpus: string;
  pids: string;
  // tmpfs is noexec by default; languages that run a compiled binary from /tmp need exec.
  tmpfs?: string;
};

const DEFAULT_TMPFS = "rw,size=16m";

const DEFAULT_LIMITS: Limits = { timeoutMs: 5_000, memory: "128m", cpus: "0.5", pids: "64" };

const LIMITS: Partial<Record<SupportedLanguage, Limits>> = {
  java: { timeoutMs: 15_000, memory: "256m", cpus: "1", pids: "128" },
  csharp: { timeoutMs: 15_000, memory: "256m", cpus: "1", pids: "128" },
  cpp: { timeoutMs: 15_000, memory: "256m", cpus: "1", pids: "128", tmpfs: "rw,exec,size=64m" },
  c: { ...DEFAULT_LIMITS, tmpfs: "rw,exec,size=64m" },
  // The warmed GOCACHE (~143MB) is copied into tmpfs and counts against --memory.
  go: { timeoutMs: 15_000, memory: "256m", cpus: "1", pids: "128", tmpfs: "rw,exec,size=200m" },
  rust: { timeoutMs: 15_000, memory: "128m", cpus: "1", pids: "64", tmpfs: "rw,exec,size=64m" },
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
      // The docker client may not be the container's PID 1, so remove the container by name to be sure it stops.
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
