import type { ReactElement, ReactNode } from "react";
import view from "../../ui/details/Details.module.css";

/**
 * A section of region settings under a bold heading and a hairline, like
 * "Envelope". note shows after the heading, like "The key".
 */
export function SettingsGroup({
  name,
  note,
  children,
}: {
  name: string;
  note?: ReactNode;
  children: ReactNode;
}): ReactElement {
  return (
    <section className={view.section}>
      <h4 className={view.heading}>
        {name}
        {note && <span>{note}</span>}
      </h4>
      {children}
    </section>
  );
}
