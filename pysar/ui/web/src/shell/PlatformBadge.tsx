import { PlatformIcon } from "../icons";
import { archiveVersion } from "./archiveVersion";
import styles from "./PlatformBadge.module.css";

const DESCRIPTIONS: Record<string, string> = {
  Switch: "Nintendo Switch sound archive",
  "Switch 2": "Nintendo Switch 2 sound archive",
  "Switch / Switch 2": "Nintendo Switch or Switch 2 audio: these files share a format and do not identify the console",
  DS: "Nintendo DS sound archive",
  GameCube: "GameCube sound archive",
  "3DS": "Nintendo 3DS sound archive",
  Wii: "Wii sound archive",
  "Wii U": "Wii U sound archive",
};

/** Labels for non-SDK sound libraries, shown quietly after the console */
const FAMILIES: Record<string, { label: string; description: string }> = {
  Alto: { label: "Alto", description: "Alto, the sound library used by these games for BARS resources and BWAV recordings; opened read-only" },
  JAudio2: { label: "JAudio2", description: "JAudio2, Nintendo EAD's sound library of its later GameCube and Wii games, like Super Mario Galaxy, which Pysar opens read-only for now" },
  JAudio1: { label: "JAudio1", description: "JAudio1, Nintendo EAD's older sound library of its first GameCube games, like Luigi's Mansion, which Pysar opens read-only for now" },
};

/** A small console badge, plus the library name when family is a non-SDK one like "JAudio2" */
export function PlatformBadge({ platform, large, family }: { platform: string; large?: boolean; family?: string | null }) {
  const library = family ? FAMILIES[family] ?? { label: family, description: `${family} sound library` } : null;
  const description = DESCRIPTIONS[platform] ?? `${platform} sound archive`;
  return <span className={styles.badge} data-platform={platform} data-large={large ?? false}
    title={library ? `${description}, of ${library.description}` : platform === "Switch / Switch 2" ? description : undefined}>
    <PlatformIcon platform={platform} />
    <span>{platform}</span>
    {library && <span className={styles.family}>{library.label}</span>}
  </span>;
}

/** The family to show on the badge. null for the console SDK's own library. */
export function badgeFamily(archive: { family?: string; sdkFamily?: boolean }): string | null {
  return archive.family && archive.sdkFamily === false ? archive.family : null;
}

/** The archive format version label (archiveVersion.ts), or nothing */
export function ArchiveVersion({ platform, version, family }: { platform: string; version?: string | null; family?: string | null }) {
  const known = archiveVersion(platform, version, family);
  return known ? <span className={styles.version} title={known.title}>{known.label}</span> : null;
}
