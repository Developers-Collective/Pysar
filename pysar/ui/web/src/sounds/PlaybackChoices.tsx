import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import type { PreviewSelection } from "../../shared/playback";
import { DiceIcon, MixerIcon } from "../icons";
import type { PlayerState, SoundPlayer } from "./SoundPlayer";
import styles from "./PlayerBar.module.css";

/** Track and variation choices for the playing sound. Each is a small button beside Loop that
    opens a popover, so the position slider keeps its room. They appear once the host reports
    options for the sound. */
export function PlaybackChoices({ player, state }: { player: SoundPlayer; state: PlayerState }) {
  // A popover stays open until its button or Escape closes it. It stays open across sounds and
  // shows the next sound's choices once it has them.
  const [open, setOpen] = useState<"tracks" | "variations" | null>(null);
  // Also rerun when the options are cleared. An edit does that without changing the status.
  useEffect(() => {
    player.prepareOptions();
  }, [player, state.documentId, state.sound?.sound_id, state.status, state.options]);
  const options = state.options;
  if (!options) return null;
  const toggle = (choice: "tracks" | "variations") => setOpen(current => current === choice ? null : choice);
  return <>
    {options.tracks.length > 1 && <TrackMixer player={player} state={state} open={open === "tracks"} onToggle={() => toggle("tracks")} />}
    {options.variations.length > 0 && <VariationPicker player={player} state={state} open={open === "variations"} onToggle={() => toggle("variations")} />}
  </>;
}

interface ChoiceProps { player: SoundPlayer; state: PlayerState; open: boolean; onToggle(): void }

function withTracks(selection: PreviewSelection, tracks: number[] | undefined): PreviewSelection {
  return { ...draftOf(selection), ...(selection.variation ? { variation: selection.variation } : {}), ...(tracks ? { tracks } : {}) };
}

function withVariation(selection: PreviewSelection, variation: string | undefined): PreviewSelection {
  return { ...draftOf(selection), ...(variation ? { variation } : {}), ...(selection.tracks ? { tracks: selection.tracks } : {}) };
}

/** The sequence draft part of a selection. Choosing tracks or a variation keeps it. */
function draftOf(selection: PreviewSelection): PreviewSelection {
  return selection.sequenceDraft ? { sequenceDraft: selection.sequenceDraft } : {};
}

function TrackMixer({ player, state, open, onToggle }: ChoiceProps) {
  const tracks = state.options!.tracks;
  const all = tracks.map(track => track.id);
  const heard = state.selection.tracks ?? all;
  const sequence = state.sound?.sound_type === "SEQ";
  // A track lights up while it has keys down.
  const playing = useMemo(() => new Set(state.noteTracks.filter(track => /[^0]/.test(track.keys)).map(track => track.track)),
    [state.noteTracks]);
  const subset = heard.length < all.length;

  function hear(next: number[]) {
    const sorted = all.filter(id => next.includes(id));
    if (!sorted.length) return;
    player.selectPlayback(withTracks(state.selection, sorted.length === all.length ? undefined : sorted));
  }
  // The tracks heard before a solo, restored when the solo ends like on a mixer. Soloing
  // another track keeps it. Muting or Hear all resets it.
  const soundKey = `${state.documentId}/${state.sound?.sound_id}/${state.selection.sequenceDraft ?? ""}`;
  const beforeSolo = useRef<{ sound: string; tracks: number[] } | null>(null);
  const remembered = () => beforeSolo.current?.sound === soundKey ? beforeSolo.current.tracks : null;
  function mute(id: number) {
    beforeSolo.current = null;
    hear(heard.includes(id) ? heard.filter(other => other !== id) : [...heard, id]);
  }
  function solo(id: number) {
    if (heard.length === 1 && heard[0] === id) {
      const before = remembered() ?? all;
      beforeSolo.current = null;
      hear(before);
      return;
    }
    if (!remembered()) beforeSolo.current = { sound: soundKey, tracks: heard };
    hear([id]);
  }
  function hearAll() {
    beforeSolo.current = null;
    hear(all);
  }

  return <ChoicePopover label="Tracks" title={subset ? `${heard.length} of ${tracks.length} tracks heard` : "Mute or solo tracks"}
    active={subset} badge={subset ? String(heard.length) : null} icon={<MixerIcon />} open={open} onToggle={onToggle}>
    <div className={styles.choiceHeader}>
      <div><strong>Tracks</strong><span>{subset ? `${heard.length} of ${tracks.length} heard` : `All ${tracks.length} heard`}</span></div>
      <button type="button" className={styles.choiceAction} disabled={!subset} onClick={hearAll}>Hear all</button>
    </div>
    {/* Two columns for many tracks to avoid scrolling */}
    <div className={styles.mixer} data-columns={tracks.length > 8 ? 2 : 1} role="group" aria-label="Tracks">
      {tracks.map(track => {
        const muted = !heard.includes(track.id);
        const soloed = heard.length === 1 && heard[0] === track.id && all.length > 1;
        return <div key={track.id} className={styles.strip} data-muted={muted}>
          {sequence
            ? <span className={styles.led} data-on={!muted && playing.has(track.id)} aria-hidden="true" />
            : <span className={styles.channels} title={`Channels ${track.channels.map(channel => channel + 1).join(", ")}`}>
                {track.channels.length === 1 ? "M" : track.channels.length === 2 ? "St" : track.channels.length}
              </span>}
          <span className={styles.stripName}>{track.label}</span>
          <button type="button" className={styles.mute} aria-pressed={muted} aria-label={`Mute ${track.label}`}
            title={muted ? `Unmute ${track.label}` : `Mute ${track.label}`}
            disabled={!muted && heard.length === 1} onClick={() => mute(track.id)}>M</button>
          <button type="button" className={styles.solo} aria-pressed={soloed} aria-label={`Solo ${track.label}`}
            title={soloed ? `Unsolo ${track.label}` : `Solo ${track.label}`} onClick={() => solo(track.id)}>S</button>
        </div>;
      })}
    </div>
  </ChoicePopover>;
}

