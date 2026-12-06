// The JAudio parts of the Banks view's Details panel. A JAudio instrument
// shares its envelope, oscillators and effects across all its regions.
// JAudioProgramForm edits them for the whole program through
// desktop.editJAudioInstrument. A drum key keeps only its own effects. The
// region form edits those with EffectsEditor.
//
// Values show in milliseconds, percent and cents. Tables keep the stored
// ticks and levels. A typed value snaps to the nearest stored one when its
// field is left.

import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { ArchiveDocument } from "../../../shared/archives";
import type { BankDetails, BankEnvelope, BankProgram, JAudioInstrumentEdit } from "../../../shared/banks";
import { useMounted } from "../../core/useMounted";
import view from "../../ui/details/Details.module.css";
import { useInlineError } from "../../ui/notify/ErrorDetails";
import { FormActions } from "../details/SoundSettingsFields";
import { type Draft, type FieldSpec } from "../details/soundSettingsModel";
import { EnvelopeRows } from "../details/wave/EnvelopeRows";
import { numberOf } from "../details/wave/WaveFields";
import { editJAudioInstrument, snapBankEnvelope } from "./bankHost";
import { PARTS } from "./bankRegionFields";
import { APPLIED, ENVELOPE_AS_TABLE, ENVELOPE_REPLACES, ENVELOPE_UNREAD, NO_CHANGES } from "./banksWords";
import { EffectsEditor } from "./JAudioEffects";
import { clamp } from "./JAudioFields";
import { OscillatorsEditor } from "./JAudioOscillators";
import { VOLUME } from "./jaudioModel";

/**
 * The envelope from a draft's entry fields. An empty or invalid field takes
 * its value from defaults.
 */
export function draftEnvelope(draft: Draft, defaults: BankEnvelope): BankEnvelope {
  const envelope = { ...defaults };
  for (const part of PARTS) {
    const value = numberOf(draft, `entry.${part}`);
    if (value !== null) {
      envelope[part] = clamp(Math.round(value), 0, 127);
    }
  }
  return envelope;
}

/**
 * A function that snaps a draft's envelope to what the bank can store.
 *
 * The function asks the host what the envelope reads back as once stored. It
 * puts that in the draft and returns the snapped draft, or null when the host
 * couldn't say. A field that changed while the host answered keeps the
 * change.
 *
 * Pass the indexes of the picked regions, or null for the program's shared
 * envelope.
 */
export function useEnvelopeSnap(
  archive: ArchiveDocument,
  details: BankDetails,
  program: BankProgram,
  regions: number[] | null,
  setDraft: (change: (draft: Draft) => Draft) => void,
) {
  const mounted = useMounted();
  const asked = useRef(0);
  return async (draft: Draft, defaults: BankEnvelope): Promise<Draft | null> => {
    const ask = ++asked.current;
    const wanted = draftEnvelope(draft, defaults);
    let envelope: BankEnvelope;
    try {
      envelope = (await snapBankEnvelope(archive.id, details.index, program.number, regions, wanted)).envelope;
    } catch {
      return null;
    }
    const snapped = { ...draft };
    for (const part of PARTS) {
      if (snapped[`entry.${part}`] !== "" || envelope[part] !== defaults[part]) {
        snapped[`entry.${part}`] = String(envelope[part]);
      }
    }
    if (mounted.current && ask === asked.current) {
      setDraft(current => {
        const next = { ...current };
        for (const part of PARTS) {
          if (current[`entry.${part}`] === draft[`entry.${part}`]) {
            next[`entry.${part}`] = snapped[`entry.${part}`]!;
          }
        }
        return next;
      });
    }
    return snapped;
  };
}

/**
 * The form that edits a JAudio program's envelope, oscillators and effects.
 * Apply saves them for all the program's regions as one edit.
 */
