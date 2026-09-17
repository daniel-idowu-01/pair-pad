// PM2 process definitions for both production services (web app + collab
// server). Env vars are loaded here manually rather than via PM2's env_file
// option, since that support varies by PM2 version - this works the same
// everywhere. `next start` also auto-loads .env.production/.env on its own
// (Next.js's built-in env file support), so this mainly exists to get
// PORT/MONGODB_URI/etc. into server/collab-server.mjs, which is a plain node
// script with no such loader of its own.
const fs = require("node:fs");
const path = require("node:path");

function loadEnvFile(file) {
  const env = {};
  if (!fs.existsSync(file)) return env;
  for (const line of fs.readFileSync(file, "utf8").split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq === -1) continue;
    const key = trimmed.slice(0, eq).trim();
    let value = trimmed.slice(eq + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    env[key] = value;
  }
  return env;
}

// Prefer .env.production (setup-server.sh's convention); fall back to a
// plain .env if that's what's actually on this server.
const ENV_CANDIDATES = [".env.production", ".env"];
const envFile = ENV_CANDIDATES.map((name) => path.join(__dirname, name)).find(fs.existsSync);
if (!envFile) {
  console.warn(`WARNING: neither ${ENV_CANDIDATES.join(" nor ")} found in ${__dirname}`);
}

const sharedEnv = {
  NODE_ENV: "production",
  ...(envFile ? loadEnvFile(envFile) : {}),
};

module.exports = {
  apps: [
    {
      name: "pair-pad-web",
      cwd: __dirname,
      script: "npm",
      args: "run start",
      env: sharedEnv,
    },
    {
      name: "pair-pad-ws",
      cwd: __dirname,
      script: "server/collab-server.mjs",
      env: sharedEnv,
    },
  ],
};
