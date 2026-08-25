/**
 * Ephemeral, per-tab display identity used for presence (cursor labels, colors).
 * Regenerated on every page load — there's no real user identity to attach to
 * until GitHub OAuth lands in Milestone 4.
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
