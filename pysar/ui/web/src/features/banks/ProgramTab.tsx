// The Program tab of the Banks view's Details: the picked program's facts on
// the label column, the own envelope of a JAudio program and the sounds that
// play the program. Export and the program's other actions sit in its head.

import { useRef, useState } from "react";
import type { ArchiveDocument } from "../../../shared/archives";
import type { BankDetails, BankProgram, BankUsage, BankWave } from "../../../shared/banks";
import { useMounted } from "../../core/useMounted";
import buttons from "../../ui/Button.module.css";
import view from "../../ui/details/Details.module.css";
import { MoreIcon } from "../../ui/icons";
import { Fact } from "../../ui/itemViews/ListDetailParts";
import { ContextMenu } from "../../ui/menus/ContextMenu";
import { showToast } from "../../ui/notify/Toasts";
import { moveBetweenRows, SectionHeading, TypePill, useShowSound } from "../../ui/panel/PanelParts";
import styles from "./BankInspector.module.css";
import { exportProgramFiles } from "./bankFiles";
import { type BankCommands, storesOf } from "./bankInspectorModel";
import { programActionItems } from "./bankMenus";
import { ENVELOPE } from "./bankRegionFields";
import { regionWaves } from "./bankRegionWords";
import { keySpan, programKeys, programKind } from "./banksModel";
import {
  exportProgramsTitle,
  INCOMPLETE,
  keysLabel,
  noPlayers,
  notesOn,
  programLabel,
  regionsLabel,
  showAll,
} from "./banksWords";
import { type ProgramPlays, programPlays } from "./bankUsageModel";
import { JAudioProgramForm } from "./JAudioInstrument";
import { ProgramNumber } from "./ProgramNumber";
import { usePopupButton } from "./usePopupButton";

const SMALL = `${buttons.button} ${buttons.sm}`;

// The menu's minimum width in px, so the Program actions menu right-aligns
// beneath its button. Keep in sync with .menu in ContextMenu.module.css.
const MENU_WIDTH = 200;

// How many of a program's sounds are listed before Show all.
const PLAYERS_SHOWN = 12;

/**
 * The Program tab: the picked program's number, kind, keys and waves, the own
 * envelope of a JAudio program and the sounds that play the program.
 *
 * commands is null while the bank can't be changed. Export is then the only
 * action. usage is null until the host has counted what the bank's sequences
 * play, and the tab leaves out what they play until then.
 */
export function ProgramTab({
  archive,
  details,
  program,
  waves,
  commands,
  usage,
}: {
  archive: ArchiveDocument;
  details: BankDetails;
  program: BankProgram;
  waves: ReadonlyMap<number, BankWave>;
  commands: BankCommands | null;
  usage: BankUsage | null;
}) {
  const exporting = useProgramExport(archive, details, program.number);
  const [renumbering, setRenumbering] = useState(false);
  const plays = usage ? programPlays(usage, program) : null;
  const kind = programKind(program);
  const keys = programKeys(program);

  return (
    <>
      <ProgramHead
        details={details}
        program={program}
        commands={commands}
        exporting={exporting}
        onRenumber={() => setRenumbering(true)}
      />
      <section className={view.section} aria-label="Facts">
        <dl className={view.list}>
          <ProgramNumber
            details={details}
            program={program}
            commands={commands}
            editing={renumbering}
            onEditing={setRenumbering}
          />
          <Fact label="Kind" hint={kind.hint ?? undefined}>
            {kind.label}
          </Fact>
          <Fact label="Key range">
            {keys ? keySpan(keys) : "–"}
            <span className={styles.after}>{regionsLabel(program.regions.length)}</span>
          </Fact>
          {program.regions.length > 0 && <Fact label="Waves">{regionWaves(program.regions, waves)}</Fact>}
          {plays && (
            <Fact label="Played keys" hint={plays.span ? keysLabel(plays.keys) : undefined}>
              {plays.span ? (
                notesOn(plays.notes, keySpan(plays.span))
              ) : (
                <span className={styles.muted}>Not played</span>
              )}
            </Fact>
          )}
        </dl>
        {plays && !plays.complete && <p className={view.note}>{INCOMPLETE}</p>}
        {plays?.uncertain && <p className={view.note}>{plays.uncertain}</p>}
      </section>
      {program.jaudio && storesOf(details, program).envelope === "program" && commands && (
        <JAudioProgramForm archive={archive} details={details} program={program} specs={ENVELOPE} />
      )}
      {plays && <PlayedBy archive={archive} details={details} plays={plays} />}
    </>
  );
}

