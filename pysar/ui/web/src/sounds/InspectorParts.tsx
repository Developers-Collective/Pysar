import { Fragment, type ReactNode } from "react";
import view from "./StreamView.module.css";

// Pieces the inspectors share. The ruler, transport and facts they borrow live in
// StreamInspector.tsx.

/** Lets a name wrap only after underscores and dots, like SE_VOC_<wbr>YS_GOKUN. Returns bare
    fragments so it also works inside chips styled by their spans. */
export function breakable(name: string): ReactNode {
  return name.split(/(?<=[_.])/).map((part, index) => <Fragment key={index}>{index > 0 && <wbr />}{part}</Fragment>);
}

/** An extra chip for SourceChips. */
export interface SourceChip { label: string; hint?: string }

/** The chips at the inspector's foot. Sound and file numbers and any extra chips come first.
    Then the groups that store the file and the sound sets that load it. */
export function SourceChips({ details, chips = [] }: {
  details: { soundId: number; fileId: number | null; groups: string[]; soundSets: string[] }; chips?: SourceChip[];
}) {
  return <footer className={view.source}>
    <span>Sound {details.soundId}</span>
    {details.fileId !== null && <span>File {details.fileId}</span>}
    {chips.map(chip => <span key={chip.label} title={chip.hint}>{breakable(chip.label)}</span>)}
    {details.groups.map(group => <span key={`group:${group}`}>{breakable(group)}</span>)}
    {details.soundSets.map(set => <span key={`set:${set}`}>{breakable(set)}</span>)}
  </footer>;
}
