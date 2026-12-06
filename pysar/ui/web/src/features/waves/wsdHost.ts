// Host calls for WSD files and their independently editable entries.

import type {
  WaveSoundDataDetail,
  WaveSoundDataEdit,
  WaveSoundDataList,
  WaveSoundDataResult,
} from "../../../shared/waveSoundData";
import { host } from "../../core/hostBridge";

export const getWaveSoundData = (id: string): Promise<WaveSoundDataList> => host("getWaveSoundData", id);

export const getWaveSoundDataFile = (
  id: string,
  file: number,
): Promise<WaveSoundDataDetail | { error: string; details?: string }> => host("getWaveSoundDataFile", id, file);

export const editWaveSoundData = (
  id: string,
  revision: number,
  request: WaveSoundDataEdit,
): Promise<WaveSoundDataResult> => host("editWaveSoundData", id, revision, request);

export const importWaveSoundDataAudio = (
  id: string,
  revision: number,
  file: number,
  archive: number | null,
): Promise<WaveSoundDataResult> => host("importWaveSoundDataAudio", id, revision, file, archive);
