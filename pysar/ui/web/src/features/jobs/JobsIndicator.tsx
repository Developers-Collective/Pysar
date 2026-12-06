// The jobs indicator: hidden while there's nothing to show, a pill with a
// ring while jobs run and a dot for new finished jobs and problems. It opens
// a tray of this window's running and recent jobs.

import {
  type MouseEvent,
  type ReactElement,
  type RefObject,
  type SyntheticEvent,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { closePageMenus, onClosePageMenus } from "../../core/menuState";
import { soundLabel } from "../../core/wording/words";
import { CheckCircleIcon, ErrorIcon, SlashCircleIcon, SmallCloseIcon, WarningIcon } from "../../ui/icons";
import styles from "./JobsIndicator.module.css";
import {
  countText,
  type FollowUp,
  indicatorName,
  indicatorOf,
  isRunning,
  type Job,
  type JobState,
  jobPercent,
  trayGroups,
} from "./jobModel";
import {
  cancelJob,
  dismissJob,
  dismissLabel,
  followUpText,
  jobFollowUps,
  jobsSnapshot,
  leftOutLabel,
  listenToJobs,
  markJobsSeen,
  NO_JOBS,
  onTrayRequested,
  runFollowUp,
  startedIn,
  subscribeJobs,
} from "./jobs";

// In px: the space between the button and the tray (GAP) and the least space
// between the tray and the window's edges (MARGIN).
const GAP = 6;
const MARGIN = 8;

// The ring's radius in its 16px box.
const RING = 6;

interface JobsIndicatorProps {
  /** Use the status bar's smaller size. */
  compact?: boolean;

  /**
   * Whether the indicator doesn't fit and the status bar's overflow menu holds
   * it. Only the tray shows then, placed at trayAnchor.
   */
  parked?: boolean;
  trayAnchor?: RefObject<HTMLElement | null>;
}

/**
 * Show the jobs indicator and its tray. The indicator sits in the status bar,
 * or in the toolbar while the status bar is hidden.
 */
export function JobsIndicator({
  compact = false,
  parked = false,
  trayAnchor,
}: JobsIndicatorProps): ReactElement | null {
  const { jobs, seen } = useSyncExternalStore(subscribeJobs, jobsSnapshot);
  const [open, setOpen] = useState(false);

  // The ID of the job whose row shows its skipped sounds or its details.
  const [expanded, setExpanded] = useState<string | null>(null);

  const button = useRef<HTMLButtonElement>(null);
  const anchor = parked && trayAnchor ? trayAnchor : button;
  const trayId = useId();

  useEffect(() => {
    listenToJobs();
  }, []);

  useEffect(() => {
    return onTrayRequested(jobId => {
      closePageMenus();
      setExpanded(jobId);
      setOpen(true);
    });
  }, []);

  // What the open tray shows counts as seen.
  useEffect(() => {
    if (open) {
      markJobsSeen();
    }
  }, [open, jobs]);

  const indicator = indicatorOf(jobs, seen);
  if (indicator.kind === "hidden" && !open) {
    return null;
  }

  const name = indicatorName(jobs, seen);
  const running = indicator.kind === "running";
  const problem = indicator.kind === "finished" && indicator.problem;

  const toggle = (): void => {
    if (!open) {
      closePageMenus();
    }

    setOpen(!open);
  };

  const closeTray = (): void => {
    setOpen(false);
    setExpanded(null);
  };

  const tray = open ? (
    <Tray id={trayId} anchor={anchor} jobs={jobs} expanded={expanded} onExpand={setExpanded} onClose={closeTray} />
  ) : null;

  if (parked) {
    return tray;
  }

  return (
    <>
      <button
        ref={button}
        type="button"
        className={running ? styles.pill : styles.dotButton}
        data-compact={compact || undefined}
        aria-label={name}
        title={name}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? trayId : undefined}
        onClick={toggle}
      >
        {running ? (
          <>
            <Ring share={indicator.share} />
            <span className={styles.label}>{indicator.label}</span>
          </>
        ) : (
          <span className={styles.dot} data-problem={problem || undefined} />
        )}
      </button>
      {tray}
    </>
  );
}

