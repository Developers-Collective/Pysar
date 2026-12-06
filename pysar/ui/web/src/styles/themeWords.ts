// Theme names for the Appearance settings picker, in its order. Names keep the
// playful voice allowed by DECISIONS.md. Each theme also needs its window
// background in COLOR_THEMES in pysar/ui/app/settings.py.

/** A theme's identity in the Appearance settings picker. */
export interface ColorTheme {
  id: string;
  name: string;
}

export const COLOR_THEMES: ColorTheme[] = [
  { id: "purple-coin", name: "Purple Coin" },
  { id: "sunset", name: "Sunset Wilds" },
  { id: "kamek", name: "Kamek Blue" },
  { id: "rainbow-road", name: "Rainbow Road" },
  { id: "bowsers-castle", name: "Bowser's Castle" },
  { id: "dk-jungle", name: "DK Jungle" },
];
