import type { ReactNode } from "react";
import { FolderIcon } from "../../ui/icons";
import styles from "../../ui/sheet/ExportOptions.module.css";
import { folderName, parentPath } from "./exportModel";

/** Keep a related set of controls under one accessible heading. */
export function Group({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section className={styles.group} aria-labelledby={id}>
      <h3 id={id} className={styles.heading}>
        {title}
      </h3>
      {children}
    </section>
  );
}

/**
 * A one-line field with its label in the form's label column.
 *
 * Pass id when the label names a field, like a select. Leave it out when the
 * row holds something else, like a folder with its Choose button.
 */
export function Row({ id, label, children }: { id?: string; label: ReactNode; children: ReactNode }) {
  return (
    <div className={styles.row}>
      {id ? (
        <label id={`${id}-label`} className={styles.label} htmlFor={id}>
          {label}
        </label>
      ) : (
        <span className={styles.label}>{label}</span>
      )}
      {children}
    </div>
  );
}

/**
 * A folder as a Row's value: its name in a read-only box with children beside
 * it, like a Choose button, and the folder it is in on a muted line below.
 * The tooltips show the full path.
 */
export function Place({ folder, children }: { folder: string | null; children?: ReactNode }) {
  const parent = folder ? parentPath(folder) : "";
  return (
    <>
      <div className={styles.place}>
        <span className={styles.placeBox}>
          <FolderIcon />
          {folder ? (
            <span className={styles.folderName} title={folder}>
              {folderName(folder)}
            </span>
          ) : (
            <span className={styles.none}>No folder chosen</span>
          )}
        </span>
        {children}
      </div>
      {parent && (
        <span className={styles.detail} title={folder ?? undefined}>
          {parent}
        </span>
      )}
    </>
  );
}
