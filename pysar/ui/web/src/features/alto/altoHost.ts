import type {
  AltoEvent,
  AltoEventPreview,
  AltoEvents,
  AltoLivePreview,
  AltoLiveStatus,
  AltoLiveUpdate,
  AltoProperties,
} from "../../../shared/altoEvents";
import type {
  AltoMixDetails,
  AltoMixList,
  AltoPackDetails,
  AltoPackList,
  AltoUnavailable,
  RecordingUses,
  SoundEventDetails,
  SoundEventList,
  SoundEventPreview,
} from "../../../shared/altoStructure";
import { host, hostOr } from "../../core/hostBridge";

export const getAltoEvents = (id: string): Promise<AltoEvents> => host("getAltoEvents", id);

export const getAltoEvent = (id: string, name: string, properties: AltoProperties, seed: number): Promise<AltoEvent> =>
  host("getAltoEvent", id, name, properties, seed);

export const prepareAltoEventPreview = (
  id: string,
  name: string,
  properties: AltoProperties,
  seed: number,
): Promise<AltoEventPreview> => host("prepareAltoEventPreview", id, name, properties, seed);

export const prepareAltoLivePreview = (
  id: string,
  name: string,
  properties: AltoProperties,
  seed: number,
): Promise<AltoLivePreview> => host("prepareAltoLivePreview", id, name, properties, seed);

export const updateAltoLivePreview = (id: string, token: string, properties: AltoProperties): Promise<AltoLiveUpdate> =>
  host("updateAltoLivePreview", id, token, properties);

export const getAltoLivePreview = (id: string, token: string): Promise<AltoLiveStatus> =>
  host("getAltoLivePreview", id, token);

export const getSoundEvents = (id: string, query: string, limit: number): Promise<SoundEventList | AltoUnavailable> =>
  host("getSoundEvents", id, query, limit);

export const getSoundEvent = (
  id: string,
  index: number,
): Promise<SoundEventDetails | AltoUnavailable | { error: string }> => host("getSoundEvent", id, index);

export const prepareSoundEventPreview = (id: string, index: number, seed: number): Promise<SoundEventPreview> =>
  host("prepareSoundEventPreview", id, index, seed);

export const getRecordingUses = (id: string, soundId: number): Promise<RecordingUses> =>
  hostOr("getRecordingUses", { available: false }, id, soundId);

export const getAltoPacks = (id: string): Promise<AltoPackList | null> => hostOr("getAltoPacks", null, id);

export const getAltoPack = (id: string, index: number): Promise<AltoPackDetails | null> =>
  hostOr("getAltoPack", null, id, index);

export const getAltoMix = (id: string): Promise<AltoMixList | null> => hostOr("getAltoMix", null, id);

export const getAltoMixItem = (id: string, index: number): Promise<AltoMixDetails | null> =>
  hostOr("getAltoMixItem", null, id, index);
