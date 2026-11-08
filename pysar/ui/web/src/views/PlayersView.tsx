import type { ReactNode } from "react";
import type { PlayerDetails, PlayerLack, PlayerNeeds, PlayerPatch, PlayerRow, PlayerSetting, PlayerShortfall, PlayerSound } from "../../shared/players";
import { CheckCircleIcon, LockIcon, WarningIcon } from "../icons";
import { SectionHeading } from "../sidebar/PanelParts";
import { viewName } from "../sidebar/sidebarState";
import type { ArchiveTab } from "../shell/useArchiveTabs";
import { formatBytes } from "../sounds/useSoundDetails";
import { DetailsPane, DetailsTitle, EditableValue, EditStatus, ItemName, ItemSounds, SoundLink, type Column } from "./ListDetailParts";
import { ItemPane, ItemsView, useItemEdit } from "./ItemsView";
import { CHANNELS, channelHardware, channelRanges, describeMask, maskChannels, moreThan, parseBytes, parseCount, toggleChannel } from "./listDetailModel";
import styles from "./ListDetail.module.css";
import own from "./PlayersView.module.css";

// Players view (views/players_view.py): the archive's players with the settings their platform
// stores. The picked player's pane shows each setting next to what its sounds need of it, and
// edits it in place as one undoable edit. On the DS the channel mask shows as 16 toggles. Safe
// mode keeps the game's player names. The host says so when it refuses a rename.
//
// What the sounds need splits by how sure it is. Too few DS channels keeps a sound from playing.
// A heap smaller than the files no group loads may not, because the game may load groups itself.
// JAudio stores no players, so the view lists its sound table's categories, with no settings.
export interface PlayersViewProps { archive: ArchiveTab }

const DASH = "–";
const NOUN: [string, string] = ["player", "players"];
const CATEGORY_NOUN: [string, string] = ["category", "categories"];
// The DS's channels by what they play besides samples
const CHANNEL_GROUPS = [{ label: "Samples", from: 0, to: 7 }, { label: "PSG", from: 8, to: 13 }, { label: "Noise", from: 14, to: 15 }];
// The hardware a sound's instruments need channels of
const LACKS: Record<Extract<PlayerLack, "psg" | "noise">, string> = { psg: "PSG", noise: "noise" };

const ID: Column<PlayerRow> = { key: "id", title: "ID", width: "48px", end: true, cell: row => <span className={styles.muted}>{row.index}</span> };
const NAME: Column<PlayerRow> = { key: "name", title: "Name", width: "minmax(96px, 1fr)", cell: row => <ItemName name={row.name} label={row.label} /> };
const COUNT: Column<PlayerRow> = { key: "count", title: "Max sounds", width: "84px", end: true, hint: "How many of its sounds play at once",
  cell: row => row.playableSoundCount === null ? <span className={styles.muted}>{DASH}</span> : row.playableSoundCount.toLocaleString("en-US") };
const HEAP: Column<PlayerRow> = { key: "heap", title: "Heap", width: "76px", end: true, optional: true, hint: "The memory each of its sounds gets",
  cell: row => row.heapSize === null ? <span className={styles.muted}>{DASH}</span> : row.heapSize ? formatBytes(row.heapSize) : <span className={styles.muted}>None</span> };
const CHANNEL_COLUMN: Column<PlayerRow> = { key: "channels", title: "Channels", width: "108px", optional: true,
  hint: "The DS's hardware channels its sequences may take, or a player of streams plays them on",
  cell: row => row.streamChannels ? <ChannelStrip on={row.streamChannels} streams label={`Streams on ${channelRanges(row.streamChannels) || "none"}`} />
    : row.channelFlags === null ? <span className={styles.muted}>{DASH}</span>
      : <ChannelStrip on={maskChannels(row.channelFlags)} any={row.channelFlags === 0} label={describeMask(row.channelFlags)} /> };
const SOUNDS: Column<PlayerRow> = { key: "sounds", title: "Sounds", width: "64px", end: true, hint: "The sounds that play on it", cell: row => row.soundCount.toLocaleString("en-US") };

export function PlayersView({ archive }: PlayersViewProps) {
  const heading = viewName("players", archive.family);
  const noun = heading === "Categories" ? CATEGORY_NOUN : NOUN;
  return <ItemsView archive={archive} view="players" noun={noun} heading={heading} load={() => window.desktop.getPlayers(archive.id)} rows={list => list.players}
    columns={list => {
      const stored = new Set(list.settings);
      const channels = stored.has("channelFlags") || stored.has("streamChannels");
      return [ID, NAME, ...(stored.has("playableSoundCount") ? [COUNT] : []), ...(stored.has("heapSize") ? [HEAP] : []),
        ...(channels ? [CHANNEL_COLUMN] : []), SOUNDS];
    }}
    pickHint={`Select a ${noun[0]}.`}
    none={() => null}
    wide
    pane={(index, version) => <PlayerPane archive={archive} index={index} version={version} noun={noun} />} />;
}

