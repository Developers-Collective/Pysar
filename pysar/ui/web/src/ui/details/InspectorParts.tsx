// Source facts and wrapping helpers shared by the sound Details views.

import { Fragment, type ReactElement, type ReactNode } from "react";
import { noun } from "../../core/wording/words";
import view from "./Details.module.css";

/**
 * Let name wrap after underscores and dots without adding spaces. The bare
 * fragments also work inside styled spans.
 */
export function breakable(name: string): ReactNode {
  return name.split(/(?<=[_.])/).map((part, index) => (
    <Fragment key={index}>
      {index > 0 && <wbr />}
      {part}
    </Fragment>
  ));
}

/** A Source section row, like { label: "Size", value: "14 KB" }. */
export interface SourceFact {
  label: string;
  value: string;
  hint?: string;
}

interface SourceSectionProps {
  facts: SourceFact[];
  groups: string[];
  soundSets: string[];
}

/**
 * Render the Source section at the foot of a sound's Details: where the
 * sound's data lives. Each fact is a row with the muted label on the left and
 * the value on the right, like "Size 14 KB".
 *
 * The groups that store the sound's file and the sound sets that load it
 * come last. Several of them list one name under the other.
 */
export function SourceSection({ facts, groups, soundSets }: SourceSectionProps): ReactElement {
  return (
    <section className={view.section} aria-label="Source">
      <h4 className={view.heading}>Source</h4>
      <dl className={view.list}>
        {facts.map(fact => (
          <div key={fact.label} title={fact.hint}>
            <dt>{fact.label}</dt>
            <dd>{breakable(fact.value)}</dd>
          </div>
        ))}
        <NamesRow label={noun(groups.length, "Group")} names={groups} />
        <NamesRow label={noun(soundSets.length, "Sound set")} names={soundSets} />
      </dl>
    </section>
  );
}

interface NamesRowProps {
  label: string;
  names: readonly string[];
}

/** Render a Source row that lists names one under the other, or nothing. */
function NamesRow({ label, names }: NamesRowProps): ReactElement | null {
  if (names.length === 0) {
    return null;
  }

  return (
    <div>
      <dt>{label}</dt>
      <dd className={view.names}>
        {names.map(name => (
          <span key={name}>{breakable(name)}</span>
        ))}
      </dd>
    </div>
  );
}