function Ring({ share }: { share: number }): ReactElement {
  const length = 2 * Math.PI * RING;

  return (
    <svg className={styles.ring} width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
      <circle className={styles.track} cx="8" cy="8" r={RING} />
      <circle className={styles.done} cx="8" cy="8" r={RING} strokeDasharray={`${length * share} ${length}`} />
    </svg>
  );
}

interface TrayProps {
  id: string;
  anchor: RefObject<HTMLElement | null>;
  jobs: readonly Job[];

  /** The ID of the job whose row shows its skipped sounds or its details. */
  expanded: string | null;
  onExpand(jobId: string | null): void;
  onClose(): void;
}

/** The tray's place in px from the window's right and top or bottom edge. */
interface TrayPlace {
  right: number;
  top?: number;
  bottom?: number;
}

/**
 * Return the tray's place below the button at box, or above the button when
 * it sits in the lower half of the window, like the status bar's. The tray's
 * right edge lines up with the button's, at least MARGIN from the window's.
 */
function trayPlace(box: DOMRect): TrayPlace {
  const right = Math.max(MARGIN, innerWidth - box.right);
  if (box.top > innerHeight / 2) {
    return { right, bottom: innerHeight - box.top + GAP };
  }

  return { right, top: box.bottom + GAP };
}

/**
 * Show the tray in a full-window modal <dialog> like the tab menu's. Escape and
 * a press outside the panel close it.
 */
function Tray({ id, anchor, jobs, expanded, onExpand, onClose }: TrayProps): ReactElement {
  const layer = useRef<HTMLDialogElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<TrayPlace | null>(null);

  // The listeners are added once. They call through the ref to reach the
  // latest onClose.
  const close = useRef(onClose);
  close.current = onClose;

  const titleId = useId();
  const { running, recent } = trayGroups(jobs);

  useEffect(() => {
    return onClosePageMenus(() => close.current());
  }, []);

  useLayoutEffect(() => {
    const element = layer.current;
    if (!element) {
      return;
    }

    if (!element.open) {
      element.showModal();
    }

    panel.current?.focus();

    function measure(): void {
      const box = anchor.current?.getBoundingClientRect();
      if (box) {
        setPlace(trayPlace(box));
      }
    }

    measure();
    window.addEventListener("resize", measure);

    return () => {
      window.removeEventListener("resize", measure);
      element.close();
    };
  }, [anchor]);

  const onCancel = (event: SyntheticEvent<HTMLDialogElement>): void => {
    event.preventDefault();
    close.current();
  };

  const onLayerClick = (event: MouseEvent<HTMLDialogElement>): void => {
    if (event.target === event.currentTarget) {
      close.current();
    }
  };

  return (
    <dialog
      ref={layer}
      className={styles.layer}
      aria-labelledby={titleId}
      data-no-drag=""
      onCancel={onCancel}
      onClick={onLayerClick}
    >
      <div
        ref={panel}
        id={id}
        className={styles.tray}
        tabIndex={-1}
        data-up={place?.bottom !== undefined || undefined}
        style={place ?? { visibility: "hidden" }}
      >
        <h2 id={titleId} className={styles.heading}>
          Jobs
        </h2>
        {!jobs.length && <p className={styles.empty}>{NO_JOBS}</p>}
        {running.length > 0 && (
          <JobSection label="Running" jobs={running} expanded={expanded} onExpand={onExpand} onClose={onClose} />
        )}
        {recent.length > 0 && (
          <JobSection label="Recent" jobs={recent} expanded={expanded} onExpand={onExpand} onClose={onClose} />
        )}
      </div>
    </dialog>
  );
}

interface JobSectionProps extends Pick<TrayProps, "expanded" | "onExpand" | "onClose"> {
  label: string;
  jobs: readonly Job[];
}

/** Show one section of the tray, Running or Recent, with its list of jobs. */
function JobSection({ label, jobs, expanded, onExpand, onClose }: JobSectionProps): ReactElement {
  const headingId = useId();

  return (
    <section className={styles.section} aria-labelledby={headingId}>
      <h3 id={headingId} className={styles.sectionHeading}>
        {label}
      </h3>
      <ul className={styles.list} aria-labelledby={headingId}>
        {jobs.map(job => (
          <JobRow key={job.id} job={job} expanded={expanded === job.id} onExpand={onExpand} onClose={onClose} />
        ))}
      </ul>
    </section>
  );
}

