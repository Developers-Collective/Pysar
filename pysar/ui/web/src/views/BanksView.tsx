import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { BankClipboard, BankDetails, BankImport, BankList, BankProgram, BankProgramsAdded, BankRegion, BankRegionsEdited, BankRow,
  BankUsage, BankWaveChoices, InstrumentFile } from "../../shared/banks";
import { useFileDrop } from "../dropping/fileDrops";
import { BankIcon, SearchIcon, WarningIcon } from "../icons";
import { usePlayingInput } from "../playing/playingInput";
import type { ArchiveTab } from "../shell/useArchiveTabs";
import { archiveCache } from "../shell/archiveCaches";
import { SidebarTakeover, useSidebarAccess } from "../shell/Sidebar";
import { errorMessage, isMac, shortcut } from "../common";
import { claimClipboard } from "../pasting/viewClipboard";
import { EmptyState, moveBetweenRows, ViewHeader } from "../sidebar/PanelParts";
import panel from "../sidebar/panel.module.css";
import { selectsAll } from "../sounds/selectionModel";
import { takeSelectAll } from "../sounds/soundSelection";
import { addRegion, moveKeyEdge, moveVelocityEdge, removeRegions, type RegionEdit } from "./bankEdits";
import { BankInspector, type BankCommands, type Structured } from "./BankInspector";
import { BankKeys, useBankAudition } from "./BankKeys";
import { BankMap, BankRegionList, type MapEditing, type Picking } from "./BankMap";
import { auditionKey, auditionVelocity, bankSummary, DEFAULT_VELOCITY, filterBanks, keyRegions, keySpan, listsKeys, pickRegions, programKeys,
  programKind, programUnused, programUsage, regionKeys, soundsText, sortBanks, DEFAULT_SORT, waveArchivesText, waveArchivesTitle, waveLabel,
  wavesByNumber, type WaveDrop } from "./banksModel";
import styles from "./BanksView.module.css";
import { keptAnswers, useHostFetch } from "./useHostFetch";

// Banks view (views/banks_view.py), laid out like Nintendo's SoundMaker: the archive's banks
// in a column, the picked bank's programs, then the picked program's regions on a map above the
// keys that play them. Drum sets show their regions as a list instead. Picked regions change
// in the inspector (BankInspector.tsx), which this view takes over in the right sidebar.
//
// Changing a program's regions (bankEdits.ts) sends all of them (desktop.setBankProgram) as one
// edit. A drag shows each step on the map and sends one edit when it ends. Waves come from the
// bank's wave archives (desktop.getBankWaveChoices) or WAV files. Programs copy to an app-wide
// clipboard and paste into any bank, also of another game. A preset of a DLS file or SoundFont
// imports as one program. Programs are added, copied, moved to another number and deleted as
// one edit each.
//
// Files dropped from the file manager add to the bank. WAVs dropped on a region make it play
// them. On keys nothing plays they add a key each, on the programs a program each. A DLS file
// or SoundFont dropped anywhere on the bank offers its presets.
//
// How the bank's sequences play it (desktop.getBankUsage) shades the keys and marks what nothing
// plays. It's fetched after the bank shows and kept per bank. Bank edits don't change it.
// The computer keyboard and MIDI play the picked program while the view shows (usePlayingInput).
//
// Banks export as DLS (the default), SoundFont or their native file. Importing a DLS or
// SoundFont replaces a bank's instruments as one undoable edit. Everything refetches after
// each edit.

export interface BanksViewProps { archive: ArchiveTab }

// Per-archive search and picked bank. Restored when the view comes back.
interface Kept { query: string; selected: number | null }
const kept = archiveCache<Kept>();
// Recent lists per archive, shown at once when the view comes back
const LISTS_KEPT = 8;
const lists = keptAnswers<BankList | null>(LISTS_KEPT);

/** The archive's banks (desktop.getBanks). undefined until the first answer, null from a host
    without it. */
function useBankList(archive: ArchiveTab): { list: BankList | null | undefined; error: string | null } {
  const { id, editRevision } = archive;
  const answer = useHostFetch<BankList | null>(id, String(editRevision), () => window.desktop.getBanks(id), { cache: lists });
  return { list: answer.value, error: answer.error };
}

/** A bank's details. The previous bank's stay until they arrive, with current false. That keeps
    the view from flashing empty while arrowing down the list. */
function useBankDetails(archive: ArchiveTab, index: number): { details: BankDetails | null; current: boolean; error: string | null } {
  const { id, editRevision } = archive;
  const [state, setState] = useState<{ key: string; details: BankDetails | null; error: string | null } | null>(null);
  const key = `${id}/${index}`;
  useEffect(() => {
    let live = true;
    void window.desktop.getBank(id, index).then(details => { if (live) setState({ key, details, error: null }); },
      reason => { if (live) setState({ key, details: null, error: errorMessage(reason) }); });
    return () => { live = false; };
  }, [id, index, editRevision, key]);
  const current = state?.key === key;
  return { details: state?.details ?? null, current, error: current ? state.error : null };
}

