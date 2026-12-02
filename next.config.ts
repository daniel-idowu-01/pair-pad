import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  turbopack: {
    resolveAlias: {
      // y-monaco imports a deep monaco-editor path the package's exports map blocks; alias it to the allowed one.
      "monaco-editor/esm/vs/editor/editor.api.js": "monaco-editor/editor/editor.api.js",
    },
  },
};

export default nextConfig;
