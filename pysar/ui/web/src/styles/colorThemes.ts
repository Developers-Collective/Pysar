// The themes in styles/themes as the settings list them. Each also needs its window background
// in COLOR_THEMES of pysar/ui/app/settings.py.

export interface ColorTheme {
  id: string;
  name: string;
  description: string;
}

export const COLOR_THEMES: ColorTheme[] = [
  { id: "kamek", name: "Kamek Blue", description: "Violet into a cool aqua" },
  { id: "king-boo", name: "King Boo Purple", description: "Magenta into a ghostly indigo" },
  { id: "shroob", name: "Princess Shroob Pink", description: "Plum into an alien pink" },
  { id: "sunset", name: "Sunset Wilds", description: "Lavender into warm amber" },
];
