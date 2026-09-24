/**
 * Split out from sandbox.ts because that module imports Node built-ins at
 * module scope - fine server-side, but importing it from a client
 * component crashes Turbopack. This file has no such imports.
 */
// Swift and Kotlin are deliberately left out for now - both have working
// implementations commented-out in sandbox.ts (Swift: image is ~2.6GB, more
// VPS disk than is free; Kotlin: kotlinc has a ~20-30s cold-start cost per
// run). Reactivate by adding the id back here and uncommenting sandbox.ts.
export const SUPPORTED_LANGUAGES = ["javascript", "python", "typescript", "java", "csharp", "cpp", "c", "go", "rust", "ruby", "php"] as const;
export type SupportedLanguage = (typeof SUPPORTED_LANGUAGES)[number];

// Executable languages that need an active Pro plan to run. Enforced
// server-side in src/app/api/execute/route.ts; the room UI only mirrors it.
export const PRO_LANGUAGES: readonly SupportedLanguage[] = ["typescript", "java", "csharp", "cpp", "c", "go", "rust", "ruby", "php"];

export function isProLanguage(language: string): boolean {
  return (PRO_LANGUAGES as readonly string[]).includes(language);
}

// Broader than SUPPORTED_LANGUAGES on purpose - drives syntax highlighting
// only. Execution stays restricted to SUPPORTED_LANGUAGES, enforced
// server-side (src/app/api/execute/route.ts).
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
  // HTML and CSS are one entry: they're written together (a page plus its
  // <style>), and Monaco's html mode already highlights the embedded CSS.
  { id: "html", label: "HTML/CSS" },
] as const;
export type DisplayLanguage = (typeof DISPLAY_LANGUAGES)[number]["id"];

// Languages that used to be selectable, mapped to where a room still holding
// one should land. The language lives in each room's persisted Yjs state, so
// an old room can carry an id that's no longer in DISPLAY_LANGUAGES.
const LEGACY_LANGUAGES: Record<string, DisplayLanguage> = {
  css: "html", // merged into "HTML/CSS"
};

// Reads a language id from untrusted/persisted state. Returns null when it
// isn't (or no longer is) a known language, so the caller picks the fallback.
export function normalizeLanguage(value: unknown): DisplayLanguage | null {
  if (typeof value !== "string") return null;
  if (DISPLAY_LANGUAGES.some((lang) => lang.id === value)) return value as DisplayLanguage;
  return LEGACY_LANGUAGES[value] ?? null;
}

export function isExecutable(language: string): language is SupportedLanguage {
  return (SUPPORTED_LANGUAGES as readonly string[]).includes(language);
}

// Languages that render live in a sandboxed iframe (see htmlPreview.ts)
// instead of running server-side - free for everyone, since it costs the
// server nothing. Disjoint from SUPPORTED_LANGUAGES.
export const LIVE_PREVIEW_LANGUAGES: readonly DisplayLanguage[] = ["html"];

export function isLivePreviewLanguage(language: string): boolean {
  return (LIVE_PREVIEW_LANGUAGES as readonly string[]).includes(language);
}

// Seeded into a new room, and swapped in on language change only if the
// editor still holds the previous default (see handleLanguageChange).
const DEFAULT_CODE: Record<DisplayLanguage, string> = {
  javascript: `console.log("Hello from JavaScript!");`,
  typescript: `const message: string = "Hello from TypeScript!";\nconsole.log(message);`,
  python: `print("Hello from Python!")`,
  java: `public class Main {\n    public static void main(String[] args) {\n        System.out.println("Hello from Java!");\n    }\n}`,
  csharp: `using System;\n\nclass Program {\n    static void Main() {\n        Console.WriteLine("Hello from C#!");\n    }\n}`,
  cpp: `#include <iostream>\n\nint main() {\n    std::cout << "Hello from C++!" << std::endl;\n    return 0;\n}`,
  c: `#include <stdio.h>\n\nint main() {\n    printf("Hello from C!\\n");\n    return 0;\n}`,
  go: `package main\n\nimport "fmt"\n\nfunc main() {\n    fmt.Println("Hello from Go!")\n}`,
  rust: `fn main() {\n    println!("Hello from Rust!");\n}`,
  ruby: `puts "Hello from Ruby!"`,
  php: `<?php\n\necho "Hello from PHP!";`,
  swift: `print("Hello from Swift!")`,
  kotlin: `fun main() {\n    println("Hello from Kotlin!")\n}`,
  html: `<!DOCTYPE html>\n<html>\n  <head>\n    <style>\n      body {\n        background-color: #222;\n        color: #fff;\n        font-family: sans-serif;\n      }\n    </style>\n  </head>\n  <body>\n    <h1>Hello from HTML/CSS!</h1>\n    <button id="btn">Click me</button>\n    <script>\n      document.getElementById("btn").addEventListener("click", () => {\n        document.querySelector("h1").textContent = "Hello from JavaScript!";\n      });\n    </script>\n  </body>\n</html>`,
};

export function defaultCodeFor(language: DisplayLanguage): string {
  return DEFAULT_CODE[language];
}
