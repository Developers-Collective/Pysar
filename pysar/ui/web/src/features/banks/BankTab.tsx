// The Bank tab of the Banks view's Details: the bank's ID, file format and
// name over its file actions, its facts on the label column and the sounds
// that use it.

import { useRef, useState } from "react";
import type { ArchiveDocument } from "../../../shared/archives";
import type { BankDetails } from "../../../shared/banks";
import { count } from "../../core/wording/words";
import { useViewActions } from "../../core/workspace/viewActions";
import buttons from "../../ui/Button.module.css";
import view from "../../ui/details/Details.module.css";
import { breakable } from "../../ui/details/InspectorParts";
import { Fact } from "../../ui/itemViews/ListDetailParts";
import { moveBetweenRows, SectionHeading, TypePill, useShowSound } from "../../ui/panel/PanelParts";
import styles from "./BankInspector.module.css";
import type { BankFileActions } from "./bankInspectorModel";
import { sharedFileText } from "./bankRegionWords";
import { bankSoundsQuery, soundsShown } from "./banksModel";
import { IMPORT_INSTRUMENTS, NO_BANK_USERS, ofThePsg } from "./banksWords";

const SMALL = `${buttons.button} ${buttons.sm}`;

/**
 * The Bank tab: the bank's ID, file format and name with Export and Import
 * instruments, then its facts and the sounds that use it. Import shows only
 * where the bank keeps what a DLS or SF2 import needs.
 */
export function BankTab({
  archive,
  details,
  files,
}: {
  archive: ArchiveDocument;
  details: BankDetails;
  files: BankFileActions;
}) {
  return (
    <>
      <header className={view.header}>
        <div className={view.kicker}>
          <span className={styles.id}>#{details.index}</span>
          {details.fileExtension && <span className={styles.format}>{details.fileExtension}</span>}
        </div>
        <h3 className={view.name}>{breakable(details.name)}</h3>
        <div className={styles.actions}>
          <button
            type="button"
            className={SMALL}
            disabled={files.busy || Boolean(details.error)}
            onClick={() => void files.exportBank()}
          >
            Export…
          </button>
          {details.canImport && (
            <button type="button" className={SMALL} disabled={files.busy} onClick={() => void files.importSoundFont()}>
              {IMPORT_INSTRUMENTS}
            </button>
          )}
        </div>
      </header>
      <BankFacts details={details} />
      <UsedBy archive={archive} details={details} />
    </>
  );
}

// The counts and where the waves come from, on the label column. A bank that
// can't be read leaves out its counts. The stage says why.
function BankFacts({ details }: { details: BankDetails }) {
  const psg = details.waves.filter(wave => wave.kind !== "wave").length;
  const archives = details.waveArchives;

  return (
    <section className={view.section} aria-label="Facts">
      <dl className={view.list}>
        {!details.error && (
          <>
            <Fact label="Programs">{count(details.programs.length)}</Fact>
            <Fact label="Waves">
              {count(details.waves.length)}
              {psg > 0 && <span className={styles.muted}> {ofThePsg(psg)}</span>}
            </Fact>
          </>
        )}
        {archives.length > 0 && (
          <div>
            <dt>{archives.length === 1 ? "Wave archive" : "Wave archives"}</dt>
            <dd className={view.names}>
              {archives.map(each => (
                <span key={`${each.index}/${each.name}`}>
                  {each.own ? (
                    "Embedded in bank"
                  ) : each.index === null ? (
                    breakable(each.name)
                  ) : (
                    <>
                      #{each.index} {breakable(each.name)}
                    </>
                  )}
                </span>
              ))}
            </dd>
          </div>
        )}
        {details.sharesFileWith.length > 0 && (
          <Fact label="Shared file" hint={sharedFileText(details) ?? undefined}>
            {details.sharesFileWith.map(index => `#${index}`).join(", ")}
          </Fact>
        )}
      </dl>
    </section>
  );
}

// The sounds that use the bank, one row each, like "#117 SEQ SE_JUMP". A
// sound that holds the bank in a later bank slot names the slot. Show sounds
// searches the sound list for all of them.
function UsedBy({ archive, details }: { archive: ArchiveDocument; details: BankDetails }) {
  const [more, setMore] = useState(0);
  const showSound = useShowSound(archive.id);
  const { showSounds } = useViewActions();
  const rows = useRef<HTMLUListElement>(null);
  const users = details.sounds;
  const shown = soundsShown(users.length, more);

  return (
    <section className={view.section} aria-label="Used by">
      <SectionHeading
        title="Used by"
        count={details.soundCount}
        actions={
          details.soundCount > 0 &&
          details.named && (
            <button
              type="button"
              className={SMALL}
              onClick={() => showSounds(archive.id, bankSoundsQuery(details.name))}
            >
              Show sounds
            </button>
          )
        }
      />
      {users.length === 0 ? (
        <p className={styles.empty}>{NO_BANK_USERS}</p>
      ) : (
        <ul ref={rows} className={styles.users} onKeyDown={event => moveBetweenRows(event, rows.current, "[data-row]")}>
          {users.slice(0, shown).map(sound => (
            <li key={sound.soundId}>
              <button
                type="button"
                className={styles.user}
                data-row=""
                disabled={!showSound}
                onClick={() => showSound?.(sound.soundId)}
              >
                <span className={styles.id}>#{sound.soundId}</span>
                <TypePill type={sound.soundType} />
                <span className={styles.userName}>{sound.name}</span>
                {sound.slot > 0 && <span className={styles.slot}>slot {sound.slot}</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
      {shown < users.length && (
        <button type="button" className={styles.link} onClick={() => setMore(value => value + 1)}>
          Show more
        </button>
      )}
    </section>
  );
}
