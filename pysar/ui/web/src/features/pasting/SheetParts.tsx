// Small parts of the paste sheet: the route line, the arrow from the stack to
// the well and the sounds listed while planning.
import type { PasteArchive, PastePlan, TransferSound } from "../../../shared/pasting";
import { breakable } from "../../ui/details/InspectorParts";
import { ArrowRightIcon, KindIcon, PlatformIcon } from "../../ui/icons";
import { PlatformBadge } from "../../ui/PlatformBadge";
import styles from "../../ui/sheet/Sheet.module.css";
import paste from "./PasteSheet.module.css";
import type { SheetChoices } from "./pasteChoices";
import { andMore, flowCaption, pasteVerbs } from "./pasteWords";

const PENDING_SHOWN = 4;

/**
 * Show the paste's source and destination with their platform badges. Before
 * the plan arrives the line reads "Into" and the target. A paste within one
 * archive reads "Within" and the archive name.
 */
export function Route({ plan, target }: { plan: PastePlan | null; target: PasteArchive | null }) {
  if (!plan) {
    return target ? (
      <p className={styles.route}>
        <span>Into</span>
        <Place archive={target} />
      </p>
    ) : null;
  }

  if (plan.source.id === plan.target.id) {
    return (
      <p className={styles.route}>
        <span>Within</span>
        <Place archive={plan.target} />
      </p>
    );
  }

  return (
    <p className={styles.route}>
      <span>From</span>
      <Place archive={plan.source} />
      <ArrowRightIcon role="img" aria-label="to" />
      <Place archive={plan.target} />
    </p>
  );
}

function Place({ archive }: { archive: PasteArchive }) {
  return (
    <span className={styles.place}>
      <span className={styles.placeName} title={archive.inner ? `${archive.title}: ${archive.inner}` : archive.title}>
        {archive.title}
      </span>
      <PlatformBadge platform={archive.platform} />
    </span>
  );
}

/**
 * The animated arrow from the stack to the well, with a caption and the
 * platforms for a port.
 */
export function FlowArrow({
  plan,
  choices,
  phase,
  confirmable,
}: {
  plan: PastePlan | null;
  choices: SheetChoices | null;
  phase: string;
  confirmable: boolean;
}) {
  const caption =
    !plan || !choices ? "Loading…" : phase === "running" ? `${pasteVerbs(plan).doing}…` : flowCaption(plan, choices);
  return (
    <div className={paste.flow} data-quiet={(plan !== null && !confirmable && phase === "ready") || undefined}>
      <div className={paste.flowLine} aria-hidden="true">
        <svg className={paste.flowDashes} height="12">
          <line className={paste.dashes} x1="2" y1="6" x2="100%" y2="6" />
        </svg>
        <svg className={paste.chevrons} viewBox="0 0 26 12">
          {[0, 1, 2].map(index => (
            <path
              key={index}
              className={paste.chevron}
              d={`M${2.5 + index * 8} 1.5l4.5 4.5-4.5 4.5`}
              style={{ animationDelay: `${index * 0.16}s` }}
            />
          ))}
        </svg>
      </div>
      <div className={paste.flowText}>
        <span className={paste.flowCaption}>{caption}</span>
        {plan?.mode === "port" && (
          <span className={paste.transform}>
            <span data-platform={plan.source.platform}>
              <PlatformIcon platform={plan.source.platform} />
              {plan.source.platform}
            </span>
            <span aria-hidden="true">→</span>
            <span data-platform={plan.target.platform}>
              <PlatformIcon platform={plan.target.platform} />
              {plan.target.platform}
            </span>
          </span>
        )}
      </div>
    </div>
  );
}

/** Placeholder list of the transferred sounds while planning. */
export function PendingList({ sounds }: { sounds: readonly TransferSound[] }) {
  const shown = sounds.slice(0, PENDING_SHOWN);
  return (
    <section className={styles.list} aria-label="Sounds" data-pending="">
      <ul>
        {shown.map(sound => (
          <li key={sound.soundId} className={styles.item} data-kind={sound.soundType}>
            <KindIcon kind={sound.soundType} className={paste.rowIcon} />
            <span className={styles.itemName}>
              <span className={styles.name} title={sound.name}>
                {breakable(sound.name)}
              </span>
            </span>
            <span className={styles.placeholder} />
          </li>
        ))}
      </ul>
      {sounds.length > shown.length && <p className={paste.moreText}>{andMore(sounds.length - shown.length)}</p>}
    </section>
  );
}
