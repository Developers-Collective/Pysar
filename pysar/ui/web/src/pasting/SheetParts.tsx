import type { PasteArchive, PastePlan, TransferSound } from "../../shared/pasting";
import { ArrowRightIcon, KindIcon, PlatformIcon, SlashCircleIcon, WarningIcon } from "../icons";
import { PlatformBadge } from "../shell/PlatformBadge";
import { breakable } from "../sounds/InspectorParts";
import type { SheetChoices } from "./pasteChoices";
import { flowCaption, pasteVerbs } from "./pasteWording";
import styles from "./PasteSheet.module.css";

// Sounds listed while planning.
const PENDING_SHOWN = 4;

/** Like "From Galaxy [Wii] → Odyssey [Wii U]". */
export function Route({ plan, target }: { plan: PastePlan | null; target: PasteArchive | null }) {
  if (!plan) return target ? <p className={styles.route}><span>Into</span><Place archive={target} /></p> : null;
  if (plan.source.id === plan.target.id) return <p className={styles.route}><span>Within</span><Place archive={plan.target} /></p>;
  return (
    <p className={styles.route}>
      <span>From</span><Place archive={plan.source} />
      <ArrowRightIcon role="img" aria-label="to" />
      <Place archive={plan.target} />
    </p>
  );
}

function Place({ archive }: { archive: PasteArchive }) {
  return (
    <span className={styles.place}>
      <span className={styles.placeName} title={archive.inner ? `${archive.title}: ${archive.inner}` : archive.title}>{archive.title}</span>
      <PlatformBadge platform={archive.platform} />
    </span>
  );
}

/** The animated arrow from the stack to the well, with a caption and the platforms for a port. */
export function FlowArrow({ plan, choices, phase, confirmable }: { plan: PastePlan | null; choices: SheetChoices | null; phase: string; confirmable: boolean }) {
  const caption = !plan || !choices ? "Loading…" : phase === "running" ? `${pasteVerbs(plan).doing}…` : flowCaption(plan, choices);
  return (
    <div className={styles.flow} data-quiet={(plan !== null && !confirmable && phase === "ready") || undefined}>
      <div className={styles.flowLine} aria-hidden="true">
        <svg className={styles.flowDashes} height="12">
          <line className={styles.dashes} x1="2" y1="6" x2="100%" y2="6" />
        </svg>
        <svg className={styles.chevrons} viewBox="0 0 26 12">
          {[0, 1, 2].map(index => (
            <path key={index} className={styles.chevron} d={`M${2.5 + index * 8} 1.5l4.5 4.5-4.5 4.5`} style={{ animationDelay: `${index * 0.16}s` }} />
          ))}
        </svg>
      </div>
      <div className={styles.flowText}>
        <span className={styles.flowCaption}>{caption}</span>
        {plan?.mode === "port" && (
          <span className={styles.transform}>
            <span data-platform={plan.source.platform}><PlatformIcon platform={plan.source.platform} />{plan.source.platform}</span>
            <span aria-hidden="true">→</span>
            <span data-platform={plan.target.platform}><PlatformIcon platform={plan.target.platform} />{plan.target.platform}</span>
          </span>
        )}
      </div>
    </div>
  );
}

/** An error, a block reason, or (earlier) last attempt's refusal. The text is selectable. */
export function Problem({ title, message, tone = "error" }: { title: string | null; message: string; tone?: "error" | "blocked" | "earlier" }) {
  return (
    <div className={styles.problem} data-tone={tone} role={tone === "error" ? "alert" : "status"}>
      {tone === "blocked" ? <SlashCircleIcon /> : <WarningIcon />}
      <p>{title && <strong>{title}</strong>}{breakable(message)}</p>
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
            <KindIcon kind={sound.soundType} className={styles.rowIcon} />
            <span className={styles.itemName}><span className={styles.name} title={sound.name}>{breakable(sound.name)}</span></span>
            <span className={styles.placeholder} />
          </li>
        ))}
      </ul>
      {sounds.length > shown.length && <p className={styles.moreText}>and {(sounds.length - shown.length).toLocaleString("en-US")} more</p>}
    </section>
  );
}
