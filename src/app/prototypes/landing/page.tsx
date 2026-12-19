import Harness from "./Harness";

const VARIANT_COUNT = 3;

// Read ?v= on the server so the chosen variant is in the first HTML, not only after hydration.
export default async function LandingPrototypes({ searchParams }: PageProps<"/prototypes/landing">) {
  const { v } = await searchParams;
  const n = parseInt(Array.isArray(v) ? v[0] : (v ?? ""), 10);
  return <Harness initial={n >= 1 && n <= VARIANT_COUNT ? n - 1 : 0} />;
}
