// Archive display names for tabs, headers, Archive Info and drag labels. The host picks the
// parts (pysar/ui/archives/archive_names.py): a title and a muted part after it. A qualifier is
// added when two open tabs would otherwise look the same.
//
//   pit.nds / sound_data.sdat                   archive inside a ROM
//   Super Mario Galaxy 2 / AudioRes — Kaizo     folder archive named by game, with qualifier

/** The ArchiveDocument fields a label is built from */
export interface Labeled {
  title: string;
  inner: string | null;
  subtitle?: string | null;
  qualifier?: string | null;
}

/** The last segment of an inner path, like sound_data.sdat */
export function innerName(inner: string): string {
  return inner.split("/").pop() || inner;
}

/** The muted part after the title: a folder archive's folder (AudioRes) or the inner file name
    (sound_data.sdat). null for a standalone file. */
export function labelPart(archive: Labeled): string | null {
  return archive.subtitle || (archive.inner ? innerName(archive.inner) : null);
}

/** An archive's name on one line, like Super Mario Galaxy 2 / AudioRes — Kaizo */
export function labelText(archive: Labeled): string {
  const part = labelPart(archive);
  const name = part ? `${archive.title} / ${part}` : archive.title;
  return archive.qualifier ? `${name} — ${archive.qualifier}` : name;
}

/** The opened path, plus the inner path for an archive inside a ROM */
export function labelPath(archive: { path: string; inner: string | null }): string {
  return archive.inner ? `${archive.path} › ${archive.inner}` : archive.path;
}

/** The rename to send the host for typed input.

    Returns the whitespace-collapsed name, null to reset (empty input), or undefined when it
    equals current. The host also resets when the name matches the archive's own. */
export function renameTo(typed: string, current: string): string | null | undefined {
  const name = typed.replace(/\s+/g, " ").trim();
  if (name === current) return undefined;
  return name || null;
}

// Words left out of a monogram
const FILLER = new Set(["a", "an", "and", "at", "in", "of", "on", "the", "to", "&", "+", "-"]);

/** Up to three characters standing for a game or file name, like MK for Mario Kart World.

    The initials of its first two words that count, and a sequel's number after them, like SM2
    for Super Mario Galaxy 2. A file name loses its extension first. */
export function monogram(name: string): string {
  const words = name.replace(/\.[a-z0-9]{2,5}$/i, "").replace(/['’]/g, "").split(/[\s_.,:;/!?()\-]+/).filter(Boolean);
  const counted = words.filter(word => !FILLER.has(word.toLowerCase()));
  const used = counted.length ? counted : words;
  const sequel = used.length > 1 && /^\d+$/.test(used[used.length - 1]!) ? used.pop()! : "";
  return (used.slice(0, 2).map(word => word[0]!.toUpperCase()).join("") + sequel).slice(0, 3) || "?";
}