// Usage per archive and bank, shown at once when a bank comes back
const usages = archiveCache<Map<number, BankUsage | null>>();
// Wait before asking for usage. It can take a while and arrowing through banks shouldn't ask for each.
const USAGE_SETTLE_MS = 400;

/** How the bank's sequences play its programs (desktop.getBankUsage), null while unknown or from a
    host without it. Asks once the bank's details show and again after each change of the archive,
    since an edit elsewhere can change sequences. The host only reads the sequences that changed. */
function useBankUsage(archiveId: string, bankIndex: number, shown: boolean): BankUsage | null {
  const [state, setState] = useState<{ bank: number; usage: BankUsage | null } | null>(null);
  const [version, setVersion] = useState(0);
  useEffect(() => window.desktop.onArchiveChange(change => {
    if (change.id === archiveId) setVersion(value => value + 1);
  }), [archiveId]);
  useEffect(() => {
    if (!shown) return;
    let live = true;
    const timer = window.setTimeout(() => {
      void Promise.resolve().then(() => window.desktop.getBankUsage(archiveId, bankIndex)).then(usage => {
        if (!live) return;
        const kept = usages.get(archiveId) ?? new Map<number, BankUsage | null>();
        usages.set(archiveId, kept.set(bankIndex, usage));
        setState({ bank: bankIndex, usage });
      }, () => {});
    }, USAGE_SETTLE_MS);
    return () => { live = false; window.clearTimeout(timer); };
  }, [archiveId, bankIndex, shown, version]);
  return state?.bank === bankIndex ? state.usage : usages.get(archiveId)?.get(bankIndex) ?? null;
}

export function BanksView({ archive }: BanksViewProps) {
  // Keyed by archive so each archive's view has its own state
  return <ArchiveBanks key={archive.id} archive={archive} />;
}

