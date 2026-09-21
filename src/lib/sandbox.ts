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
};

const IMAGES: Record<SupportedLanguage, string> = {
  javascript: "node:20-alpine",
  python: "python:3.12-alpine",
  // Node 22.7+ can strip/transform types natively, so TypeScript runs from a
  // stock image with no compiler baked in (the container has no network, so
  // `npx tsx` isn't an option).
  typescript: "node:22-alpine",
  java: "eclipse-temurin:21-jdk-alpine",
};

const FILE_NAMES: Record<SupportedLanguage, string> = {
  javascript: "main.js",
  python: "main.py",
  typescript: "main.ts",
  // Any name works: single-file source launch doesn't tie the file to the
  // public class, so users can name their class whatever they like.
  java: "Main.java",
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
};

type Limits = { timeoutMs: number; memory: string; cpus: string; pids: string };

const DEFAULT_LIMITS: Limits = { timeoutMs: 5_000, memory: "128m", cpus: "0.5", pids: "64" };

// The JVM compiles the source in-process before running it, and that's
// CPU-bound: measured on Docker Desktop, hello-world took ~15s at 0.5 CPU
// but ~4-7s at 1 CPU (plus ~2s of Docker's own start-up). Hence the larger
// CPU share and timeout; memory/PIDs are raised for javac and JVM threads.
const LIMITS: Partial<Record<SupportedLanguage, Limits>> = {
  java: { timeoutMs: 15_000, memory: "256m", cpus: "1", pids: "128" },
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
    await writeFile(path.join(dir, fileName), code, "utf8");
    await chmod(dir, 0o755);
    await chmod(path.join(dir, fileName), 0o644);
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
    "/tmp:rw,size=16m",
    "-v",
    `${hostDir}:/code:ro`,
    "-w",
    "/code",
    IMAGES[language],
    ...RUN_COMMAND[language],
  ];

  return new Promise((resolve, reject) => {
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
      });
    });
  });
}
