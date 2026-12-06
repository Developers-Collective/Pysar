export const wsdWords = {
  emptyFiles: "No wave sound data",
  emptyEntries: "No entries",
  chooseFile: "Select a wave sound data file",
  chooseEntry: "Select an entry",
  chooseWave: "Choose a wave…",
  shared: "Changes apply to every sound using this entry.",
  used: "Sounds still use this entry.",
  complex: "This entry has several notes. Its wave references cannot be changed here.",
  unstored: "This file version doesn't store this setting.",
  standalone: "Open the sound archive to add or delete wave sound data files.",
  readOnly: "This archive is read-only.",
  playWave: "Play the source wave without entry settings.",
  loading: "Loading wave sound data…",
  noPlayers: "Add a player in Players first.",
  noWaves: "Import audio before adding an entry.",
  entryWave: "Choose the sample this entry plays. Apply saves the change for every sound using the entry.",
};

export const wsdFileLabel = (id: number, extension: string): string => `${extension.slice(1).toUpperCase()} #${id}`;
export const wsdEntryLabel = (index: number): string => `Entry #${index}`;
export const wsdWaveLabel = (archive: number, index: number): string => `#${archive} / #${index}`;
export const wsdSourceLabel = (archive: number, index: number, name?: string | null): string =>
  `Wave #${index}${name ? ` ${name}` : ""} (archive #${archive})`;