/** The 16 DS channels as a strip of cells, the ones in on lit. any lights them all, dimmer. */
function ChannelStrip({ on, any, streams, label }: { on: readonly number[]; any?: boolean; streams?: boolean; label: string }) {
  const lit = new Set(on);
  return <span className={own.strip} title={label} role="img" aria-label={label} data-any={any || undefined} data-streams={streams || undefined}>
    {Array.from({ length: CHANNELS }, (_, channel) => <span key={channel} data-on={lit.has(channel) || undefined} />)}
  </span>;
}

/** Details of the picked player. The previous player's stay while these load. */
function PlayerPane({ archive, index, version, noun }: { archive: ArchiveTab; index: number; version: string; noun: [string, string] }) {
  return <ItemPane<PlayerDetails> identity={`${archive.id}/${index}`} version={version} load={() => window.desktop.getPlayer(archive.id, index)}
    noun={noun} looking="Loading…">
    {(details, waiting, onEdited) => details.settings.length
      ? <PlayerDetailsPane key={details.index} archive={archive} details={details} waiting={waiting} onEdited={onEdited} />
      : <CategoryPane archive={archive} details={details} />}
  </ItemPane>;
}

/** A player that stores no settings, like a JAudio category: its sounds only */
function CategoryPane({ archive, details }: { archive: ArchiveTab; details: PlayerDetails }) {
  return <DetailsPane label={`Category ${details.label}`}>
    <DetailsTitle name={details.name} label={details.label} index={details.index} />
    <p className={own.status}>This archive stores no player settings. Its sound table sorts the sounds into categories like this one.</p>
    <ItemSounds archive={archive} title="Sounds" sounds={details.sounds} chip={{ key: "player", name: details.name }}
      none="No sounds are in this category." />
  </DetailsPane>;
}

function PlayerDetailsPane({ archive, details, waiting, onEdited }: {
  archive: ArchiveTab; details: PlayerDetails; waiting: boolean; onEdited(details: PlayerDetails): void;
}) {
  const { busy, note, edit: send } = useItemEdit(waiting, onEdited);
  // The host refuses every edit of a read-only archive
  const readOnly = archive.readOnly === true;
  const settings = readOnly ? details.settings.map(setting => ({ ...setting, editable: false })) : details.settings;
  const mask = settings.find(setting => setting.key === "channelFlags");

  /** Changes settings as one undoable edit. Resolves with the error, or null. With quiet the
      caller shows the error, e.g. next to the field. */
  const edit = (patch: PlayerPatch, quiet = false): Promise<string | null> =>
    send(() => window.desktop.editPlayer(archive.id, details.index, patch, details.editRevision), quiet);

  return <DetailsPane label={`Player ${details.label}`} busy={busy}>
    {/* Errors show where the edit was made: a rename in the heading, a value by its field */}
    <DetailsTitle name={details.name} label={details.label} index={details.index} busy={busy}
      onRename={details.canRename && !readOnly ? name => edit({ name }, true) : undefined}>
      {details.plays !== "all" && <span className={own.tag} title="On the DS, a player plays sequences or streams, not both">
        {details.plays === "streams" ? "Streams" : "Sequences"}</span>}
      {details.protected && <span className={own.tag} title="Safe mode keeps the game's player names, which the game finds its players by. Settings stay editable.">
        <LockIcon />Name locked</span>}
    </DetailsTitle>
    {details.warnings.map(warning => <p key={warning} className={styles.warningLine}><WarningIcon />{warning}</p>)}
    <div className={own.tiles} role="group" aria-label="Settings">
      {settings.map(setting => <SettingTile key={setting.key} archive={archive} setting={setting} details={details} busy={busy}
        onApply={value => edit({ [setting.key]: value } as PlayerPatch, true)} />)}
    </div>
    <EditStatus note={note} />
    <NeedsStatus details={details} loading={waiting} />
    {mask && typeof details.channelFlags === "number" && <section className={styles.section} aria-label="Channels">
      <SectionHeading title="Channels" hint={mask.hint} />
      <ChannelToggles mask={details.channelFlags} streamed={details.streamedChannels} busy={busy || !mask.editable}
        onToggle={next => { void edit({ channelFlags: next }); }} />
    </section>}
    {details.streamChannels && <section className={styles.section} aria-label="Stream channels">
      <SectionHeading title="Stream channels" hint="The DS's hardware channels it plays a stream on, in the order of the stream's channels" />
      <ChannelToggles mask={details.streamChannels.reduce((all, channel) => all | 1 << channel, 0)} streamed={[]} busy onToggle={() => {}} streams />
    </section>}
    {details.needs && details.needs.unplayableCount > 0 && <Unplayable archive={archive} needs={details.needs} />}
    {details.needs && details.needs.unloadedCount > 0 && <Unloaded archive={archive} needs={details.needs} />}
    <ItemSounds archive={archive} title="Sounds" sounds={details.sounds} chip={{ key: "player", name: details.name }}
      none="No sounds use this player." />
  </DetailsPane>;
}

