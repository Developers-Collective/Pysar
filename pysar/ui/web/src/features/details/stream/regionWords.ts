// Wording for stream region rows and name validation. Also explains track
// mixes stored in the archive instead of the stream file.

export const regionRange = (index: number, name: string, at: string, at2: string, length: string): string =>
  `Region ${index}: ${name}${at} to ${at2} (${length})`;

export const REGION_NAME_ZERO = "A region name can't hold a zero character.";

export const regionNameLength = (rEGION_NAME_BYTES: number, bytes: number): string =>
  `A region name takes at most ${rEGION_NAME_BYTES} bytes. This one takes ${bytes}.`;
