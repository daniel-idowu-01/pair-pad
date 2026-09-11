/**
 * Languages the sandbox can actually execute. Split out from sandbox.ts
 * because that module imports Node built-ins (node:child_process, node:fs,
 * ...) at module scope - fine for server-only code, but importing it from a
 * "use client" component (as src/app/room/[roomId]/page.tsx needs to, for
 * this exact list) pulls those Node built-ins into the browser bundle and
 * crashes Turbopack ("chunking context does not support external modules").
 * This file has no such imports, so it's safe on both sides.
 */
export const SUPPORTED_LANGUAGES = ["javascript", "python"] as const;
export type SupportedLanguage = (typeof SUPPORTED_LANGUAGES)[number];

// Broader than SUPPORTED_LANGUAGES on purpose: this list drives the editor's
// syntax highlighting (room page) and the language grid (landing page), both
// of which Monaco supports natively for all of these. Execution stays
// restricted to SUPPORTED_LANGUAGES - the server enforces that allow-list
// independently (src/app/api/execute/route.ts), so widening this list can't
// widen what's actually runnable.
export const DISPLAY_LANGUAGES = [
  { id: "javascript", label: "JavaScript" },
  { id: "typescript", label: "TypeScript" },
  { id: "python", label: "Python" },
  { id: "java", label: "Java" },
  { id: "csharp", label: "C#" },
  { id: "cpp", label: "C++" },
  { id: "c", label: "C" },
  { id: "go", label: "Go" },
  { id: "rust", label: "Rust" },
  { id: "ruby", label: "Ruby" },
  { id: "php", label: "PHP" },
  { id: "swift", label: "Swift" },
  { id: "kotlin", label: "Kotlin" },
  { id: "sql", label: "SQL" },
  { id: "shell", label: "Shell" },
  { id: "html", label: "HTML" },
  { id: "css", label: "CSS" },
  { id: "json", label: "JSON" },
  { id: "yaml", label: "YAML" },
  { id: "markdown", label: "Markdown" },
] as const;
export type DisplayLanguage = (typeof DISPLAY_LANGUAGES)[number]["id"];

export function isExecutable(language: string): language is SupportedLanguage {
  return (SUPPORTED_LANGUAGES as readonly string[]).includes(language);
}