const STATE_ICONS: Partial<Record<JobState, typeof CheckCircleIcon>> = {
  done: CheckCircleIcon,
  issues: WarningIcon,
  failed: ErrorIcon,
  cancelled: SlashCircleIcon,
};

/** Return whether a follow-up shows or hides the row's details in the tray. */
const expandsRow = (followUp: FollowUp): boolean => followUp === "seeWhich" || followUp === "details";

interface JobRowProps extends Pick<TrayProps, "onExpand" | "onClose"> {
  job: Job;

  /** Whether the row shows the job's skipped sounds or its details. */
  expanded: boolean;
}

function JobRow({ job, expanded, onExpand, onClose }: JobRowProps): ReactElement {
  const running = isRunning(job);
  const count = countText(job);
  const percent = jobPercent(job);

  const follow = (followUp: FollowUp): void => {
    if (expandsRow(followUp)) {
      onExpand(expanded ? null : job.id);
      return;
    }

    // Retry and Review open the paste sheet. Close the tray rather than leave
    // it open under the sheet.
    if (followUp === "retry" || followUp === "review") {
      onClose();
    }

    runFollowUp(job, followUp);
  };

  if (running) {
    const barStyle = job.indeterminate ? undefined : { width: `${percent}%` };
    const starting = job.indeterminate ? null : "Starting…";

    return (
      <li className={styles.job} aria-label={job.title} data-state="running">
        <div className={styles.titleLine}>
          <span className={styles.title}>{job.title}</span>
          {!job.indeterminate && (
            <button type="button" className={styles.button} disabled={job.cancelling} onClick={() => cancelJob(job)}>
              {job.cancelling ? "Cancelling…" : "Cancel"}
            </button>
          )}
        </div>
        <div
          className={styles.bar}
          role="progressbar"
          aria-label={job.title}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={job.indeterminate ? undefined : percent}
          data-indeterminate={job.indeterminate || undefined}
        >
          <span style={barStyle} />
        </div>
        <div className={styles.detail}>
          <span className={styles.current}>{job.current ?? starting}</span>
          {count && <span className={styles.count}>{count}</span>}
        </div>
      </li>
    );
  }

  const Icon = STATE_ICONS[job.state] ?? CheckCircleIcon;
  const offered = jobFollowUps(job);
  const skipped = job.result.skipped ?? [];
  const startedAt = new Date(job.started * 1000).toLocaleTimeString();

  return (
    <li className={styles.job} aria-label={job.title} data-state={job.state}>
      <div className={styles.titleLine}>
        <span className={styles.title}>{job.title}</span>
        <button
          type="button"
          className={styles.dismiss}
          aria-label={dismissLabel(job.title)}
          title="Dismiss"
          onClick={() => dismissJob(job)}
        >
          <SmallCloseIcon />
        </button>
      </div>
      <p className={styles.summary}>
        <Icon className={styles.stateIcon} />
        <span className={expanded ? undefined : styles.clipped} title={job.summary ?? undefined}>
          {job.summary}
        </span>
      </p>
      {offered.length > 0 && (
        <div className={styles.actions}>
          {offered.map(followUp => (
            <button
              key={followUp}
              type="button"
              className={styles.button}
              aria-expanded={expandsRow(followUp) ? expanded : undefined}
              onClick={() => follow(followUp)}
            >
              {followUpText(followUp)}
            </button>
          ))}
        </div>
      )}
      {expanded &&
        (skipped.length > 0 ? (
          <ul className={styles.skipped} aria-label={leftOutLabel(job.title)}>
            {skipped.map((sound, index) => (
              <li key={`${sound.soundId}-${index}`}>
                <span className={styles.sound}>{soundLabel(sound.soundId, sound.name)}</span>
                {sound.error && <span className={styles.error}>{sound.error}</span>}
              </li>
            ))}
          </ul>
        ) : (
          <p className={styles.details}>{startedIn(job.archiveTitle, startedAt)}</p>
        ))}
    </li>
  );
}
