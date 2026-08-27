/**
 * Display identity used for presence (cursor labels, colors). Signed-in users
 * (GitHub OAuth, Milestone 4) get a stable identity derived from their account
 * — same name and color every session. Anonymous users get a random one,
 * regenerated on every page load.
 */

const COLORS = [
  "#e63946",
  "#f4a261",
  "#2a9d8f",
  "#457b9d",
  "#8338ec",
  "#ff006e",
  "#3a86ff",
  "#06d6a0",
  "#fb5607",
  "#a663cc",
];

const ADJECTIVES = [
  "Swift",
  "Clever",
  "Bold",
  "Gentle",
  "Bright",
  "Quiet",
  "Sunny",
  "Brave",
  "Calm",
  "Witty",
];

const ANIMALS = [
  "Fox",
  "Otter",
  "Falcon",
  "Panda",
  "Wolf",
  "Heron",
  "Lynx",
  "Robin",
  "Badger",
  "Hawk",
];

export type UserIdentity = {
  name: string;
  color: string;
};

function pick<T>(items: readonly T[]): T {
  return items[Math.floor(Math.random() * items.length)];
}

export function generateUserIdentity(): UserIdentity {
  return {
    name: `${pick(ADJECTIVES)} ${pick(ANIMALS)}`,
    color: pick(COLORS),
  };
}

// Deterministic color for a signed-in user, so the same account gets the
// same color across sessions/reloads instead of a new random one each time.
export function colorForSeed(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) | 0;
  }
  return COLORS[Math.abs(hash) % COLORS.length];
}
