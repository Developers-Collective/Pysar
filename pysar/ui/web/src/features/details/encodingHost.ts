// Encoding choices and edits for sound files and individual archive waves.
// The host checks both the selected file and the archive revision.

import type { EncodingOptions, EncodingResult, EncodingSource } from "../../../shared/audioEncoding";
import { host } from "../../core/hostBridge";

export const getAudioEncodings = (
  archiveId: string,
  source: EncodingSource,
): Promise<EncodingOptions | { error: string; details?: string }> => host("getAudioEncodings", archiveId, source);

export const changeAudioEncoding = (
  archiveId: string,
  source: EncodingSource,
  value: string,
  revision: number,
): Promise<EncodingResult> => host("changeAudioEncoding", archiveId, source, value, revision);
