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

// A small "hello world" per language, seeded into a brand-new room and
// swapped in when the room page (see handleLanguageChange there) detects
// the editor still holds a previous language's untouched default - never
// overwrites anything a person has actually typed.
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
  sql: `SELECT 'Hello from SQL!' AS greeting;`,
  shell: `echo "Hello from Shell!"`,
  html: `<!DOCTYPE html>\n<html>\n  <body>\n    <h1>Hello from HTML!</h1>\n  </body>\n</html>`,
  css: `/* Hello from CSS! */\nbody {\n  background-color: #222;\n  color: #fff;\n}`,
  json: `{\n  "message": "Hello from JSON!"\n}`,
  yaml: `message: Hello from YAML!`,
  markdown: `# Hello from Markdown!`,
};

export function defaultCodeFor(language: DisplayLanguage): string {
  return DEFAULT_CODE[language];
}
