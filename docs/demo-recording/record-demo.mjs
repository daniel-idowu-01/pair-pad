import { chromium } from "playwright-core";
import { execFileSync } from "node:child_process";
import path from "node:path";

const ROOM_ID = process.env.DEMO_ROOM_ID ?? `demo-${Date.now()}`;
const BASE_URL = `http://localhost:3000/room/${ROOM_ID}`;
const URL_A = `${BASE_URL}?name=${encodeURIComponent("Chidi Okafor")}`;
const URL_B = `${BASE_URL}?name=${encodeURIComponent("Folake Adeyemi")}`;
const FOREGROUND_SCRIPT = path.join(import.meta.dirname, "foreground-window.ps1");

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function foreground(matchArg) {
  execFileSync("powershell", [
    "-ExecutionPolicy",
    "Bypass",
    "-File",
    FOREGROUND_SCRIPT,
    "-MatchArg",
    matchArg,
  ]);
}

const contextA = await chromium.launchPersistentContext(
  path.join(process.env.TEMP ?? process.env.TMPDIR ?? ".", "pair-pad-demo-profile-a"),
  {
    headless: false,
    args: ["--window-position=0,0", "--window-size=960,1000", "--disable-infobars"],
    viewport: null,
  }
);
const contextB = await chromium.launchPersistentContext(
  path.join(process.env.TEMP ?? process.env.TMPDIR ?? ".", "pair-pad-demo-profile-b"),
  {
    headless: false,
    args: ["--window-position=960,0", "--window-size=960,1000", "--disable-infobars"],
    viewport: null,
  }
);

const pageA = contextA.pages()[0] ?? (await contextA.newPage());
const pageB = contextB.pages()[0] ?? (await contextB.newPage());

console.log("Navigating both windows to the room...");
await pageA.goto(URL_A, { waitUntil: "load" });
await pageA.waitForSelector(".monaco-editor", { timeout: 30000 });
await pageB.goto(URL_B, { waitUntil: "load" });
await pageB.waitForSelector(".monaco-editor", { timeout: 30000 });
await sleep(1500);

console.log("Foregrounding both windows...");
foreground("--window-position=0,0");
await sleep(300);
foreground("--window-position=960,0");
await sleep(300);
foreground("--window-position=0,0");

console.log("READY_FOR_RECORDING");
await sleep(1500);

await sleep(3000);

await pageA.click(".monaco-editor");
await pageA.keyboard.press("Control+End");
await pageA.keyboard.press("Enter");
await pageA.keyboard.type('console.log("synced live across two tabs!");', { delay: 55 });
await sleep(4500);

await pageB.click(".monaco-editor");
await pageB.keyboard.press("Control+Home");
await sleep(4000);

await pageA.click("text=Run");
await pageA.waitForSelector("text=exit code:", { timeout: 15000 });
await sleep(6000);

await pageB.selectOption("select", "python");
await sleep(2500);
await pageB.click(".monaco-editor");
await pageB.keyboard.press("Control+A");
await pageB.keyboard.type('print("Hello from the shared room!")', { delay: 55 });
await sleep(2500);

await pageB.click("text=Run");
await pageB.waitForSelector("text=exit code:", { timeout: 15000 });
await sleep(6000);

await pageA.click('[class*="copyButton"]');
await sleep(4000);

console.log("Choreography complete.");
await sleep(2000);

await contextA.close();
await contextB.close();
