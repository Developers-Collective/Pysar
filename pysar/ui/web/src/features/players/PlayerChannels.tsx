import type { PlayerDetails } from "../../../shared/players";
import buttons from "../../ui/Button.module.css";
import {
  ALL_CHANNELS,
  channelHardware,
  channelRanges,
  describeMask,
  maskChannels,
  toggleChannel,
} from "../../ui/itemViews/listDetailModel";
import { SectionHeading } from "../../ui/panel/PanelParts";
import { PlayerSoundLink } from "./PlayerSoundLink";
import styles from "./PlayerStage.module.css";
import type { PlayerEdit } from "./playersModel";
import {
  ALL_CHANNELS_TITLE,
  ANY_CHANNEL,
  ANY_CHANNEL_TITLE,
  channelHint,
  channelLabel,
  LAST_CHANNEL_HINT,
  peakChannels,
  SEQUENCE_CHANNELS_HINT,
  STREAM_CHANNELS_HINT,
  STREAM_CHANNELS_NEED_HINT,
  STREAMED_HINT,
  STREAMS_PLAY_HERE,
  streamsOn,
} from "./playersWords";

const SMALL_BUTTON = `${buttons.button} ${buttons.sm}`;

// The DS's 16 channels, grouped by what they play besides samples.
const CHANNEL_GROUPS = [
  { label: "Samples 0–7", from: 0, to: 7 },
  { label: "PSG 8–13", from: 8, to: 13 },
  { label: "Noise 14–15", from: 14, to: 15 },
];

/** The picked DS player's channels and what a change of them does. */
export interface PlayerChannelsProps {
  archiveId: string;
  details: PlayerDetails;
  busy: boolean;

  /** Whether the archive takes edits. Stream channels are display-only. */
  editable: boolean;
  edit: PlayerEdit;
}

/**
 * The 16 hardware channels of a DS player as a rack of switches, grouped by
 * what they play besides samples. Each switch is one undoable edit. A mask of
 * 0 lets the player's sequences take any channel, so the last channel can't
 * be switched off.
 *
 * A player of streams shows the channels it plays a stream on. The game sets
 * them, so they don't switch. Other consoles have no channels to show.
 */
export function PlayerChannels({ archiveId, details, busy, editable, edit }: PlayerChannelsProps) {
  const { channelFlags, streamChannels, needs } = details;
  if (channelFlags === null && streamChannels === null) {
    return null;
  }

  const streams = streamChannels !== null;
  const mask = channelFlags ?? 0;
  const setting = details.settings.find(each => each.key === "channelFlags");
  const switches = !streams && editable && Boolean(setting?.editable);
  const on = new Set(streams ? streamChannels : maskChannels(mask));

  // A rack of stream channels shows the streams already, so only a player of
  // sequences marks where streams play too.
  const streamed = new Set(streams ? [] : details.streamedChannels);
  const peak = needs?.channels;
  const short = Boolean(needs && needs.unplayableCount > 0);

  const set = (next: number) => {
    void edit({ channelFlags: next });
  };

  return (
    <section className={styles.section} aria-label={streams ? "Stream channels" : "Channels"}>
      <SectionHeading
        title={streams ? "Stream channels" : "Channels"}
        hint={streams ? STREAM_CHANNELS_HINT : setting?.hint}
        actions={
          <>
            <span className={styles.channelSummary}>
              {streams ? streamsOn(channelRanges(streamChannels)) : describeMask(mask)}
            </span>
            {switches && (
              <>
                <button
                  type="button"
                  className={SMALL_BUTTON}
                  disabled={busy || mask === ALL_CHANNELS}
                  title={ALL_CHANNELS_TITLE}
                  onClick={() => set(ALL_CHANNELS)}
                >
                  All 16
                </button>
                <button
                  type="button"
                  className={SMALL_BUTTON}
                  disabled={busy || mask === 0}
                  title={ANY_CHANNEL_TITLE}
                  onClick={() => set(0)}
                >
                  Any
                </button>
              </>
            )}
          </>
        }
      />
      <div className={styles.rack} data-any={(!streams && mask === 0) || undefined} data-streams={streams || undefined}>
        {CHANNEL_GROUPS.map(group => (
          <div key={group.label} className={styles.channelGroup} role="group" aria-label={group.label}>
            <span className={styles.channelGroupTitle} aria-hidden="true">
              {group.label}
            </span>
            <div className={styles.channelRow}>
              {channelsFrom(group.from, group.to).map(channel => (
                <ChannelSwitch
                  key={channel}
                  channel={channel}
                  on={on.has(channel)}
                  streamed={streamed.has(channel)}
                  next={switches ? toggleChannel(mask, channel) : null}
                  busy={busy}
                  switches={switches}
                  onSet={set}
                />
              ))}
            </div>
          </div>
        ))}
      </div>
      {((!streams && mask === 0) || streamed.size > 0) && (
        <div className={styles.legend}>
          {!streams && mask === 0 && <span>{ANY_CHANNEL}</span>}
          {streamed.size > 0 && (
            <span>
              <span className={styles.streamMark} />
              {STREAMS_PLAY_HERE}
            </span>
          )}
        </div>
      )}
      {peak && peak.count > 0 && (
        <p
          className={styles.peak}
          data-short={short || undefined}
          title={streams ? STREAM_CHANNELS_NEED_HINT : SEQUENCE_CHANNELS_HINT}
        >
          <span>{peakChannels(peak.count, streams)}</span>
          {peak.sound && <PlayerSoundLink archiveId={archiveId} sound={peak.sound} />}
        </p>
      )}
    </section>
  );
}

function channelsFrom(from: number, to: number): number[] {
  return Array.from({ length: to - from + 1 }, (_, at) => from + at);
}

interface ChannelSwitchProps {
  channel: number;
  on: boolean;

  /** Whether a player of streams plays on the channel too. */
  streamed: boolean;

  /** The mask after a click, or null when the switch can't change it. */
  next: number | null;
  busy: boolean;

  /** Whether the rack takes clicks. A rack of stream channels doesn't. */
  switches: boolean;
  onSet(mask: number): void;
}

// One channel's switch. Its tooltip says what the channel plays, and why it
// doesn't switch off when it is the last one on.
function ChannelSwitch({ channel, on, streamed, next, busy, switches, onSet }: ChannelSwitchProps) {
  const hint = [
    channelHint(channel, channelHardware(channel)),
    streamed ? STREAMED_HINT : "",
    switches && next === null ? LAST_CHANNEL_HINT : "",
  ]
    .filter(Boolean)
    .join("\n");

  return (
    <button
      type="button"
      role="switch"
      className={styles.channel}
      aria-checked={on}
      aria-label={channelLabel(channel)}
      data-streamed={streamed || undefined}
      disabled={busy || next === null}
      title={hint}
      onClick={() => {
        if (next !== null) {
          onSet(next);
        }
      }}
    >
      {channel}
    </button>
  );
}
