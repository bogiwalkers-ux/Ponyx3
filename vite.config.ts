import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import path from "path";
import { defineConfig } from "vite";

const host = process.env.TAURI_DEV_HOST;

export default defineConfig(() => {
  return {
    base: process.env.VITE_BASE_PATH ?? "/",
    plugins: [
      // Sandpack's worker/preview runtime can replace the React Refresh globals.
      // This hook-only bridge has no JSX, so keep it out of Fast Refresh to
      // prevent a later lazy import from throwing "can't detect preamble".
      react({ exclude: /SandpackBridge\.tsx$/ }),
      tailwindcss(),
    ],
    resolve: {
      alias: {
        "@": path.resolve(__dirname, "./src"),
      },
    },
    build: {
      chunkSizeWarningLimit: 1200,
      rollupOptions: {
        output: {
          manualChunks(id) {
            if (!id.includes("node_modules")) return undefined;
            if (id.includes("@codesandbox/sandpack")) return "sandpack";
            if (id.includes("esbuild-wasm") || id.includes("/parse5/") || id.includes("/entities/")) return undefined;
            if (id.includes("@ai-sdk") || id.includes("/ai/")) return "ai-sdk";
            if (id.includes("jszip") || id.includes("file-saver")) return "archive";
            if (id.includes("@tauri-apps")) return "tauri";
            // CodeMirror is only used by the broken-state fallback editor (lazy
            // loaded). Let it ride in that dynamic chunk instead of the upfront
            // vendor chunk, so normal loads don't pay for it.
            if (id.includes("@codemirror") || id.includes("@lezer")) return undefined;
            return "vendor";
          },
        },
      },
    },
    // Vite dev proxy: browser requests stay same-origin, while Vite forwards
    // them to Vercel AI Gateway and preserves the Authorization header.
    // This applies to local Vite development, not static production hosting.
    server: {
      port: 8080,
      strictPort: false,
      host: host || "0.0.0.0",
      allowedHosts: [".free.pinggy.net", ".run.pinggy-free.link"],
      proxy: {
        "/api/vercel-gateway": {
          target: "https://ai-gateway.vercel.sh",
          changeOrigin: true,
          secure: true,
          rewrite: (requestPath) => requestPath.replace(/^\/api\/vercel-gateway/, ""),
        },
      },
      hmr: host
        ? {
            protocol: "ws",
            host,
            port: 8080,
          }
        : undefined,
      watch: {
        ignored: ["**/src-tauri/**"],
      },
    },
    envPrefix: ["VITE_", "TAURI_ENV_*"],
  };
});
