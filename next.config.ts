import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  turbopack: {
    resolveAlias: {
      // y-monaco imports the pre-`exports`-field deep path from monaco-editor
      // (`esm/vs/editor/editor.api.js`), which the version @monaco-editor/react
      // pulls in blocks via its package.json "exports" map. Redirect to the
      // equivalent path that map does allow.
      "monaco-editor/esm/vs/editor/editor.api.js": "monaco-editor/editor/editor.api.js",
    },
  },
  allowedDevOrigins: ["192.168.18.6"],
};

export default nextConfig;