function ArchiveBanks({ archive }: BanksViewProps) {
  const { list, error } = useBankList(archive);
  const remembered = kept.get(archive.id);
  const [query, setQuery] = useState(remembered?.query ?? "");
  const [selected, setSelected] = useState<number | null>(remembered?.selected ?? null);
  const column = useRef<HTMLDivElement>(null);
  const headingId = `banks-${archive.id}`;
  useEffect(() => { kept.set(archive.id, { query, selected }); }, [archive.id, query, selected]);

  const banks = list?.banks;
  const shown = useMemo(() => banks ? sortBanks(filterBanks(banks, query), DEFAULT_SORT) : [], [banks, query]);
  // The picked bank while the archive still has it, else the first one shown
  const picked = banks?.find(row => row.index === selected) ?? shown[0] ?? null;
  const pickedIndex = picked?.index ?? null;
  // The row Tab enters the list at: the picked one, else the first shown when the search hides it
  const focusIndex = shown.some(row => row.index === pickedIndex) ? pickedIndex : shown[0]?.index ?? null;
  useEffect(() => { if (picked && picked.index !== selected) setSelected(picked.index); }, [picked, selected]);
  // Scroll the remembered bank into view once the list arrives
  const listed = Boolean(banks?.length);
  useEffect(() => {
    if (listed) column.current?.querySelector<HTMLElement>('[data-bank-row][aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
  }, [listed]);

  const total = banks?.length ?? archive.summary.bank_count;
  const count = query.trim() && banks ? `${shown.length.toLocaleString("en-US")} of ${total.toLocaleString("en-US")}` : total;
  const programs = useMemo(() => banks?.reduce((sum, row) => sum + (row.programs ?? 0), 0) ?? 0, [banks]);

  const filter = banks && banks.length > 0 && <label className={styles.filter}>
    <SearchIcon />
    <input type="search" value={query} placeholder="Filter banks" aria-label="Filter banks by name, ID or wave archive" spellCheck={false}
      onChange={event => setQuery(event.target.value)}
      onKeyDown={event => {
        if (event.key === "Escape" && query) { event.preventDefault(); event.stopPropagation(); setQuery(""); }
        if (event.key === "ArrowDown") { event.preventDefault(); column.current?.querySelector<HTMLElement>("[data-bank-row][tabindex='0']")?.focus(); }
      }} />
  </label>;
  const header = <ViewHeader id={headingId} title="Banks" count={count} archive={archive} actions={filter || undefined} />;

  if (list === undefined || list === null || !banks?.length) {
    return <section className={panel.view} aria-labelledby={headingId}>{header}<div className={panel.body}>
      {list === null ? <EmptyState icon={<BankIcon />} title="Banks unavailable" />
        : error ? <p className={panel.status} data-error="" role="alert">Couldn't read the banks: {error}</p>
          : list === undefined ? <p className={panel.status} role="status">Loading…</p>
            : <EmptyState icon={<BankIcon />} title="No banks" />}
    </div></section>;
  }

  return <section className={panel.view} aria-labelledby={headingId}>
    {header}
    <div className={styles.layout}>
      <div ref={column} className={styles.column} role="listbox" aria-label="Banks"
        onKeyDown={event => moveBetweenRows(event, column.current, "[data-bank-row]")}>
        {shown.map(row => <BankListRow key={row.index} row={row} selected={row.index === pickedIndex}
          focusable={row.index === focusIndex} onSelect={() => setSelected(row.index)} />)}
        {!shown.length && <p className={styles.message}>No banks match “{query.trim()}”.</p>}
      </div>
      {picked ? <BankWorkspace archive={archive} row={picked} />
        : <div className={styles.workspace}><p className={`${panel.status} ${styles.status}`}>Select a bank.</p></div>}
    </div>
    <footer className={panel.footer}>
      <span>{query.trim() ? `Filtered from ${total.toLocaleString("en-US")} banks` : `${total.toLocaleString("en-US")} ${total === 1 ? "bank" : "banks"} · ${programs.toLocaleString("en-US")} programs`}</span>
      <span className={panel.shortcuts} title={`Up/Down: pick a bank or program. Arrows: move between regions. ${shortcut("A")}: pick all regions. Pinch or ${shortcut("scroll")}: zoom the keys`}>↑ ↓ Navigate · {isMac() ? "⌘" : "Ctrl"}/Shift-click regions to pick several</span>
    </footer>
  </section>;
}

function BankListRow({ row, selected, focusable, onSelect }: { row: BankRow; selected: boolean; focusable: boolean; onSelect(): void }) {
  return <div className={styles.bank} role="option" aria-selected={selected} data-bank-row="" data-error={row.error ? true : undefined}
    tabIndex={focusable ? 0 : -1} onFocus={onSelect} onClick={onSelect} title={waveArchivesTitle(row.waveArchives)}>
    <span className={styles.bankId}>{row.index}</span>
    <span className={styles.bankName} data-unnamed={!row.named || undefined}
      title={row.named ? row.name : `${row.name}: the archive doesn't name it`}>{row.name}</span>
    {row.error ? <span className={styles.warning} title={row.error} aria-label={`Can't be read: ${row.error}`}><WarningIcon /></span>
      : <span className={styles.bankCount} title={`${row.programs ?? 0} programs`}>{row.programs ?? "—"}</span>}
  </div>;
}

/** Result of the last export or import: a written file, an import with its warnings, or an error */
type Note = { text: string; error?: boolean; protected?: boolean; warnings?: string[] };
const WARNINGS_SHOWN = 4;

/** The note for an edit the bank stores differently than asked, null for none */
function editNote(result: { notes?: string[] }, bank: number): (Note & { bank: number }) | null {
  return result.notes?.length ? { text: "Changed to fit the bank:", warnings: result.notes, bank } : null;
}

function BankWorkspace({ archive, row }: { archive: ArchiveTab; row: BankRow }) {
  const { details, current, error } = useBankDetails(archive, row.index);
  const [program, setProgram] = useState<number | null>(null);
  const [picked, setPicked] = useState<number[]>([]);
  // Map or list, null for the program's own: a list for drum sets
  const [shape, setShape] = useState<"map" | "list" | null>(null);
  const [velocity, setVelocity] = useState(DEFAULT_VELOCITY);
  const [keysError, setKeysError] = useState<string | null>(null);
  const [noted, setNoted] = useState<(Note & { bank: number }) | null>(null);
  // An export or import can finish after another bank is picked. Its note stays with its bank.
  const note = noted?.bank === row.index ? noted : null;
  const [busy, setBusy] = useState(false);
  // Reset per-bank state when another bank is picked
  const [shownBank, setShownBank] = useState(row.index);
  if (shownBank !== row.index) {
    setShownBank(row.index);
    setProgram(null);
    setPicked([]);
    setShape(null);
    setNoted(null);
    setKeysError(null);
  }
  const audition = useBankAudition(archive.id, row.index, setKeysError);
  const inspector = useSidebarAccess("right");
  const waves = useMemo(() => wavesByNumber(details), [details]);
  const programsBox = useRef<HTMLDivElement>(null);
  // What the app-wide program clipboard holds, refreshed when the window gets focus
  const [clipboard, setClipboard] = useState<BankClipboard | null>(null);
  useEffect(() => {
    const look = () => { void window.desktop.getBankClipboard().then(setClipboard, () => {}); };
    look();
    window.addEventListener("focus", look);
    return () => window.removeEventListener("focus", look);
  }, []);
  // A DLS file or SoundFont whose presets are offered to import
  const [presets, setPresets] = useState<Extract<InstrumentFile, { token: string }> | null>(null);
  // Every wave the bank can play, for the inspector's wave picker
  const [choices, setChoices] = useState<{ key: string; answer: BankWaveChoices } | null>(null);
  const choicesKey = `${row.index}/${details?.editRevision ?? ""}`;
  useEffect(() => {
    let live = true;
    void window.desktop.getBankWaveChoices(archive.id, row.index).then(answer => { if (live) setChoices({ key: choicesKey, answer }); }, () => {});
    return () => { live = false; };
  }, [archive.id, row.index, choicesKey]);
  // The picked program's regions while a drag changes them, until the edit's details arrive
  const [draft, setDraft] = useState<BankRegion[] | null>(null);
  const dragged = useRef<BankRegion[] | null>(null);
  const shownRevision = details?.editRevision;
  useEffect(() => { setDraft(null); dragged.current = null; }, [shownRevision, program, row.index]);
  // Open the audio output as soon as a bank shows. The first key then sounds without delay.
  useEffect(() => { void window.desktop.preparePlayback(archive.id).catch(() => {}); }, [archive.id]);

  const programs = details?.programs ?? [];
  const playing = programs.find(each => each.number === program) ?? programs[0] ?? null;
  const asList = playing ? shape === "list" || (shape === null && listsKeys(playing)) : false;
  const shown = useMemo(() => playing && draft ? { ...playing, regions: draft } : playing, [playing, draft]);
  const pickedKeys = useMemo(() => regionKeys(shown, picked), [shown, picked]);
  const usage = useBankUsage(archive.id, row.index, Boolean(current && details && !details.error));
  // Another bank's usage may show while this one's details load
  const programUse = useMemo(() => current ? programUsage(usage, shown) : null, [current, usage, shown]);

  function pickProgram(number: number) {
    if (number === playing?.number) return;
    setProgram(number);
    setPicked([]);
    setShape(null);
  }
  function pickRegion(index: number, how: Picking) {
    setPicked(old => pickRegions(old, index, how));
    inspector?.show();
  }

  // The previous bank's details while the picked one loads: dimmed, not playable and not editable
  const ready = current ? details : null;
  const editable = Boolean(ready && !ready.error && ready.editProblem === null);
  // The keyboard and MIDI play the picked program while it shows
  const inputProgram = ready && playing ? playing.number : null;
  const [low, high] = (playing && programKeys(playing)) ?? [null, null];
  const input = useMemo(() => inputProgram === null ? null : {
    archiveId: archive.id, bankIndex: row.index, program: inputProgram, velocity, audition, onVelocity: setVelocity,
    range: low === null || high === null ? null : [low, high] as const,
  }, [inputProgram, archive.id, row.index, velocity, audition, low, high]);
  const inputKeys = usePlayingInput(input);
  const failed = (text: string, protectedError?: boolean) => {
    setNoted({ text, error: true, protected: protectedError, bank: row.index });
    setDraft(null);
    dragged.current = null;
  };

  /** Sends the picked program's regions, or none to delete it, as one edit described by action.
      Returns whether it was made. */
  async function setRegions(regions: BankRegion[] | null, action: string, next: number[] = []): Promise<boolean> {
    if (!playing || !ready) return false;
    try {
      const result = await window.desktop.setBankProgram(archive.id, row.index, playing.number, ready.editRevision, regions, action);
      if ("error" in result) { failed(result.error, result.protected); return false; }
      setNoted(editNote(result, row.index));
      setPicked(next);
      return true;
    } catch (reason) {
      failed(errorMessage(reason));
      return false;
    }
  }
  const commands: BankCommands | null = editable && playing && ready ? {
    setWave(pick) {
      void run(() => window.desktop.setBankRegionsWave(archive.id, row.index, playing.number, ready.editRevision, picked, pick), regionsEdited);
    },
    importWave() {
      void run(() => window.desktop.importBankWave(archive.id, row.index, playing.number, ready.editRevision, picked), regionsEdited);
    },
    replaceAudio(wave) {
      if (wave.waveArchive?.index === null || wave.waveArchive?.index === undefined || wave.index === null) return;
      void run(() => window.desktop.replaceWave(archive.id, wave.waveArchive!.index!, wave.index!), result => {
        if (result && "error" in result && result.error) failed(String(result.error));
      });
    },
    copyProgram() { void copyProgram(); },
    importKit(startKey) {
      void run(() => window.desktop.importBankKit(archive.id, row.index, playing.number, ready.editRevision, startKey),
        result => added(result, "Keys added."));
    },
    change(result: Structured, action: string) {
      if ("error" in result) { failed(result.error); return; }
      void setRegions(result.regions, action, result.picked);
    },
    async removeProgram() {
      if (await setRegions(null, "Delete")) setProgram(null);
    },
    async moveProgram(to: number, copy: boolean) {
      try {
        const result = await window.desktop.moveBankProgram(archive.id, row.index, playing.number, to, ready.editRevision, copy);
        if ("error" in result) { failed(result.error, result.protected); return; }
        setNoted(editNote(result, row.index));
        setProgram(to);
        setPicked([]);
      } catch (reason) {
        failed(errorMessage(reason));
      }
    },
  } : null;

  /** Applies an edit that added programs: picks the first and says what plays differently */
  function added(result: BankProgramsAdded | null, what: string) {
    if (result === null) return;
    if ("error" in result) { failed(result.error, result.protected); return; }
    setNoted(result.notes.length ? { text: `${what} Some of it plays differently here:`, warnings: result.notes, bank: row.index } : null);
    if (result.numbers.length) { setProgram(result.numbers[0]!); setPicked([]); }
  }
  async function run<T>(call: () => Promise<T>, then: (result: T) => void) {
    try {
      then(await call());
    } catch (reason) {
      failed(errorMessage(reason));
    }
  }
  const regionsEdited = (result: BankRegionsEdited | null) => {
    if (result === null) return;
    if ("error" in result) failed(result.error, result.protected);
    else setNoted(editNote(result, row.index));
  };

  /** Adds a program per WAV file, from at on if given. Asks for the files without paths. */
  function addWavePrograms(paths?: string[], at?: number) {
    if (!ready || !editable) return;
    void run(() => window.desktop.importBankPrograms(archive.id, row.index, ready.editRevision, paths, at),
      result => added(result, "Programs added."));
  }
  /** Offers the presets of a DLS file or SoundFont. Asks for the file without paths. */
  function readPresets(paths?: string[]) {
    void run(() => window.desktop.readInstrumentFile(archive.id, paths), read => {
      if (read === null) return;
      if ("error" in read) failed(read.error);
      else setPresets(read);
    });
  }
  /** Makes regions play dropped WAV files, or adds a key per file from a key on */
  function dropWaves(paths: string[], drop: WaveDrop) {
    if (!commands || !playing || !ready) return;
    if (drop.kind === "regions") {
      void run(() => window.desktop.importBankWave(archive.id, row.index, playing.number, ready.editRevision, drop.regions, paths), result => {
        regionsEdited(result);
        if (result && !("error" in result)) setPicked(drop.regions);
      });
    } else {
      void run(() => window.desktop.importBankKit(archive.id, row.index, playing.number, ready.editRevision, drop.key, paths),
        result => added(result, "Keys added."));
    }
  }
  /** Plays region index of the picked program while it's held, null to stop */
  function playRegion(index: number | null) {
    audition.release("region");
    const region = index === null ? undefined : shown?.regions[index];
    if (region && playing) audition.press("region", playing.number, auditionKey(region), auditionVelocity(region, velocity));
  }
  function pickAll() {
    if (!shown?.regions.length) return;
    setPicked(shown.regions.map((_, index) => index));
    inspector?.show();
  }

  // DLS files and SoundFonts dropped anywhere on the bank, WAVs on the programs too
  const instrumentDrop = useFileDrop<HTMLDivElement>(paths => readPresets(paths),
    { extensions: [".dls", ".sf2"], disabled: !editable || !ready?.canImport });
  /** Number after the program row under point. New programs go from there on. */
  const programAfter = (point: { x: number; y: number }) => {
    const under = document.elementFromPoint(point.x, point.y)?.closest<HTMLElement>("[data-program-row]");
    return under?.dataset.number ? Number(under.dataset.number) + 1 : undefined;
  };
  // The programs take instruments too. On Windows an instrument may look like a WAV during the drag.
  const programsDrop = useFileDrop<HTMLDivElement>((paths, point) => {
    const instruments = paths.filter(path => /\.(dls|sf2)$/i.test(path));
    const wavs = paths.filter(path => !instruments.includes(path));
    if (instruments.length && ready?.canImport) readPresets(instruments.slice(0, 1));
    if (wavs.length) addWavePrograms(wavs, programAfter(point));
  }, { extensions: [".wav", ".dls", ".sf2"], disabled: !editable });
  const dropAfter = programsDrop.over && programsDrop.certain && programsDrop.point ? programAfter(programsDrop.point) : undefined;
  const programsDropRef = programsDrop.ref;
  const programsRef = useCallback((element: HTMLDivElement | null) => {
    programsBox.current = element;
    programsDropRef(element);
  }, [programsDropRef]);

  // Select All picks the program's regions while the editor has focus. ⌘A may never reach the
  // page as a key on macOS: the menu's select-all starts with a selectstart on body.
  const editor = useRef<HTMLElement | null>(null);
  const latestPickAll = useRef(pickAll);
  latestPickAll.current = pickAll;
  useEffect(() => {
    function selectStart(event: Event) {
      if (event.target !== document.body && event.target !== document.documentElement) return;
      if (!editor.current?.contains(document.activeElement)) return;
      event.preventDefault();
      latestPickAll.current();
    }
    document.addEventListener("selectstart", selectStart);
    const untake = takeSelectAll(() => latestPickAll.current());
    return () => { document.removeEventListener("selectstart", selectStart); untake(); };
  }, []);

  async function copyProgram() {
    if (!playing) return;
    await run(() => window.desktop.copyBankPrograms(archive.id, row.index, [playing.number]), copied => {
      if ("error" in copied) { failed(copied.error); return; }
      setClipboard(copied);
      setNoted({ text: `Program ${playing.number} copied.`, bank: row.index });
    });
  }
  async function pastePrograms(at: number | null) {
    if (!ready || !editable) return;
    await run(() => window.desktop.pasteBankPrograms(archive.id, row.index, ready.editRevision, at),
      result => added(result, `Pasted ${clipboard?.programs.length === 1 ? "a program" : "programs"} from ${clipboard?.source ?? "the clipboard"}.`));
  }

  // Edit > Copy and Paste copy the picked program and paste programs while the view shows
  const clipboardCommands = useRef({ copy: () => {}, paste: () => {} });
  clipboardCommands.current = { copy: () => void copyProgram(), paste: () => void pastePrograms(null) };
  useEffect(() => claimClipboard({ copy: () => clipboardCommands.current.copy(), paste: () => clipboardCommands.current.paste() }), []);

  async function addProgram() {
    if (!ready || !editable) return;
    const wave = (playing && (playing.regions[picked[0] ?? 0] ?? playing.regions[0])?.wave) ?? ready.waves[0]?.number;
    if (wave === undefined) { failed("No waves available. Add a WAV file first."); return; }
    try {
      const result = await window.desktop.addBankProgram(archive.id, row.index, ready.editRevision, wave);
      if ("error" in result) { failed(result.error, result.protected); return; }
      setNoted(null);
      setProgram(result.number);
      setPicked([]);
    } catch (reason) {
      failed(errorMessage(reason));
    }
  }

  const editing: MapEditing | undefined = commands && playing ? {
    onResize(resizing) {
      const platform = ready!.platform;
      let result: RegionEdit;
      if (resizing.kind === "key") {
        // Touching neighbours share the edge: the one beside it follows
        const ranges = keyRegions(playing);
        const own = ranges[resizing.keyRegion]!;
        const beside = resizing.edge === "high" ? ranges[resizing.keyRegion + 1] : ranges[resizing.keyRegion - 1];
        const touching = beside && (resizing.edge === "high" ? beside.keys[0] === own.keys[1] + 1 : beside.keys[1] === own.keys[0] - 1);
        result = moveKeyEdge(playing, resizing.keyRegion, resizing.edge, resizing.value, platform);
        if (touching && !("error" in result)) {
          const moved = keyRegions({ ...playing, regions: result.regions })[resizing.keyRegion]!;
          const follow = resizing.edge === "high" ? moved.keys[1] + 1 : moved.keys[0] - 1;
          const next = moveKeyEdge({ ...playing, regions: result.regions }, resizing.keyRegion + (resizing.edge === "high" ? 1 : -1),
            resizing.edge === "high" ? "low" : "high", follow, platform);
          if (!("error" in next)) result = { ...next, picked: result.picked };
        }
      } else {
        result = moveVelocityEdge(playing, resizing.region, resizing.edge, resizing.value, ready!.stores);
      }
      if ("error" in result) return;
      dragged.current = result.regions;
      setDraft(result.regions);
    },
    onResized(cancel) {
      const regions = dragged.current;
      dragged.current = null;
      if (cancel || !regions || JSON.stringify(regions) === JSON.stringify(playing.regions)) { setDraft(null); return; }
      void setRegions(regions, "Resize a region", picked);
    },
    onAdd(key) {
      const nearest = [...playing.regions].sort((a, b) => distance(a, key) - distance(b, key))[0];
      if (nearest) commands.change(addRegion(playing, key, nearest, ready!.stores, ready!.platform), "Add a region");
    },
    onRemove() {
      commands.change(removeRegions(playing, picked), picked.length > 1 ? "Delete regions" : "Delete a region");
    },
  } : undefined;

  async function exportBank() {
    if (busy) return;
    const bank = row.index;
    const setNote = (next: Note) => setNoted({ ...next, bank });
    setBusy(true);
    setNoted(null);
    try {
      const result = await window.desktop.exportBank(archive.id, row.index);
      if (result === null) return;
      if ("error" in result) setNote({ text: `Couldn't export ${row.name}: ${result.error}`, error: true });
      else setNote({ text: `Saved ${result.paths.map(path => path.split(/[\\/]/).at(-1)).join(" and ")}.` });
    } catch (reason) {
      setNote({ text: `Couldn't export ${row.name}: ${errorMessage(reason)}`, error: true });
    } finally {
      setBusy(false);
    }
  }

  async function importSoundFont() {
    if (busy) return;
    const bank = row.index;
    const setNote = (next: Note) => setNoted({ ...next, bank });
    setBusy(true);
    setNoted(null);
    try {
      const result: BankImport | null = await window.desktop.importSoundFont(archive.id, row.index);
      if (result === null) return;
      if ("error" in result) setNote({ text: result.error, error: true, protected: result.protected });
      else setNote({
        text: result.changed ? "Instruments imported." : "No instrument changes.",
        warnings: result.warnings,
      });
    } catch (reason) {
      setNote({ text: `Couldn't import the instruments: ${errorMessage(reason)}`, error: true });
    } finally {
      setBusy(false);
    }
  }

  const titleId = `bank-${archive.id}-${row.index}`;
  const stale = !current && details !== null || undefined;
  const kind = playing ? programKind(playing) : null;
  const keys = playing ? programKeys(playing) : null;
  const played = programUse && (programUse.sounds.length ? `played by ${soundsText(programUse.sounds)}` : programUse.complete ? "never played" : null);
  return <div ref={instrumentDrop.ref} className={styles.workspace} aria-labelledby={titleId} role="region" data-drop={instrumentDrop.over || undefined}>
    <header className={styles.head}>
      <div className={styles.title}>
        <h2 id={titleId} title={row.name}>{row.name}</h2>
        <span className={styles.titleId}>ID {row.index}</span>
        <span className={styles.summary} title={waveArchivesTitle(row.waveArchives)}>
          {[ready && !ready.error ? bankSummary(ready) : null, row.waveArchives.length ? waveArchivesText(row.waveArchives) === "Its own" ? "its own waves"
            : waveArchivesText(row.waveArchives) : null].filter(Boolean).join(" · ")}
        </span>
      </div>
      <div className={styles.actions}>
        <button type="button" className={panel.button} data-small="" disabled={busy || !ready || Boolean(ready.error)}
          title={`Save the bank as a DLS file (.dls) or a SoundFont (.sf2), to play its instruments elsewhere${ready?.fileExtension ? `, or as its ${ready.fileExtension} file with its waves` : ""}`}
          onClick={() => void exportBank()}>Export…</button>
        <button type="button" className={panel.button} data-small="" disabled={busy || !ready?.canImport}
          title={ready && !ready.canImport ? "The bank's file isn't in the archive" : "Replace the bank's instruments with those of a DLS file (.dls) or a SoundFont (.sf2). Undo takes it back"}
          onClick={() => void importSoundFont()}>Import instruments…</button>
      </div>
    </header>
    {note && <div className={`${panel.status} ${styles.note}`} data-error={note.error || undefined} role={note.error ? "alert" : "status"}>
      <p className={styles.noteText}>{note.text}</p>
      {note.protected && <button type="button" className={panel.button} data-small="" onClick={() => {
        void window.desktop.setSafeMode(archive.id, false).then(off => { if (off) setNoted(null); }, () => {});
      }}>Turn off safe mode…</button>}
      {note.warnings && note.warnings.length > 0 && <ul className={styles.warnings}>
        {note.warnings.slice(0, WARNINGS_SHOWN).map((warning, index) => <li key={index}>{warning}</li>)}
        {note.warnings.length > WARNINGS_SHOWN && <li>And {note.warnings.length - WARNINGS_SHOWN} more</li>}
      </ul>}
    </div>}

    {!details && !error && <p className={`${panel.status} ${styles.status}`} role="status">Loading…</p>}
    {error && <p className={`${panel.status} ${styles.status}`} data-error="" role="alert">Couldn't read {row.name}: {error}</p>}
    {details?.error && <p className={`${panel.status} ${styles.status}`} data-error="" role="alert">Couldn't read instruments: {details.error}</p>}
    {details && !details.error && (programs.length ? <>
      <div className={styles.programsBar}>
        <span>Programs</span>
        {editable && <span className={styles.barButtons}>
          <button type="button" className={styles.barButton} onClick={() => void addProgram()}
            title="Add a program that plays one wave on every key, at the lowest free number">Create program</button>
          <button type="button" className={styles.barButton} title="Add a program per WAV file, at the lowest free numbers"
            onClick={() => addWavePrograms()}>Add WAVs…</button>
          <button type="button" className={styles.barButton} title="Import one instrument of a DLS file or SoundFont as a program"
            onClick={() => readPresets()}>Import preset…</button>
          <button type="button" className={styles.barButton} disabled={!clipboard}
            title={clipboard ? `Paste ${clipboard.programs.length === 1 ? "the program" : `${clipboard.programs.length} programs`} from ${clipboard.source} at the lowest free numbers (⌘V)`
              : "Copy a program first, from any bank"}
            onClick={() => void pastePrograms(null)}>Paste</button>
        </span>}
      </div>
      {presets && ready && <PresetPicker file={presets} onClose={() => setPresets(null)}
        onImport={preset => void run(() => window.desktop.importInstrumentPreset(archive.id, row.index, ready.editRevision, presets.token, preset, null),
          result => { added(result, "Preset imported."); if (!("error" in result)) setPresets(null); })} />}
      <div ref={programsRef} className={styles.programs} role="listbox" aria-label="Programs" data-stale={stale} inert={stale}
        data-drop={programsDrop.over || undefined} onKeyDown={event => moveBetweenRows(event, programsBox.current, "[data-program-row]")}>
        {programs.map(each => <ProgramRow key={each.number} program={each} waves={waves} selected={each.number === playing?.number}
          unused={current && programUnused(usage, each)} dropAfter={dropAfter === each.number + 1} onSelect={() => pickProgram(each.number)} />)}
      </div>
      {shown && <section ref={editor} className={styles.editor} aria-label={`Program ${shown.number}`} data-stale={stale} inert={stale}
        data-bank-editor="" onKeyDown={event => {
          if (event.target instanceof HTMLInputElement || event.target instanceof HTMLSelectElement) return;
          if (selectsAll(event, window.desktop.platform)) { event.preventDefault(); pickAll(); }
          else if (event.key === "Escape" && !event.defaultPrevented && picked.length) setPicked([]);
        }}>
        <BankKeys program={shown} view={`${details.index}/${shown.number}`} waves={waves} audition={audition} velocity={velocity}
          onVelocity={setVelocity} error={keysError} selected={pickedKeys} picked={picked} held={inputKeys} usage={programUse}
          onDropWaves={commands ? dropWaves : undefined}
          label={<span className={styles.editorTitle}>
            <strong>Program {shown.number}</strong>
            <span title={programUse?.sounds.join("\n") || undefined}>
              {kind?.label}{keys ? ` · ${keySpan(keys)}` : ""} · {shown.regions.length} {shown.regions.length === 1 ? "region" : "regions"}
              {played ? ` · ${played}` : ""}
            </span>
            {shown.regions.length > 1 && <span className={styles.shapes} role="group" aria-label="Show the regions">
              <button type="button" aria-pressed={!asList} onClick={() => setShape("map")}>Map</button>
              <button type="button" aria-pressed={asList} onClick={() => setShape("list")}>List</button>
            </span>}
          </span>}
          above={asList ? undefined : ({ white, drop }) => <BankMap program={shown} waves={waves} picked={picked} onPick={pickRegion} editing={editing}
            white={white} drop={drop} usage={programUse} onPlay={playRegion} />} />
        {asList && <BankRegionList program={shown} waves={waves} picked={picked} onPick={pickRegion} onRemove={editing?.onRemove} usage={programUse}
          onPlay={playRegion} onDropWaves={commands ? dropWaves : undefined} />}
      </section>}
    </> : <div ref={programsRef} className={styles.emptyDrop} data-drop={programsDrop.over || undefined}><EmptyState icon={<BankIcon />} title="No instruments">
      Import instruments to add programs.
      {editable && <p className={styles.emptyActions}>
        <button type="button" className={panel.button} data-small="" onClick={() => addWavePrograms()}>Add WAVs…</button>
        {clipboard && <button type="button" className={panel.button} data-small="" onClick={() => void pastePrograms(null)}>Paste from {clipboard.source}</button>}
      </p>}
    </EmptyState></div>)}

    {ready && !ready.error && <SidebarTakeover side="right" label="Inspector"
      title={playing && picked.length ? `Program ${playing.number}` : row.name}>
      <BankInspector archive={archive} details={ready} program={playing} picked={picked} waves={waves} audition={audition}
        velocity={velocity} onPick={indexes => { setPicked(indexes); inspector?.show(); }} commands={commands}
        choices={choices?.key === choicesKey ? choices.answer.waves : null} usage={usage} />
    </SidebarTakeover>}
  </div>;
}

/** A DLS file's or SoundFont's presets, each imported as a program on a click */
function PresetPicker({ file, onImport, onClose }: {
  file: Extract<InstrumentFile, { token: string }>; onImport(preset: number): void; onClose(): void;
}) {
  return <section className={styles.presets} aria-label={`Presets of ${file.file}`}
    onKeyDown={event => { if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); onClose(); } }}>
    <header>
      <span>Presets: <strong>{file.file}</strong></span>
      <button type="button" className={styles.barButton} onClick={onClose}>Done</button>
    </header>
    {file.presets.length ? <ul>
      {file.presets.map(preset => <li key={preset.index}>
        <button type="button" onClick={() => onImport(preset.index)} title="Import it as a program at the lowest free number">
          <span className={styles.presetName}>{preset.name || `Preset ${preset.index}`}</span>
          <span className={styles.presetMeta}>{preset.bank}:{preset.program} · {preset.regions} {preset.regions === 1 ? "region" : "regions"}</span>
        </button>
      </li>)}
    </ul> : <p className={styles.status}>No presets found.</p>}
  </section>;
}

/** Keys between a region and key, 0 inside it */
const distance = (region: BankRegion, key: number) => Math.max(0, region.keys[0] - key, key - region.keys[1]);

function ProgramRow({ program, waves, selected, unused, dropAfter, onSelect }: {
  program: BankProgram; waves: ReturnType<typeof wavesByNumber>; selected: boolean;
  /** No sequence of the bank plays it */
  unused: boolean;
  /** Dropped WAVs would go after it */
  dropAfter: boolean;
  onSelect(): void;
}) {
  const kind = programKind(program);
  const keys = programKeys(program);
  const first = program.regions[0];
  const sameWave = first && program.regions.every(region => region.wave === first.wave);
  return <div className={styles.program} role="option" aria-selected={selected} data-program-row="" data-number={program.number}
    data-unused={unused || undefined} data-drop-after={dropAfter || undefined} tabIndex={selected ? 0 : -1} onFocus={onSelect} onClick={onSelect}>
    <span className={styles.programNumber}>{program.number}</span>
    <span className={styles.kind} title={kind.hint ?? undefined}>{kind.label}</span>
    {kind.velocities && <span className={styles.kind} data-quiet="" title="It plays other instruments at other velocities">By velocity</span>}
    {unused && <span className={styles.kind} data-quiet="">Unplayed</span>}
    <span className={styles.programKeys}>{keys ? keySpan(keys) : ""}</span>
    <span className={styles.programWave}>{first ? sameWave ? waveLabel(waves.get(first.wave), first.wave) : `${program.regions.length} regions` : ""}</span>
  </div>;
}
