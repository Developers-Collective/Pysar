import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from "react";
import { CheckCircleIcon, CloseIcon, PencilIcon } from "../icons";
import { moveBetweenRows, SectionHeading, TypePill, useShowSound } from "../sidebar/PanelParts";
import panel from "../sidebar/panel.module.css";
import type { ArchiveTab } from "../shell/useArchiveTabs";
import { archiveCache } from "../shell/archiveCaches";
import { writeChip } from "../sounds/soundSearch";
import { moreThan, type Parsed } from "./listDetailModel";
import { useViewActions } from "./viewActions";
import styles from "./ListDetail.module.css";

// List and details parts for the Groups and Players views, styled like the sound list. Their
// data refetches after each edit, undo and redo (useHostFetch.ts).

export interface Column<T> {
  key: string;
  title: string;
  /** Grid track, like 64px or minmax(120px, 1fr) */
  width: string;
  hint?: string;
  /** Align to the end, for numbers */
  end?: boolean;
  /** Hidden when the list is narrow */
  optional?: boolean;
  cell(row: T): ReactNode;
}

/** The items as a listbox with column headings. Focusing a row selects it. */
export function ItemList<T extends { index: number; label: string }>({ label, columns, rows, selected, onSelect, empty }: {
  label: string; columns: Column<T>[]; rows: T[]; selected: number | null; onSelect(index: number): void; empty?: ReactNode;
}) {
  const list = useRef<HTMLDivElement>(null);
  // Keep the selected row in view when it comes back or survives a filter change
  useEffect(() => {
    list.current?.querySelector<HTMLElement>("[aria-selected='true']")?.scrollIntoView({ block: "nearest" });
  }, [selected]);
  const style = {
    "--columns": columns.map(column => column.width).join(" "),
    "--columns-narrow": columns.filter(column => !column.optional).map(column => column.width).join(" "),
  } as CSSProperties;
  const onKeyDown = (event: KeyboardEvent) => moveBetweenRows(event, list.current, "[data-row]");
  return <div ref={list} className={styles.list} role="listbox" aria-label={label} style={style} onKeyDown={onKeyDown}>
    <div className={`${styles.row} ${styles.columns}`} aria-hidden="true">
      {columns.map(column => <span key={column.key} title={column.hint} data-align={column.end ? "end" : undefined}
        data-optional={column.optional || undefined}>{column.title}</span>)}
    </div>
    {rows.length === 0 ? <p className={styles.nothing}>{empty}</p>
      : rows.map((row, at) => {
        const chosen = row.index === selected;
        return <div key={row.index} className={`${styles.row} ${styles.item}`} role="option" aria-selected={chosen} data-row=""
          tabIndex={chosen || (selected === null && at === 0) ? 0 : -1} aria-label={`${row.label}, ID ${row.index}`}
          onFocus={() => { if (!chosen) onSelect(row.index); }} onClick={() => onSelect(row.index)}>
          {columns.map(column => <span key={column.key} data-align={column.end ? "end" : undefined} data-optional={column.optional || undefined}>
            {column.cell(row)}</span>)}
        </div>;
      })}
  </div>;
}

/** An item's name in the list, dimmed when it's only a generated label */
export function ItemName({ name, label }: { name: string | null; label: string }) {
  return <span className={`${styles.cellText} ${name ? "" : styles.unnamed}`} title={label}>{label}</span>;
}

/** The selected item's details pane */
export function DetailsPane({ label, busy, children }: { label: string; busy?: boolean; children: ReactNode }) {
  return <aside className={styles.details} aria-label={label} aria-busy={busy || undefined}>
    <div className={styles.detailsBody}>{children}</div>
  </aside>;
}

/** The details heading with the item's name, ID and inline rename. onRename resolves with the
    host's refusal (e.g. safe mode keeps the game's names), or null. */