export function JAudioProgramForm({
  archive,
  details,
  program,
  specs,
}: {
  archive: ArchiveDocument;
  details: BankDetails;
  program: BankProgram;
  specs: FieldSpec[];
}) {
  const jaudio = program.jaudio!;
  const first = program.regions[0]!;
  const id = useId();
  const locked = details.editProblem !== null;
  const baseline = useMemo(() => {
    const draft: Draft = {};
    for (const part of PARTS) {
      draft[`entry.${part}`] = String(first.envelope[part]);
    }
    return draft;
  }, [first]);
  const baselineKey = JSON.stringify([baseline, jaudio.oscillators, jaudio.effects]);
  const [draft, setDraft] = useState<Draft>(baseline);
  const [oscillators, setOscillators] = useState(jaudio.oscillators);
  const [effects, setEffects] = useState(jaudio.effects);
  const [busy, setBusy] = useState(false);
  const [failure, setError] = useInlineError();
  const error = failure?.message ?? "";
  const [message, setMessage] = useState("");
  const mounted = useMounted();
  const pending = useRef(false);
  const snap = useEnvelopeSnap(archive, details, program, null, setDraft);

  // Start over when the stored envelope, oscillators or effects change.
  useEffect(() => {
    setDraft(baseline);
    setOscillators(jaudio.oscillators);
    setEffects(jaudio.effects);
  }, [baselineKey]);
  const envelopeChanged = PARTS.some(part => draft[`entry.${part}`] !== baseline[`entry.${part}`]);
  const oscillatorsChanged = JSON.stringify(oscillators) !== JSON.stringify(jaudio.oscillators);
  const effectsChanged = JSON.stringify(effects) !== JSON.stringify(jaudio.effects);
  const changed = envelopeChanged || oscillatorsChanged || effectsChanged;
  const clear = () => {
    setError("");
    setMessage("");
  };
  const set = (key: string, value: string | boolean) => {
    setDraft(current => ({ ...current, [key]: value }));
    clear();
  };
  const reset = () => {
    setDraft(baseline);
    setOscillators(jaudio.oscillators);
    setEffects(jaudio.effects);
    clear();
  };

  async function apply() {
    if (pending.current || !changed || locked) {
      return;
    }

    pending.current = true;
    setBusy(true);
    clear();
    try {
      const change: JAudioInstrumentEdit = {};
      if (envelopeChanged) {
        const snapped = await snap(draft, first.envelope);
        if (!snapped) {
          throw new Error(ENVELOPE_UNREAD);
        }

        change.envelope = draftEnvelope(snapped, first.envelope);
      }
      if (oscillatorsChanged) {
        change.oscillators = oscillators;
      }
      if (effectsChanged) {
        change.effects = effects;
      }
      const result = await editJAudioInstrument(
        archive.id,
        details.index,
        program.number,
        details.editRevision,
        change,
      );
      if (!mounted.current) {
        return;
      }

      if ("error" in result) {
        setError(result);
      } else {
        setMessage(result.changed ? APPLIED : NO_CHANGES);
      }
    } catch (reason) {
      if (mounted.current) {
        setError(reason);
      }
    } finally {
      pending.current = false;
      if (mounted.current) {
        setBusy(false);
      }
    }
  }

  const still = busy || locked;
  return (
    <form
      id={id}
      className={view.settings}
      aria-label="Edit instrument"
      noValidate
      onSubmit={event => {
        event.preventDefault();
        void apply();
      }}
    >
      <section className={view.section}>
        <h4 className={view.heading}>
          Envelope<span>All regions</span>
        </h4>
        <div
          onBlur={() => {
            if (envelopeChanged) {
              void snap(draft, first.envelope);
            }
          }}
          onPointerUp={() => {
            if (envelopeChanged) {
              void snap(draft, first.envelope);
            }
          }}
        >
          <EnvelopeRows
            specs={specs}
            draft={draft}
            baseline={baseline}
            set={set}
            busy={still}
            defaults={first.envelope}
            platform={details.platform}
            end={null}
          />
        </div>
        {first.envelopeTable && <p className={view.note}>{ENVELOPE_AS_TABLE}</p>}
        <p className={view.note}>{jaudio.hint}</p>
      </section>
      <section className={view.section}>
        <h4 className={view.heading}>Oscillators</h4>
        <OscillatorsEditor
          oscillators={oscillators}
          limits={jaudio.limits}
          disabled={still}
          onChange={next => {
            setOscillators(next);
            clear();
          }}
        />
        {envelopeChanged && oscillatorsChanged && oscillators[0]?.target === VOLUME && (
          <p className={view.note}>{ENVELOPE_REPLACES}</p>
        )}
      </section>
      <section className={view.section}>
        <h4 className={view.heading}>Effects</h4>
        <EffectsEditor
          effects={effects}
          limits={jaudio.limits}
          disabled={still}
          onChange={next => {
            setEffects(next);
            clear();
          }}
        />
      </section>
      <FormActions form={{ id, changed, busy, error, errorDetails: failure?.details, message, reset }} kind="bank" />
    </form>
  );
}