/** A setting as a tile: its value, edited in place, over what the player's sounds need of it */
function SettingTile({ archive, setting, details, busy, onApply }: {
  archive: ArchiveTab; setting: PlayerSetting; details: PlayerDetails; busy: boolean; onApply(value: number): Promise<string | null>;
}) {
  const value = details[setting.key];
  const needs = details.needs;
  let shown: ReactNode = null;
  let need: ReactNode = null;
  if (setting.key === "channelFlags" && typeof value === "number") {
    const allowed = maskChannels(value).length;
    shown = <span className={own.value}>{value === 0 ? "Any" : allowed === CHANNELS ? "All 16" : <>{allowed}<span className={own.unit}>of 16</span></>}</span>;
    if (needs?.channels) {
      need = <Need archive={archive} has={allowed} needed={needs.channels.count} sound={needs.channels.sound} text={`Needs ${needs.channels.count}`}
        hint="The most channels a sequence of it takes, one for each of its tracks" />;
    }
  } else if (Array.isArray(value)) {
    shown = <span className={own.value}>{value.length ? channelRanges(value) : "None"}</span>;
    if (needs?.channels) {
      need = <Need archive={archive} has={value.length} needed={needs.channels.count} sound={needs.channels.sound} text={`Needs ${needs.channels.count}`}
        hint="The most channels a stream of it has" />;
    }
  } else if (typeof value === "number") {
    const heap = setting.key === "heapSize";
    shown = <EditableValue label={setting.label} value={value} busy={busy} editable={setting.editable}
      format={number => String(number)}
      shown={<span className={own.value}>{heap ? value ? <>{formatBytes(value)}<span className={own.unit}>{value.toLocaleString("en-US")} bytes</span></> : "None"
        : value.toLocaleString("en-US")}</span>}
      parse={text => heap ? parseBytes(text, setting.max, setting.label) : parseCount(text, setting.max, setting.label)}
      onApply={onApply} />;
    if (heap && needs && details.plays !== "streams") {
      need = needs.heap.size ? <Need archive={archive} has={value} needed={needs.heap.size} sound={needs.heap.sound} text={`Largest ${formatBytes(needs.heap.size)}`}
        hint="The most heap any of its sounds takes for files no group loads. The game may load them itself." maybe />
        : <p className={own.need} title="Groups load the files of every sound it plays">Groups load every file</p>;
    }
  } else {
    return null;
  }
  return <div className={own.tile} title={setting.hint}>
    <span className={own.label}>{setting.label}</span>
    <span className={own.summary}>{setting.summary}</span>
    <div className={own.shown}>{shown}</div>
    {need}
  </div>;
}

/** What the sounds need of a setting as a meter of how much of it the player has. maybe marks a
    need the game may meet itself, which shows without a warning. */
function Need({ archive, has, needed, sound, text, hint, maybe }: {
  archive: ArchiveTab; has: number; needed: number; sound: PlayerSound | null; text: string; hint: string; maybe?: boolean;
}) {
  if (!needed) return <p className={own.need} title={hint}>Needs none</p>;
  const short = has < needed ? maybe ? "maybe" : "short" : undefined;
  return <div className={own.needs} data-short={short} title={hint}>
    <span className={own.meter}><span style={{ width: `${Math.min(1, has / needed) * 100}%` }} /></span>
    <p className={own.need}>{short === "short" && <WarningIcon />}{text}{sound && <span className={own.soundCell}>for <SoundLink archive={archive} sound={sound} /></span>}</p>
  </div>;
}

/** Whether the sounds' needs are met, or why they're missing */
function NeedsStatus({ details, loading }: { details: PlayerDetails; loading: boolean }) {
  if (!details.sounds.count) return null;
  const needs = details.needs;
  if (!needs) {
    return <p className={own.status} role="status">{loading ? "Loading…" : "Couldn't calculate requirements while the archive was changing."}</p>;
  }
  if (needs.unloadedCount || needs.unplayableCount) return null;
  return <p className={own.fits}><CheckCircleIcon />Requirements met.</p>;
}

