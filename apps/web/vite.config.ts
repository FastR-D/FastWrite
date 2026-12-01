import { defineConfig, type Plugin } from "vite";
import UnoCSS from "unocss/vite";
import react from "@vitejs/plugin-react";
import wasm from "vite-plugin-wasm";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { gzip } from "node:zlib";

const gzipAsset = promisify(gzip);

function precompressAssets(): Plugin {
  return {
    name: "fastwrite-precompress-assets",
    async writeBundle({ dir }, bundle) {
      if (!dir) return;
      await Promise.all(Object.keys(bundle).filter(name => /^assets\/.*\.(?:m?js|css)$/.test(name)).map(async name => {
        const path = join(dir, name);
        const original = await readFile(path);
        if (original.length < 1024) return;
        const compressed = await gzipAsset(original);
        if (compressed.length < original.length) await writeFile(`${path}.gz`, compressed);
      }));
    }
  };
}

function siglumStaticHeaders(): Plugin {
  return {
    name: "fastwrite-siglum-static-headers",
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        if (request.url && (/^\/bundles\//.test(request.url) || /^\/(?:busytex\.wasm|worker\.js)(?:\?|$)/.test(request.url))) {
          response.setHeader("Cache-Control", "public, max-age=3600");
        }
        if (request.url?.startsWith("/bundles/") && request.url.endsWith(".data.gz")) {
          response.setHeader("Content-Type", "application/octet-stream");
          response.setHeader("Content-Encoding", "identity");
        }
        next();
      });
    }
  };
}

export default defineConfig(() => {
  const socketPath = process.env.FASTWRITE_DEV_SOCKET;
  return {
    plugins: [UnoCSS(), siglumStaticHeaders(), react(), wasm(), precompressAssets()],
    server: {
      host: "127.0.0.1",
      port: 3002,
      strictPort: true,
      headers: {
        "Cross-Origin-Opener-Policy": "same-origin",
        "Cross-Origin-Embedder-Policy": "require-corp"
      },
      proxy: socketPath ? {
        "/api": { target: { host: "localhost", port: 80, socketPath }, ws: true }
      } : {}
    },
    clearScreen: false,
    build: {
      target: "esnext",
      sourcemap: true,
      rollupOptions: {
        output: {
          // Keep Vite's shared preload helper out of the editor-only Monaco chunk.
          onlyExplicitManualChunks: true,
          manualChunks(id) {
            if (!id.includes("node_modules")) return;
            if (id.includes("monaco-editor")) return "monaco";
            if (id.includes("pdfjs-dist") || id.includes("react-pdf")) return "pdf";
            if (id.includes("@siglum/") || id.includes("blake3-wasm") || id.includes("xzwasm")) return "latex-engine";
            if (/node_modules\/(react|react-dom|scheduler)\//.test(id)) return "react-vendor";
          }
        }
      }
    },
    optimizeDeps: {
      // Worker imports are discovered only when the editor opens; prebundle at startup to avoid a reload.
      include: ["monaco-editor/editor/editor.worker.js"],
      exclude: ["@siglum/engine", "blake3-wasm"]
    },
    resolve: {
      alias: {
        "./blake3_js_bg.js": "./blake3_js_bg.wasm"
      }
    }
  };
});
