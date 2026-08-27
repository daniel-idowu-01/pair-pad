/**
 * Display identity used for presence (cursor labels, colors). Both signed-in
 * and anonymous users get an identity *deterministically* derived from a seed
 * string, rather than Math.random() directly - a component that renders its
 * own identity into the DOM (the active-user chip list) needs the same value
 * on the server render and the client hydration render, or React's hydration
 * check fails. Signed-in users seed from their account (stable across
 * sessions); anonymous users seed from React's useId() (stable for one page
 * load's server/client pair, effectively random from one page load to the
 * next).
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

function hashString(seed: string): number {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) | 0;
  }
  return Math.abs(hash);
}

// Deterministic color for a signed-in user, so the same account gets the
// same color across sessions/reloads instead of a new random one each time.
export function colorForSeed(seed: string): string {
  return COLORS[hashString(seed) % COLORS.length];
}

export function identityFromSeed(seed: string): UserIdentity {
  const hash = hashString(seed);
  return {
    name: `${ADJECTIVES[hash % ADJECTIVES.length]} ${ANIMALS[Math.floor(hash / ADJECTIVES.length) % ANIMALS.length]}`,
    color: COLORS[hash % COLORS.length],
  };
}
