import { hostOr } from "./hostBridge";

let extensions: readonly string[] = [];

/** Return the audio extensions in lowercase with the dot, like ".wav". */
export function audioExtensions(): readonly string[] {
  return extensions;
}

/** Return whether an extension like ".wav" is audio, in any letter case. */
export function isAudioExtension(extension: string): boolean {
  return extensions.includes(extension.toLowerCase());
}

export function setAudioExtensions(list: readonly string[]): void {
  extensions = [...new Set(list.map(each => each.toLowerCase()))];
}

/**
 * Ask the host which audio extensions pysar_core accepts and keep them for
 * audioExtensions(). Call once before the first render.
 */
export async function loadAudioExtensions(): Promise<void> {
  // Without the host (such as in a browser during development), allow WAV.
  setAudioExtensions(await hostOr<string[]>("getAudioExtensions", [".wav"]));
}
