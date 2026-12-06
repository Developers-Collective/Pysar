/** Archive identity fields used to build a display label. */
export interface Labeled {
  title: string;
  inner: string | null;
  subtitle?: string | null;
  qualifier?: string | null;
}

/** Return the last segment of an inner path, like sound_data.sdat. */
export function innerName(inner: string): string {
  return inner.split("/").pop() || inner;
}

/**
 * Return the muted part after the title: a folder archive's folder (AudioRes)
 * or the inner file name (sound_data.sdat). Return null for a standalone file.
 */
export function labelPart(archive: Labeled): string | null {
  if (archive.subtitle) {
    return archive.subtitle;
  }

  return archive.inner ? innerName(archive.inner) : null;
}

/**
 * Format an archive's name on one line, like `pit.nds / sound_data.sdat`.
 * A qualifier is appended when the name alone is ambiguous.
 */
export function labelText(archive: Labeled): string {
  const part = labelPart(archive);
  const name = part ? `${archive.title} / ${part}` : archive.title;

  return archive.qualifier ? `${name} (${archive.qualifier})` : name;
}

/** Return the opened path with the inner path appended for ROM archives. */
export function labelPath(archive: { path: string; inner: string | null }): string {
  return archive.inner ? `${archive.path} › ${archive.inner}` : archive.path;
}

/**
 * Return the name to send the host for text typed into a tab's rename field.
 * Runs of whitespace collapse to one space.
 *
 * Return null for empty text. The host then goes back to the archive's own
 * name. Return undefined when the text equals current. Nothing needs sending
 * then. The host also resets the name when it matches the archive's own.
 */
export function renameTo(typed: string, current: string): string | null | undefined {
  const name = typed.replace(/\s+/g, " ").trim();
  if (name === current) {
    return undefined;
  }

  return name || null;
}

// Omit filler words so a monogram uses the meaningful parts of a name.
const FILLER = new Set(["a", "an", "and", "at", "in", "of", "on", "the", "to", "&", "+", "-"]);

/**
 * Return up to three characters that stand for a game or file name, like "MK"
 * for Mario Kart World.
 *
 * A monogram is the initials of the first two words that aren't filler, then
 * the sequel number if the name ends in one. Super Mario Galaxy 2 becomes
 * "SM2". A file extension doesn't count.
 */
export function monogram(name: string): string {
  const stem = name.replace(/\.[a-z0-9]{2,5}$/i, "").replace(/['’]/g, "");
  const words = stem.split(/[\s_.,:;/!?()\-]+/).filter(Boolean);

  // A name made only of filler words keeps them.
  const meaningful = words.filter(word => !FILLER.has(word.toLowerCase()));
  const used = meaningful.length > 0 ? meaningful : words;

  let sequel = "";
  const last = used.at(-1);
  if (used.length > 1 && last && /^\d+$/.test(last)) {
    sequel = last;
    used.pop();
  }

  const initials = used.slice(0, 2).map(word => word.charAt(0).toUpperCase());

  return (initials.join("") + sequel).slice(0, 3) || "?";
}
