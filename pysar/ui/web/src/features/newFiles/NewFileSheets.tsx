import { type ReactElement, useEffect, useState } from "react";
import { NewArchiveSheet } from "./NewArchiveSheet";
import { NewFileSheet } from "./NewFileSheet";
import { newFilesHost } from "./newFileHost";
import type { NewKind } from "./newFileModel";

/**
 * Show the New stream file, New wave file or New archive sheet while one is
 * open. The File menu's New items and their commands open them. App mounts
 * this once.
 */
export function NewFileSheetsHost(): ReactElement | null {
  // A sheet asked for again starts over, so each request gets a number.
  const [shown, setShown] = useState<{ kind: NewKind; nonce: number } | null>(null);

  useEffect(() => {
    return newFilesHost.onRequested(kind => {
      setShown(now => ({ kind, nonce: (now?.nonce ?? 0) + 1 }));
    });
  }, []);

  if (!shown) {
    return null;
  }

  const close = (): void => {
    setShown(now => (now?.nonce === shown.nonce ? null : now));
  };

  if (shown.kind === "archive") {
    return <NewArchiveSheet key={shown.nonce} onClose={close} />;
  }

  return <NewFileSheet key={shown.nonce} kind={shown.kind} onClose={close} />;
}
