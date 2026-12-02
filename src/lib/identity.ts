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
