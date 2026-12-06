// What the start page shows: the title, the version and the recents with
// their recovery flags and shortened folder paths.

/** Recent archive metadata supplied by the host. */
export interface RecentArchive {
  path: string;

  /** File or folder name. */
  name: string;

  /** Parent folder path. */
  folder: string;
  game: string | null;

  /** The console label for PlatformBadge. null when the host can't tell. */
  platform: string | null;

  /** Whether the path existed when the host listed it. */
  exists: boolean;
}

/** Recent archive with its recovery status for the start page. */
export interface RecentLine extends RecentArchive {
  /** Whether an interrupted run left recoverable unsaved work. */
  recovered: boolean;
}

const STAGES: Record<string, string> = { a: "alpha", b: "beta", rc: "RC" };

/**
 * Format a PEP 440 version as people read it, like "2.1 beta 2" for "2.1b2".
 *
 * A version without an a, b or rc suffix comes back as it is.
 */
export function versionLabel(version: string): string {
  const found = /^(\d+(?:\.\d+)*)(a|b|rc)(\d+)$/.exec(version.trim());
  if (!found) {
    return version;
  }

  const stage = STAGES[found[2]!];

  return `${found[1]} ${stage} ${found[3]}`;
}

/** Minimum recent archive count for showing a filter field. */
export const FILTER_FROM = 7;

/**
 * Keep the recents whose name, game or folder contains every word of query.
 *
 * Case doesn't matter. An empty query keeps all recents.
 */
export function filterRecents<T extends RecentArchive>(lines: readonly T[], query: string): T[] {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) {
    return [...lines];
  }

  return lines.filter(line => {
    const text = `${line.name} ${line.game ?? ""} ${line.folder}`.toLowerCase();
    return words.every(word => text.includes(word));
  });
}

/** Choose "Welcome to Pysar" for an empty recent list or "Pysar" otherwise. */
export function startTitle(recents: readonly unknown[]): string {
  return recents.length === 0 ? "Welcome to Pysar" : "Pysar";
}

/** Parse recent archive metadata and discard entries without a valid path. */
export function parseRecents(value: unknown): RecentArchive[] {
  if (!Array.isArray(value)) {
    return [];
  }

  const recents: RecentArchive[] = [];
  for (const entry of value) {
    if (!entry || typeof entry !== "object") {
      continue;
    }

    const { path, name, folder, game, platform, exists } = entry as Record<string, unknown>;
    if (typeof path !== "string" || !path) {
      continue;
    }

    recents.push({
      path,
      name: typeof name === "string" && name ? name : path,
      folder: typeof folder === "string" ? folder : "",
      game: typeof game === "string" && game ? game : null,
      platform: typeof platform === "string" && platform ? platform : null,
      exists: exists !== false,
    });
  }

  return recents;
}

/**
 * Return whether two paths name the same file.
 *
 * Windows paths ignore case and the slash's direction.
 */
export function samePath(a: string, b: string, platform: string): boolean {
  return pathKey(a, platform) === pathKey(b, platform);
}

function pathKey(path: string, platform: string): string {
  const trimmed = path.replace(/[\\/]+$/, "");
  if (platform !== "win32") {
    return trimmed;
  }

  return trimmed.replace(/\//g, "\\").toLowerCase();
}

/**
 * Return the recents as the start page lists them.
 *
 * Pass the paths of archives with recoverable unsaved work as recovered. The
 * recents at those paths are marked.
 */
export function recentLines(
  recents: readonly RecentArchive[],
  recovered: readonly string[],
  platform: string,
): RecentLine[] {
  return recents.map(recent => ({
    ...recent,
    recovered: recovered.some(path => samePath(path, recent.path, platform)),
  }));
}

/** Return a recent's tooltip: the game's title, when known, above the path. */
export function recentTitle(line: RecentArchive): string {
  return line.game ? `${line.game}\n${line.path}` : line.path;
}

/**
 * Shorten a folder path in the middle with an ellipsis until fits accepts
 * it. For example, keep a server root and the final content\SoundData folders.
 *
 * The root (a drive, a server or /) always stays, so rows start alike. Then
 * as many of the last folders as fit stay, then as many of the first. When
 * even the root and the last folder are too long, the field's own ellipsis
 * cuts the end of the last folder.
 */
export function middlePath(path: string, fits: (text: string) => boolean): string {
  if (fits(path)) {
    return path;
  }

  const sep = path.lastIndexOf("\\") > path.lastIndexOf("/") ? "\\" : "/";
  const root = /^(?:[\\/]{2}[^\\/]+|[A-Za-z]:)/.exec(path)?.[0] ?? "";
  const rest = path.slice(root.length);
  const lead = /^[\\/]/.test(rest) ? sep : "";
  const parts = rest.split(/[\\/]+/).filter(Boolean);
  if (parts.length < 2) {
    return path;
  }

  const join = (head: number, tail: number): string => {
    const kept = [...parts.slice(0, head), "…", ...parts.slice(parts.length - tail)];

    return root + lead + kept.join(sep);
  };

  if (!fits(join(0, 1))) {
    return join(0, 1);
  }

  let tail = 1;
  while (tail + 1 < parts.length && fits(join(0, tail + 1))) {
    tail++;
  }

  let head = 0;
  while (head + tail + 1 < parts.length && fits(join(head + 1, tail))) {
    head++;
  }

  return join(head, tail);
}
