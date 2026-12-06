import type { SequenceDetails } from "../../../../shared/sequences";
import { numberRanges } from "../../sequenceEditor/sequenceFacts";
import { type Draft } from "../soundSettingsModel";
import { bankHint, bankLabel, missingProgramsText, missingProgramsTitle } from "./inspectorWords";
import { missingPrograms } from "./overviewModel";
import { Choice } from "./SequenceChoice";
import type { OverviewState } from "./SequenceTimeline";
import seq from "./SequenceView.module.css";

/**
 * The bank pickers of a sequence: one Bank, or one per slot on platforms
 * with several slots.
 *
 * Below them a warning counts the programs that the tracks play but the bank
 * lacks. The warning waits while the overview is out of date after a change.
 */
export function SequenceBanks({
  details,
  draft,
  baseline,
  set,
  busy,
  overview,
}: {
  details: SequenceDetails;
  draft: Draft;
  baseline: Draft;
  set(key: string, value: string): void;
  busy: boolean;
  overview: OverviewState;
}) {
  const one = details.bankSlots === 1;
  const missing = overview.value && !overview.stale ? missingPrograms(overview.value) : [];

  // Show slots up to the last used one plus one free slot. Most 3DS and Wii U
  // sounds use one bank of four.
  const used = Array.from({ length: details.bankSlots }, (_, slot) => slot).filter(
    slot => String(draft[`bank.${slot}`] ?? "") !== "" || String(baseline[`bank.${slot}`] ?? "") !== "",
  );
  const shownSlots = Math.min(details.bankSlots, used.length ? Math.max(...used) + 2 : 1);

  return (
    <>
      <div className={seq.banks} data-slots={details.bankSlots}>
        {Array.from({ length: shownSlots }, (_, slot) => {
          const name = `bank.${slot}`;
          const chosen = String(draft[name] ?? "");
          return (
            <Choice
              key={slot}
              label={one ? "Bank" : bankLabel(slot)}
              value={chosen}
              changed={chosen !== baseline[name]}
              busy={busy}
              hint={bankHint(one ? null : slot)}
              onChange={next => set(name, next)}
            >
              {(!one || chosen === "") && (
                <option value="" disabled={one}>
                  None
                </option>
              )}
              {details.banks.map(bank => (
                <option key={bank.id} value={bank.id}>
                  {bank.name}
                </option>
              ))}
            </Choice>
          );
        })}
      </div>
      {missing.length > 0 && (
        <p className={seq.problem} title={missingProgramsTitle(numberRanges(missing))}>
          {missingProgramsText(missing.length)}
        </p>
      )}
    </>
  );
}