/** The DS's 16 channels as toggles, one edit each, grouped by what they play besides samples.
    The last channel can't be turned off because a mask of 0 means any. Channels that stream
    players use are marked. streams shows a player of streams' channels, read-only. */
function ChannelToggles({ mask, streamed, busy, onToggle, streams }: {
  mask: number; streamed: number[]; busy: boolean; onToggle(mask: number): void; streams?: boolean;
}) {
  const on = new Set(streams ? Array.from({ length: CHANNELS }, (_, channel) => channel).filter(channel => mask & 1 << channel) : maskChannels(mask));
  const taken = new Set(streamed);
  return <div className={own.channelPicker}>
    <div className={own.channels} role="group" aria-label="Channels" data-streams={streams || undefined}>
      {Array.from({ length: CHANNELS }, (_, channel) => {
        const next = toggleChannel(mask, channel);
        const pressed = on.has(channel);
        const hint = [`Channel ${channel}: ${channelHardware(channel)}`, taken.has(channel) ? "A player of streams plays on it, which locks it while a stream plays" : "",
          !streams && next === null ? "A player takes one channel at least: none would let its sequences take any" : ""].filter(Boolean).join("\n");
        return <button key={channel} type="button" className={own.channel} aria-pressed={pressed} disabled={busy || next === null}
          data-streamed={taken.has(channel) || undefined} title={hint} onClick={() => { if (next !== null) onToggle(next); }}>{channel}</button>;
      })}
      {CHANNEL_GROUPS.map(group => <span key={group.label} className={own.group} style={{ gridColumn: `${group.from + 1} / ${group.to + 2}` }}>{group.label}</span>)}
    </div>
    {(!streams && mask === 0 || streamed.length > 0) && <div className={own.legend}>
      {!streams && mask === 0 && <span>Any channel: the archive stores 0</span>}
      {streamed.length > 0 && <span><span className={own.streamMark} />Streams play here too</span>}
    </div>}
  </div>;
}

/** The DS sounds the player lacks channels for, which don't play on it */
function Unplayable({ archive, needs }: { archive: ArchiveTab; needs: PlayerNeeds }) {
  const title = "Too few channels";
  return <section className={styles.section} aria-label={title}>
    <SectionHeading title={title} count={needs.unplayableCount}
      hint="Sounds that take more channels than it allows, or play instruments on the PSG or noise channels it doesn't allow" />
    <ShortfallTable archive={archive} rows={needs.unplayable} count={needs.unplayableCount} column="Channels" tone="short"
      value={lack => lack.channels || DASH} />
  </section>;
}

/** The sounds whose files no group loads and that outgrow the player's heap. The game may load
    them itself, so they show without a warning. */
function Unloaded({ archive, needs }: { archive: ArchiveTab; needs: PlayerNeeds }) {
  const title = "Not loaded by groups";
  return <section className={styles.section} aria-label={title}>
    <SectionHeading title={title} count={needs.unloadedCount} hint="Sounds with files no group loads that are larger than its heap" />
    <p className={own.note}>The game may load these itself. Otherwise each needs the heap size shown.</p>
    <ShortfallTable archive={archive} rows={needs.unloaded} count={needs.unloadedCount} column="Heap"
      value={lack => lack.heap ? formatBytes(lack.heap) : DASH} />
  </section>;
}

function ShortfallTable({ archive, rows, count, column, value, tone }: {
  archive: ArchiveTab; rows: PlayerShortfall[]; count: number; column: string; value(lack: PlayerShortfall): ReactNode; tone?: "short";
}) {
  const more = moreThan(count, rows.length);
  return <>
    <div className={own.tableCard}>
      <table className={styles.table}>
        <colgroup><col style={{ width: 48 }} /><col /><col style={{ width: 84 }} /></colgroup>
        <thead><tr><th data-align="end">ID</th><th>Sound</th><th data-align="end">{column}</th></tr></thead>
        <tbody>
          {rows.map(lack => <tr key={lack.sound.soundId} title={lack.messages.join("\n")}>
            <td data-align="end" className={styles.muted}>{lack.sound.soundId}</td>
            <td><span className={own.soundCell}><SoundLink archive={archive} sound={lack.sound} />
              {tone && lack.lacks.filter((kind): kind is keyof typeof LACKS => kind in LACKS).map(kind => <span key={kind} className={own.lack}
                title={`It plays instruments on the ${LACKS[kind]} channels, of which the player allows none`}>No {LACKS[kind]}</span>)}</span></td>
            <td data-align="end" data-short={tone === "short" && lack.lacks.includes("channels") || undefined}>{value(lack)}</td>
          </tr>)}
        </tbody>
      </table>
    </div>
    {more && <p className={styles.more}>{more}</p>}
  </>;
}
