import type { ReactElement } from "react";
import { breakable } from "../details/InspectorParts";
import { SlashCircleIcon, WarningIcon } from "../icons";
import { ErrorDetails } from "../notify/ErrorDetails";
import styles from "./Sheet.module.css";

interface ProblemProps {
  title: string | null;
  message: string;
  details?: string | null;

  /** Use "earlier" for the refusal of an earlier attempt. */
  tone?: "error" | "blocked" | "earlier";
}

/**
 * Explain an error or why an action is blocked. Earlier attempts can show
 * their refusal here too. Error details and message text remain selectable.
 */
export function Problem({ title, message, details, tone = "error" }: ProblemProps): ReactElement {
  return (
    <div className={styles.problem} data-tone={tone} role={tone === "error" ? "alert" : "status"}>
      {tone === "blocked" ? <SlashCircleIcon /> : <WarningIcon />}
      <div className={styles.problemText}>
        <p>
          {title && <strong>{title}</strong>}
          {breakable(message)}
        </p>
        <ErrorDetails details={details} />
      </div>
    </div>
  );
}
