import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig, searchForWorkspaceRoot } from "vite";

// Help pages live in the repo root's docs/ folder outside pysar/ui/web.
const DOCS = fileURLToPath(new URL("../../../docs", import.meta.url));

export default defineConfig(({ command }) => {
  const dev = command === "serve";
  const csp = [
    "default-src 'self'",
    // pywebview builds window.pywebview.api with new Function() and needs
    // 'unsafe-eval' in script-src.
    `script-src 'self' 'unsafe-eval'${dev ? " 'unsafe-inline'" : ""}`,
    `style-src 'self'${dev ? " 'unsafe-inline'" : ""}`,
    `connect-src 'self'${dev ? " ws://127.0.0.1:5173" : ""}`,
    "img-src 'self' data:",
    "object-src 'none'",
    "base-uri 'none'",
  ].join("; ");

  return {
    root: ".",
    base: "./",
    plugins: [
      react(),
      {
        name: "shell-csp",
        transformIndexHtml: (html: string) => html.replace("__CSP__", csp),
      },
    ],
    server: {
      host: "127.0.0.1",
      port: 5173,
      strictPort: true,
      fs: { allow: [searchForWorkspaceRoot(process.cwd()), DOCS] },
    },
    build: {
      outDir: "dist",
      emptyOutDir: true,
      minify: "esbuild",
      reportCompressedSize: false,
      rollupOptions: { input: "index.html" },
    },
  };
});
