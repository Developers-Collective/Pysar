// The archive format version from its header (ArchiveSummary.version), shown after the name
// in the sound list heading (PlatformBadge.tsx' ArchiveVersion). Wii uses major.minor like 1.4,
// 3DS and Wii U up to four parts like 2.3.1, and the DS 1.0.

/** Sound archive format names by console */
const FORMATS: Record<string, string> = { DS: "SDAT", Wii: "BRSAR", "3DS": "BCSAR", "Wii U": "BFSAR", Switch: "BFSAR" };

/** The label (v1.4) and tooltip (BRSAR version 1.4) for an archive's version.

    null without a numeric version. Also null for a non-SDK library (family set) like JAudio2.
    Those archives store no version. */
export function archiveVersion(platform: string, version: string | null | undefined,
                               family?: string | null): { label: string; title: string } | null {
  if (family) return null;
  const text = (version ?? "").trim();
  if (!/^\d{1,3}(?:\.\d{1,3}){1,3}$/.test(text)) return null;
  const format = FORMATS[platform];
  return { label: `v${text}`, title: `${format ? `${format} version` : "Version"} ${text}` };
}
