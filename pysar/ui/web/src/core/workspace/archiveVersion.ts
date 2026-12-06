const FORMATS: Record<string, string> = {
  DS: "SDAT",
  Wii: "BRSAR",
  "3DS": "BCSAR",
  "Wii U": "BFSAR",
  Switch: "BFSAR",
};

/**
 * Return the label (v1.4) and the tooltip (BRSAR version 1.4) for an
 * archive's version.
 *
 * Return null without a numeric version or when family identifies a library
 * outside the SDK, such as JAudio2. Those archives store no version.
 */
export function archiveVersion(
  platform: string,
  version: string | null | undefined,
  family?: string | null,
): { label: string; title: string } | null {
  if (family) {
    return null;
  }

  const text = (version ?? "").trim();
  if (!/^\d{1,3}(?:\.\d{1,3}){1,3}$/.test(text)) {
    return null;
  }

  const format = FORMATS[platform];
  const prefix = format ? `${format} version` : "Version";

  return { label: `v${text}`, title: `${prefix} ${text}` };
}
