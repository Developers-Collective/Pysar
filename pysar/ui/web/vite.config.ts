import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// Builds the page the gui_lib shell shows; `npm run dev` serves it with live reload
export default defineConfig(({ command }) => {
  const dev = command === "serve";
  const csp = [
    "default-src 'self'",
    // pywebview builds window.pywebview.api with new Function(), so without
    // 'unsafe-eval' the page never gets the bridge (no title bar, no host calls)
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
    server: { host: "127.0.0.1", port: 5173, strictPort: true },
    build: {
      outDir: "dist",
      emptyOutDir: true,
      minify: "esbuild",
      reportCompressedSize: false,
      rollupOptions: { input: "index.html" },
    },
  };
});
