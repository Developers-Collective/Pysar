// The docs (the repo's docs/ folder) built into the page, so the help window
// works offline and shows the docs of this version. Vite reads them at build
// time. vite.config.ts lets the dev server read outside its root.

import { currentPlatform } from "../../core/commands/commandTable";
import { helpPages } from "./helpModel";

const DOCS = "../../../../../../docs/";

// Vite needs literal patterns in import.meta.glob, so they repeat DOCS.
const markdown = import.meta.glob<string>("../../../../../../docs/**/*.md", {
  query: "?raw",
  import: "default",
  eager: true,
});
const images = import.meta.glob<string>("../../../../../../docs/images/**/*.{png,jpg,jpeg,gif,svg,webp}", {
  query: "?url",
  import: "default",
  eager: true,
});

/** Key each file by its path in docs/ instead of its import path. */
const inDocs = <T>(found: Record<string, T>): Record<string, T> =>
  Object.fromEntries(Object.entries(found).map(([path, value]) => [path.slice(DOCS.length), value]));

/** Written docs and About in sidebar order, with this platform's shortcuts. */
export const PAGES = helpPages(inDocs(markdown), currentPlatform());

/**
 * Image URLs keyed by paths relative to docs/, like "images/start-page.png".
 * Images are bundled from docs/images.
 */
export const IMAGES: Readonly<Record<string, string>> = inDocs(images);
