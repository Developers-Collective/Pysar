/**
 * The label whose instruments the sequence keyboard should audition. Omit
 * focusLabel to use the sound's start label.
 */
export interface KeyboardRequest {
  focusLabel?: string;
}

/**
 * The instruments available to the keyboard at a sequence label.
 *
 * The soundId identifies the sound starting at that label or otherwise the
 * editor's sound. The banks list gives each bank's audible programs. The tracks
 * list gives each track's starting bank and program.
 *
 * The bank field selects one bank. Its programs and identity are repeated in
 * programs, bankId and bankName.
 */
export interface KeyboardBank {
  soundId: number;
  banks: KeyboardBankChoice[];
  bank: number;
  defaultProgram: number;
  tracks: KeyboardTrack[];
  programs: number[];
  bankId: number;
  bankName: string;
}

export type KeyboardResult = KeyboardBank | { error: string };

/**
 * A sequence keyboard note to audition. The voice identifies the note until
 * releaseKeyboardNote. The bank field indexes the sound's banks.
 */
export interface KeyboardNoteRequest {
  voice: string;
  bank: number;
  program: number;
  key: number;
  velocity: number;
}

/** silent: no instrument covers the key. */
export type KeyboardNoteResult = { playing: true } | { silent: true } | { error: string };

/** A bank available to the keyboard and its audible program numbers. */
export interface KeyboardBankChoice {
  index: number;
  name: string;
  programs: number[];
}

/** A track's starting bank and program for keyboard audition. */
export interface KeyboardTrack {
  track: number;
  bank: number;
  program: number;
}