interface ProgramExport {
  busy: boolean;
  save(): Promise<void>;
}

// Export the program as DLS, SF2 or the platform's bank file. A toast names
// the saved files or says why the export failed.
function useProgramExport(archive: ArchiveDocument, details: BankDetails, program: number): ProgramExport {
  const [busy, setBusy] = useState(false);
  const mounted = useMounted();

  async function save(): Promise<void> {
    if (busy) {
      return;
    }

    setBusy(true);
    try {
      const toast = await exportProgramFiles(archive.id, details.index, [program]);
      if (toast) {
        showToast(toast);
      }
    } finally {
      if (mounted.current) {
        setBusy(false);
      }
    }
  }

  return { busy, save };
}

// The program's name with Export and, while the bank can be changed, the
// Program actions menu. Change program number starts the edit of Program #.
function ProgramHead({
  details,
  program,
  commands,
  exporting,
  onRenumber,
}: {
  details: BankDetails;
  program: BankProgram;
  commands: BankCommands | null;
  exporting: ProgramExport;
  onRenumber(): void;
}) {
  const menu = usePopupButton(MENU_WIDTH);

  return (
    <header className={view.header}>
      <div className={styles.tabHead}>
        <h3 className={view.name}>{programLabel(program.number)}</h3>
        <div className={styles.headActions}>
          <button
            type="button"
            className={SMALL}
            disabled={exporting.busy}
            title={exportProgramsTitle(details.fileExtension)}
            onClick={() => void exporting.save()}
          >
            Export…
          </button>
          {commands && (
            <button
              ref={menu.trigger}
              type="button"
              className={styles.iconButton}
              aria-label="Program actions"
              aria-haspopup="menu"
              aria-expanded={menu.anchor !== null}
              title="Program actions"
              onClick={menu.open}
            >
              <MoreIcon />
            </button>
          )}
        </div>
      </div>
      {menu.anchor && commands && (
        <ContextMenu
          x={menu.anchor.x}
          y={menu.anchor.y}
          above={menu.anchor.above}
          label="Program actions"
          items={programActionItems(details, program, commands, onRenumber)}
          onClose={menu.close}
        />
      )}
    </header>
  );
}

// The sounds whose sequences play the program, one row each with the sound's
// ID, kind and name. A row shows its sound in the sound list. A name missing
// from the bank's sound list gets a row that can't be clicked.
function PlayedBy({
  archive,
  details,
  plays,
}: {
  archive: ArchiveDocument;
  details: BankDetails;
  plays: ProgramPlays;
}) {
  const [all, setAll] = useState(false);
  const showSound = useShowSound(archive.id);
  const rows = useRef<HTMLUListElement>(null);
  const names = plays.sounds;
  const byName = new Map(details.sounds.map(sound => [sound.name, sound]));
  const shown = all ? names : names.slice(0, PLAYERS_SHOWN);

  return (
    <section className={view.section} aria-label="Played by">
      <SectionHeading title="Played by" count={names.length} />
      {names.length === 0 ? (
        <p className={styles.empty}>{noPlayers(plays.complete)}</p>
      ) : (
        <ul ref={rows} className={styles.users} onKeyDown={event => moveBetweenRows(event, rows.current, "[data-row]")}>
          {shown.map(name => {
            const sound = byName.get(name);

            return (
              <li key={name}>
                <button
                  type="button"
                  className={styles.user}
                  data-row=""
                  disabled={!showSound || !sound}
                  onClick={() => sound && showSound?.(sound.soundId)}
                >
                  <span className={styles.id}>{sound && `#${sound.soundId}`}</span>
                  {sound ? <TypePill type={sound.soundType} /> : <span className={styles.noKind} />}
                  <span className={styles.userName}>{name}</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {shown.length < names.length && (
        <button type="button" className={styles.link} onClick={() => setAll(true)}>
          {showAll(names.length)}
        </button>
      )}
    </section>
  );
}
