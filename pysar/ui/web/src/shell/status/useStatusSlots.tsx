import { type ReactNode, useSyncExternalStore } from "react";
import { currentPlatform } from "../../core/commands/commandTable";
import { useSettings } from "../../core/settings/settings";
import { labelPath } from "../../core/workspace/archiveLabel";
import { useHistory, useProblems } from "../../core/workspace/sidebarData";
import type { ArchiveTab, TabView } from "../../core/workspace/tabState";
import { runReadout, useToldStatus, type ViewStatus } from "../../core/workspace/viewStatus";
import { indicatorLabel, indicatorName, indicatorOf } from "../../features/jobs/jobModel";
import { jobsSnapshot, openJobsTray, subscribeJobs } from "../../features/jobs/jobs";
import { useMidiKeyboardShown } from "../../features/keyboard/playingInput";
import { useFindMissingFiles } from "../../features/missingFiles/MissingFilesPill";
import type { SoundPlayer } from "../../features/player/SoundPlayer";
import { ErrorIcon, MidiIcon, MissingFileIcon, WarningIcon } from "../../ui/icons";
import type { TabMenuItem } from "../../ui/menus/TabMenu";
import styles from "./StatusBar.module.css";
import { Readout, StateItem } from "./StatusItems";
import { useMidiInputs } from "./statusHost";
import { midiDevices, PRIORITY, problemsItem, READOUT_PRIORITY, type StateItemId, unsavedEdits } from "./statusModel";
import { type ItemWords, midiWords, missingWords, problemWords, unsavedWords } from "./statusWords";

/** A status item's content and matching overflow menu entry. */
export interface Slot {
  id: string;
  priority: number;

  /** Text used to estimate width before the first measurement. */
  text: string;
  node: ReactNode;
  menu: TabMenuItem;
}

/** State items and the active view's text before width-based overflow. */
export interface StatusSlots {
  slots: Slot[];
  view: ViewStatus | null;
  jobsShown: boolean;
}

/** Compose the archive state and the active view's readouts in bar order. */
export function useStatusSlots(
  archive: ArchiveTab,
  player: SoundPlayer,
  onOpenView: (view: TabView) => void,
): StatusSlots {
  const platform = currentPlatform();
  const view = useToldStatus(archive.id);

  // A single sound file has no navigation back from Version control or
  // Problems. Its status items must not open either view.
  const opens = !archive.file;

  const history = useHistory(archive.dirty ? archive.id : null).value;
  const edits = unsavedEdits(archive.dirty, history);
  const changedSounds = history?.changed.complete ? history.changed.total : null;
  const problemsAnswer = useProblems(archive.id).value;
  const problems = problemsItem(problemsAnswer);
  const finder = useFindMissingFiles(archive.id, player);
  const missing = missingWords(archive.externalFiles, finder.busy, labelPath(archive));
  const { jobs, seen } = useSyncExternalStore(subscribeJobs, jobsSnapshot);
  const jobsShown = indicatorOf(jobs, seen).kind !== "hidden";
  const { midiInput } = useSettings();
  const keyboardShown = useMidiKeyboardShown();
  const midiInputs = useMidiInputs(keyboardShown && midiInput !== "off");
  const devices = midiDevices(midiInputs, midiInput);

  function openView(target: TabView): (() => void) | undefined {
    if (!opens) {
      return undefined;
    }

    return () => onOpenView(target);
  }

  const slots: Slot[] = [];
  function stateSlot(id: StateItemId, words: ItemWords, icon: ReactNode, run?: () => void, busy = false): void {
    slots.push({
      id,
      priority: PRIORITY[id],
      text: words.text,
      node: <StateItem words={words} icon={icon} run={run} busy={busy} />,
      menu: { title: words.text, enabled: Boolean(run), run: () => run?.() },
    });
  }

  if (archive.dirty) {
    stateSlot(
      "unsaved",
      unsavedWords(edits, changedSounds, platform),
      <span className={styles.dirty} />,
      openView("history"),
    );
  }

  if (problems) {
    const error = problems.severity === "error";
    const icon = error ? <ErrorIcon data-severity="error" /> : <WarningIcon data-severity="warning" />;
    stateSlot("problems", problemWords(problems.count, problems.groups, platform), icon, openView("problems"));
  }

  if (missing) {
    stateSlot("missing", missing, <MissingFileIcon />, finder.find, finder.busy);
  }

  if (jobsShown) {
    slots.push({
      id: "jobs",
      priority: PRIORITY.jobs,
      text: indicatorLabel(jobs) ?? "",
      node: null,
      menu: { title: indicatorName(jobs, seen), run: openJobsTray },
    });
  }

  if (devices) {
    stateSlot("midi", midiWords(devices), <MidiIcon />, () => void window.desktop.openSettings());
  }

  for (const readout of view?.readouts ?? []) {
    const run = (): void => runReadout(archive.id, readout.key);
    slots.push({
      id: `readout:${readout.key}`,
      priority: readout.priority ?? READOUT_PRIORITY,
      text: readout.text,
      node: <Readout readout={readout} run={readout.run && run} />,
      menu: { title: readout.text, enabled: Boolean(readout.run), run },
    });
  }

  return { slots, view, jobsShown };
}
