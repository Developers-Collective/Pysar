import { useState } from "react";
import type { ArchiveDocument, SoundRow } from "../../shared/archives";
import type { SequenceDetails } from "../../shared/sequences";
import { GameInfoSections } from "../sounds/GameInfoSections";
import { SoundVersions } from "../sounds/SoundVersions";
import { SourceChips, type SourceChip } from "../sounds/InspectorParts";
import { SoundIdentity } from "../sounds/SoundIdentity";
import { InspectorSoundName } from "../sounds/SoundName";
import type { SoundPlayer } from "../sounds/SoundPlayer";
import { Transport } from "../sounds/StreamInspector";
import { formatBytes, useSoundDetails } from "../sounds/useSoundDetails";
import { Facts, TimeRuler, Timeline, useSequenceOverview } from "./SequenceTimeline";
import { SequenceSettings } from "./SequenceSettings";
import view from "../sounds/StreamView.module.css";
import seq from "./SequenceView.module.css";

// Inspector for sequence sounds, laid out like the stream and wave inspectors. Below the track
// timeline and facts come the settings, the game info and the source chips. The overview
// arrives from the host after the details.

export function SequenceInspector({ archive, sound, player, onOpen }: {
  archive: ArchiveDocument; sound: SoundRow; player: SoundPlayer; onOpen(): void;
}) {
  const { details, setDetails, error, retry } = useSoundDetails<SequenceDetails & { peaksPending?: boolean }>(archive, sound, window.desktop.getSequenceDetails);
  const overview = useSequenceOverview(archive, sound);
  // Hovered track, shared by the timeline and the instrument list.
  const [focus, setFocus] = useState<number | null>(null);
  return <section className={`${view.inspector} ${seq.inspector}`} aria-label="Sequence details" aria-busy={!details && !error}>
    <header className={view.header}>
      <div className={view.kicker}>
        <SoundIdentity kind="sequence" platform={details?.platform ?? archive.platform} extension={details?.file?.extension}
          version={details?.file?.version ?? undefined} empty={details?.empty} />
        {archive.dirty && <button type="button" className={view.save} onClick={() => { void window.desktop.saveArchive(archive.id); }}>Save archive</button>}
      </div>
      <InspectorSoundName archive={archive} sound={sound} />
    </header>

    {error ? <div className={view.problem} role="alert"><p>{error}</p><button type="button" onClick={retry}>Retry</button></div>
      : !details ? <div className={view.loading} role="status" aria-label="Loading details"><span /><span /><span /></div> : <>
        <div className={view.hero}>
          <Timeline archive={archive} sound={sound} player={player} details={details} overview={overview} focus={focus} onFocus={setFocus} />
          {overview.value && !details.empty && <TimeRuler overview={overview.value} />}
          {/* Placeholder ruler keeps the layout still while the overview loads */}
          {overview.status === "pending" && !details.empty && <div className={view.ruler} aria-hidden="true"><span>{"\u00a0"}</span></div>}
          <Transport archive={archive} sound={sound} player={player} audio={{ duration: overview.value?.seconds ?? null }} empty={details.empty} />
          <Facts archive={archive} sound={sound} player={player} details={details} overview={overview} />
        </div>

        <SequenceSettings archive={archive} details={details} overview={overview} player={player} onEdited={setDetails} onOpen={onOpen}
          focus={focus} onFocus={setFocus} />

        <GameInfoSections archive={archive} sound={sound} />
        <SoundVersions archive={archive} sound={sound} />

        <SourceChips details={{ soundId: details.soundId, fileId: details.file?.id ?? null, groups: details.groups, soundSets: [] }} chips={chips(details)} />
      </>}
  </section>;
}

function chips({ file }: SequenceDetails): SourceChip[] {
  if (!file) return [];
  const kind = file.kind === "SSAR" ? "A sequence archive, of many sequences" : "The sequence file";
  return [{ label: `${file.kind} · ${formatBytes(file.size)}`, hint: `${kind}: ${file.size.toLocaleString("en-US")} bytes${file.version ? `, version ${file.version}` : ""}` }];
}
