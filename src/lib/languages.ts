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
