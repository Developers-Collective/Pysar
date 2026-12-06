import { useEffect, useState } from "react";
import { singleFilesHost } from "../../features/singleFiles/singleFilesHost";

// Asked once. The host's list doesn't change while it runs.
let openableExtensions: Promise<string[]> | null = null;

/** Return the file extensions Pysar opens. Empty until the host answers. */
export function useOpenableExtensions(): readonly string[] {
  const [found, setFound] = useState<readonly string[]>([]);

  useEffect(() => {
    let live = true;
    openableExtensions ??= singleFilesHost.openable().catch(() => []);
    void openableExtensions.then(extensions => {
      if (live) {
        setFound(extensions);
      }
    });

    return () => {
      live = false;
    };
  }, []);

  return found;
}
