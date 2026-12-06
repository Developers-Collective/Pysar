// Find and Commands reach the title bar's search through this registry.
// The mounted search registers its focus and command-mode callbacks here.
// Callers do not need to import the search component.

interface SearchField {
  /**
   * Focus the field and select its text. Return false while the field is
   * disabled because no archive is open.
   */
  focus(): boolean;

  /** Focus the field in command mode. */
  commands(): void;
}

const fields: SearchField[] = [];

/** Register a mounted search and return the function that unregisters it. */
export function registerSearchField(field: SearchField): () => void {
  fields.push(field);

  return () => {
    const at = fields.indexOf(field);
    if (at >= 0) {
      fields.splice(at, 1);
    }
  };
}

/**
 * Focus the title bar's search and select its text. Return false when the
 * field is disabled or no search is mounted.
 */
export function focusArchiveSearch(): boolean {
  return fields.at(-1)?.focus() ?? false;
}

/**
 * Open the title bar's command search as typing ">" does. Return false when no
 * search is mounted.
 */
export function openCommandMode(): boolean {
  const field = fields.at(-1);
  field?.commands();
  return field !== undefined;
}