function VariationPicker({ player, state, open, onToggle }: ChoiceProps) {
  const options = state.options!;
  // Variation 1 is the sound as the game starts it, without any of the game's choices.
  const items = useMemo(() => [{ id: undefined, label: "Variation 1", description: "As the game starts it" },
    ...options.variations.map(variation => ({ ...variation, id: variation.id as string | undefined }))], [options.variations]);
  const current = Math.max(0, items.findIndex(item => item.id === state.selection.variation));
  const [filter, setFilter] = useState("");
  const list = useRef<HTMLDivElement>(null);
  const shown = useMemo(() => {
    const words = filter.trim().toLowerCase();
    return words ? items.filter(item => `${item.label} ${item.description}`.toLowerCase().includes(words)) : items;
  }, [items, filter]);

  function choose(index: number) {
    const item = items[(index + items.length) % items.length];
    if (item) player.selectPlayback(withVariation(state.selection, item.id));
  }
  // Arrow keys step through the variations while they play.
  function onKeyDown(event: ReactKeyboardEvent) {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    const index = shown.indexOf(items[current]!);
    const next = shown[Math.min(shown.length - 1, Math.max(0, (index < 0 ? -1 : index) + (event.key === "ArrowDown" ? 1 : -1)))];
    if (next) choose(items.indexOf(next));
  }
  useEffect(() => {
    list.current?.querySelector<HTMLElement>("[aria-selected='true']")?.scrollIntoView({ block: "nearest" });
  }, [current, shown]);

  return <ChoicePopover label="Variations" title={current ? `${items[current]!.label}: ${items[current]!.description}` : "Choose a variation"}
    active={current > 0} badge={current > 0 ? String(current + 1) : null} icon={<DiceIcon />} wide onKeyDown={onKeyDown}
    open={open} onToggle={onToggle}>
    <div className={styles.choiceHeader}>
      <div><strong>Variations</strong><span>{current + 1} of {items.length}</span></div>
      <div className={styles.stepper}>
        <button type="button" aria-label="Previous variation" title="Previous variation (↑)" onClick={() => choose(current - 1)}>‹</button>
        <button type="button" aria-label="Random variation" title="Play random variation" onClick={() => {
          const others = items.length > 1 ? items.length - 1 : 1;
          choose((current + 1 + Math.floor(Math.random() * others)) % items.length);
        }}><DiceIcon /></button>
        <button type="button" aria-label="Next variation" title="Next variation (↓)" onClick={() => choose(current + 1)}>›</button>
      </div>
    </div>
    {items.length > 12 && <input className={styles.choiceFilter} type="search" placeholder="Filter variations" aria-label="Filter variations"
      value={filter} onChange={event => setFilter(event.target.value)} />}
    <div ref={list} className={styles.choiceList} role="listbox" aria-label="Variations">
      {shown.map(item => {
        const index = items.indexOf(item);
        return <button key={item.id ?? ""} type="button" role="option" aria-selected={index === current} className={styles.variation}
          onClick={() => choose(index)}>
          <span>{item.label}</span><small>{item.description}</small>
        </button>;
      })}
      {!shown.length && <p>No variation matches.</p>}
    </div>
    {!options.complete && <p>Loading…</p>}
  </ChoicePopover>;
}

/** A button beside Loop with a popover below it */
function ChoicePopover({ label, title, active, badge, icon, wide, open, onToggle, onKeyDown, children }: {
  label: string; title: string; active: boolean; badge: string | null; icon: ReactNode; wide?: boolean;
  open: boolean; onToggle(): void; onKeyDown?: (event: ReactKeyboardEvent) => void; children: ReactNode;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  // Focus the popover only when its button opens it. Reappearing for the next sound must not
  // steal focus from the sound list.
  const focusOnOpen = useRef(false);
  const id = useId();
  useEffect(() => {
    if (open && focusOnOpen.current) popup.current?.focus();
    focusOnOpen.current = false;
  }, [open]);

  return <div className={styles.choices} onKeyDown={event => {
    if (event.key === "Escape" && open) { event.preventDefault(); event.stopPropagation(); onToggle(); trigger.current?.focus(); return; }
    if (open) onKeyDown?.(event);
  }}>
    <button ref={trigger} type="button" className={styles.choiceButton} aria-label={label} title={title} data-active={active}
      aria-haspopup="dialog" aria-expanded={open} aria-controls={id} onClick={() => { focusOnOpen.current = !open; onToggle(); }}>
      {icon}
      {badge && <span className={styles.badge} aria-hidden="true">{badge}</span>}
    </button>
    {/* One no-drag area for gui_lib's window drag, however many choices it lists */}
    {open && <div ref={popup} id={id} className={styles.choicePopup} data-wide={wide ?? false} data-no-drag role="dialog" aria-label={label} tabIndex={-1}>
      {children}
    </div>}
  </div>;
}