export function DetailsTitle({ name, label, index, onRename, busy, children }: {
  name: string | null; label: string; index: number; onRename?: (name: string) => Promise<string | null>; busy?: boolean; children?: ReactNode;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState("");
  // Drop the draft for another item, or after a rename landed
  useEffect(() => { setDraft(null); setError(""); }, [index, name]);
  async function apply() {
    if (draft === null || !onRename) return;
    const text = draft.trim();
    if (!text) { setError("Enter a name."); return; }
    if (text === name) { setDraft(null); return; }
    const refused = await onRename(text);
    if (refused) setError(refused);
    else { setDraft(null); setError(""); }
  }
  return <>
    <div className={styles.detailsHead}>
      {draft === null ? <>
        <h2 className={`${styles.detailsName} ${name ? "" : styles.unnamed}`}>{label}</h2>
        <span className={styles.detailsId}>ID {index}</span>
        <span className={styles.headActions}>
          {children}
          {onRename && <button type="button" className={styles.editButton} disabled={busy} aria-label="Rename" title="Rename"
            onClick={() => { setDraft(name ?? ""); setError(""); }}><PencilIcon /></button>}
        </span>
      </> : <form className={styles.rename} onSubmit={event => { event.preventDefault(); void apply(); }}>
        <input className={styles.input} aria-label="Name" value={draft} autoFocus spellCheck={false} aria-invalid={Boolean(error) || undefined}
          disabled={busy} onChange={event => { setDraft(event.target.value); setError(""); }}
          onKeyDown={event => { if (event.key === "Escape") { event.stopPropagation(); setDraft(null); setError(""); } }} />
        <button type="submit" className={panel.button} data-small="" data-primary="" disabled={busy}>Rename</button>
        <button type="button" className={panel.button} data-small="" disabled={busy} onClick={() => { setDraft(null); setError(""); }}>Cancel</button>
      </form>}
    </div>
    {error && <p className={styles.status} data-error="" role="alert">{error}</p>}
  </>;
}

/** The last edit's error or message */
export function EditStatus({ note }: { note: { text: string; error: boolean } | null }) {
  if (!note) return null;
  return <p className={styles.status} data-error={note.error || undefined} role={note.error ? "alert" : "status"}>{note.text}</p>;
}

export function Facts({ label, children }: { label?: string; children: ReactNode }) {
  return <dl className={styles.facts} aria-label={label}>{children}</dl>;
}

export function Fact({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return <div title={hint}><dt>{label}</dt><dd>{children}</dd></div>;
}

/** A setting's value with an inline editor. format gives the field's text and parse reads it
    back. Enter or Apply sends one edit, and onApply resolves with the error or null. Esc
    cancels. */
export function EditableValue({ label, value, format, shown, parse, onApply, busy, editable = true }: {
  label: string; value: number; format(value: number): string; shown: ReactNode; parse(text: string): Parsed;
  onApply(value: number): Promise<string | null>; busy?: boolean; editable?: boolean;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState("");
  useEffect(() => { setDraft(null); setError(""); }, [value]);
  async function apply() {
    if (draft === null) return;
    const parsed = parse(draft);
    if ("error" in parsed) { setError(parsed.error); return; }
    if (parsed.value === value) { setDraft(null); return; }
    const refused = await onApply(parsed.value);
    if (refused) setError(refused);
    else { setDraft(null); setError(""); }
  }
  if (draft === null) {
    return <>
      <span>{shown}</span>
      {editable && <button type="button" className={styles.editButton} disabled={busy} aria-label={`Change ${label}`} title={`Change ${label.toLowerCase()}`}
        onClick={() => { setDraft(format(value)); setError(""); }}><PencilIcon /></button>}
    </>;
  }
  return <form className={styles.edit} onSubmit={event => { event.preventDefault(); void apply(); }}>
    <input className={styles.input} aria-label={label} value={draft} autoFocus spellCheck={false} inputMode="numeric" disabled={busy}
      aria-invalid={Boolean(error) || undefined} onChange={event => { setDraft(event.target.value); setError(""); }}
      onKeyDown={event => { if (event.key === "Escape") { event.stopPropagation(); setDraft(null); setError(""); } }} />
    <button type="submit" className={panel.button} data-small="" data-primary="" disabled={busy}><CheckCircleIcon />Apply</button>
    <button type="button" className={panel.button} data-small="" disabled={busy} onClick={() => { setDraft(null); setError(""); }}>Cancel</button>
    {error && <span className={styles.status} data-error="" role="alert">{error}</span>}
  </form>;
}

export interface SoundRef { soundId: number; name: string; type: string }

/** An item's sounds: the count, the first few as links, and Show Its Sounds to search the sound
    list for the item (chip, like group:GRP_SE). Unnamed items can't be searched for. */
export function ItemSounds({ archive, title, hint, sounds, chip, none }: {
  archive: ArchiveTab; title: string; hint?: string; sounds: { count: number; first: SoundRef[] };
  chip: { key: "group" | "player"; name: string | null }; none: string;
}) {
  const showSound = useShowSound(archive.id);
  const actions = useViewActions();
  const query = chip.name ? writeChip({ key: chip.key, value: chip.name }) : null;
  const more = moreThan(sounds.count, sounds.first.length);
  return <section className={styles.section} aria-label={title}>
    <SectionHeading title={title} count={sounds.count} hint={hint} actions={sounds.count > 0 && <button type="button" className={panel.button} data-small=""
      disabled={!query} title={query ? `The sound list, searched for ${query}` : "Only an item with a name can be searched for"}
      onClick={() => { if (query) actions.showSounds(archive.id, query); }}>Show sounds</button>} />
    {sounds.count === 0 ? <p className={styles.aside}>{none}</p> : <>
      <ul className={panel.card}>
        {sounds.first.map(sound => <li key={sound.soundId} className={panel.cardRow}>
          <button type="button" className={`${panel.rowButton} ${styles.soundRow}`} disabled={!showSound} data-row=""
            onClick={() => showSound?.(sound.soundId)}>
            <span className={styles.soundId}>{sound.soundId}</span>
            <TypePill type={sound.type} />
            <span className={styles.soundText}>{sound.name}</span>
          </button>
        </li>)}
      </ul>
      {more && <p className={styles.more}>{more}{query ? ": Show sounds lists them all." : "."}</p>}
    </>}
  </section>;
}

/** A sound name that shows the sound in the sound list when clicked */
export function SoundLink({ archive, sound }: { archive: ArchiveTab; sound: SoundRef }) {
  const showSound = useShowSound(archive.id);
  if (!showSound) return <>{sound.name}</>;
  return <button type="button" className={styles.link} onClick={() => showSound(sound.soundId)}>{sound.name}</button>;
}

/** A row's remove button, for its last cell */
export function RemoveButton({ label, onClick, disabled }: { label: string; onClick(): void; disabled?: boolean }) {
  return <button type="button" className={panel.iconButton} aria-label={label} title={label} disabled={disabled} onClick={onClick}><CloseIcon /></button>;
}

// Picked item per archive and view, for as long as the window is open
const picked = archiveCache<Map<string, number>>();

/** The picked item of a view, remembered for when the view shows again */
export function usePicked(view: string, archiveId: string): [number | null, (index: number) => void] {
  const remembered = () => picked.get(archiveId)?.get(view) ?? null;
  const [index, setIndex] = useState<number | null>(remembered);
  useEffect(() => { setIndex(remembered()); }, [view, archiveId]);
  return [index, (next: number) => {
    if (!picked.has(archiveId)) picked.set(archiveId, new Map());
    picked.get(archiveId)!.set(view, next);
    setIndex(next);
  }];
}
