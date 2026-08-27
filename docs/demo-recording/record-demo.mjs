/**
 * Drives two real browser windows side by side through a scripted tour of
 * the app, for recording a demo video. Doesn't touch the video itself -
 * pair this with a screen recorder (ffmpeg's gdigrab on Windows is what
 * produced docs/demo.mp4; see the command in this file's header comment
 * below) running for the duration of the script.
 *
 * Requires: `npm install playwright-core` somewhere on the require path (or
 * run from a directory that has it), the app running locally
 * (`npm run dev:all`), and - since this positions/foregrounds real OS
 * windows - an actual Windows desktop session, not headless CI.
 *
 * Usage:
 *   node record-demo.mjs
 *
 * To actually record while this runs (Windows, from repo root):
 *   ffmpeg -y -f gdigrab -framerate 15 -offset_x 0 -offset_y 0 \
 *     -video_size 1920x1000 -t 90 -i desktop \
 *     -c:v libx264 -pix_fmt yuv420p -preset veryfast -crf 20 raw.mp4
 * ...started a second or two before this script, then trim the result to
 * cut dead time at the start/end (windows opening, closing):
 *   ffmpeg -y -i raw.mp4 -ss <start> -to <end> -c:v libx264 \
 *     -preset veryfast -crf 20 -pix_fmt yuv420p -an demo.mp4
 */

import { chromium } from "playwright-core";
import { execFileSync } from "node:child_process";
import path from "node:path";

const ROOM_ID = process.env.DEMO_ROOM_ID ?? `demo-${Date.now()}`;
const BASE_URL = `http://localhost:3000/room/${ROOM_ID}`;
// ?name=... (see src/app/room/[roomId]/page.tsx) forces each window's
// display name instead of a random one, so the presence chips/cursor labels
// in the recording read as real people rather than "Swift Fox".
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

// launchPersistentContext, not chromium.launch() + newPage(): the latter can
// open the new page in a second, unpositioned window while the window
// actually sized/positioned via the launch args sits untouched on
// about:blank - a real Playwright/Chromium quirk, not a typo. A persistent
// context's first page reliably is the one visible in its launched window.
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

// Let both settle and fully sync before the "recorded" beats begin - also
// gives a beat to see the connection dot and the two-person user list.
await sleep(3000);

// Beat 1: type in A, let it appear live in B.
await pageA.click(".monaco-editor");
await pageA.keyboard.press("Control+End");
await pageA.keyboard.press("Enter");
await pageA.keyboard.type('console.log("synced live across two tabs!");', { delay: 55 });
await sleep(4500);

// Beat 2: move the cursor in B so its presence label is visible in A.
await pageB.click(".monaco-editor");
await pageB.keyboard.press("Control+Home");
await sleep(4000);

// Beat 3: run the code from A, watch shared output land in both.
await pageA.click("text=Run");
await pageA.waitForSelector("text=exit code:", { timeout: 15000 });
await sleep(6000);

// Beat 4: switch language from B - everyone's dropdown + highlighting follows.
await pageB.selectOption("select", "python");
await sleep(2500);
await pageB.click(".monaco-editor");
await pageB.keyboard.press("Control+A");
await pageB.keyboard.type('print("Hello from the shared room!")', { delay: 55 });
await sleep(2500);

// Beat 5: run the Python from B this time.
await pageB.click("text=Run");
await pageB.waitForSelector("text=exit code:", { timeout: 15000 });
await sleep(6000);

// Beat 6: copy the room link.
await pageA.click('[class*="copyButton"]');
await sleep(4000);

console.log("Choreography complete.");
await sleep(2000);

await contextA.close();
await contextB.close();
