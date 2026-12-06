import type { JAudioEffect, JAudioInstrument } from "../../../shared/banks";
import { EFFECT_HINTS, removeEffect } from "./banksWords";
import { Choice, floatOf, NumberField, plain } from "./JAudioFields";
import styles from "./JAudioInstrument.module.css";
import { targetOptions } from "./JAudioOscillators";
import { parsed, randomSpan, TARGETS, VOLUME } from "./jaudioModel";

export const SOURCES = ["None", "Velocity", "Key"];

/**
 * The cards that edit the random and sense effects of a JAudio program or of
 * drum keys. An add button hides once limits allows no more effects of its
 * kind.
 */
export function EffectsEditor({
  effects,
  limits,
  onChange,
  disabled,
}: {
  effects: JAudioEffect[];
  limits: JAudioInstrument["limits"];
  onChange(effects: JAudioEffect[]): void;
  disabled?: boolean;
}) {
  const count = (kind: JAudioEffect["kind"]) => effects.filter(each => each.kind === kind).length;
  const room = (kind: JAudioEffect["kind"]) => {
    const limit = kind === "random" ? limits.random : limits.sense;
    return limit === null || count(kind) < limit;
  };
  const set = (index: number, effect: JAudioEffect) =>
    onChange(effects.map((each, at) => (at === index ? effect : each)));
  return (
    <>
      {effects.map((effect, index) => (
        <div key={index} className={styles.card}>
          <div className={styles.cardHead}>
            <strong>{effect.kind === "random" ? "Random" : "Sense"}</strong>
            <span className={styles.muted}>{TARGETS[effect.target] ?? `Target ${effect.target}`}</span>
            <button
              type="button"
              className={styles.remove}
              aria-label={removeEffect(index + 1)}
              title="Remove effect"
              disabled={disabled}
              onClick={() => onChange(effects.filter((_, at) => at !== index))}
            >
              ×
            </button>
          </div>
          <Choice
            label="Target"
            value={effect.target}
            options={targetOptions.slice(0, 5)}
            disabled={disabled}
            onChange={target =>
              set(index, {
                ...effect,
                target,
              })
            }
          />
          {effect.kind === "random" ? (
            <>
              <NumberField
                label="Base"
                value={effect.base}
                show={plain}
                read={floatOf}
                disabled={disabled}
                onChange={base =>
                  set(index, {
                    ...effect,
                    base,
                  })
                }
                hint={EFFECT_HINTS.base}
              />
              <NumberField
                label="Range"
                value={effect.range}
                show={plain}
                read={floatOf}
                disabled={disabled}
                onChange={range =>
                  set(index, {
                    ...effect,
                    range,
                  })
                }
                hint={EFFECT_HINTS.range}
              />
              <p className={styles.readout}>{randomSpan(effect.target, effect.base, effect.range)}</p>
            </>
          ) : (
            <>
              <Choice
                label="Follows"
                value={effect.source}
                options={SOURCES.map((name, at) => [at, name] as const)}
                disabled={disabled}
                onChange={source => set(index, { ...effect, source })}
              />
              <NumberField
                label="Pivot"
                value={effect.pivot}
                show={String}
                disabled={disabled}
                onChange={pivot =>
                  set(index, {
                    ...effect,
                    pivot,
                  })
                }
                read={text => {
                  const value = parsed(text);
                  return value !== null && Number.isInteger(value) && value >= 0 && value <= 127 ? value : null;
                }}
                hint={EFFECT_HINTS.pivot}
              />
              <NumberField
                label="At 0"
                value={effect.start}
                show={plain}
                read={floatOf}
                disabled={disabled}
                onChange={start =>
                  set(index, {
                    ...effect,
                    start,
                  })
                }
                hint={EFFECT_HINTS.start}
              />
              <NumberField
                label="At 127"
                value={effect.end}
                show={plain}
                read={floatOf}
                disabled={disabled}
                onChange={end =>
                  set(index, {
                    ...effect,
                    end,
                  })
                }
                hint={EFFECT_HINTS.end}
              />
            </>
          )}
        </div>
      ))}
      <div className={styles.split}>
        {room("random") && (
          <button
            type="button"
            className={styles.add}
            disabled={disabled}
            onClick={() =>
              onChange([
                ...effects,
                {
                  kind: "random",
                  target: VOLUME,
                  base: 1,
                  // The bank stores a 32-bit float.
                  range: Math.fround(0.1),
                },
              ])
            }
          >
            Add random effect
          </button>
        )}
        {room("sense") && (
          <button
            type="button"
            className={styles.add}
            disabled={disabled}
            onClick={() =>
              onChange([...effects, { kind: "sense", target: VOLUME, source: 1, pivot: 0, start: 0, end: 1 }])
            }
          >
            Add sense effect
          </button>
        )}
      </div>
    </>
  );
}
