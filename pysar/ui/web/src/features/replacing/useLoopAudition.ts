import { useEffect, useState } from "react";
import { auditionReplace } from "./replaceHost";
import type { LoopChoice } from "./replaceTypes";

// How long the loop fields rest before the host prepares the new audio with
// their loop, in ms. Typing a number then asks once.
const SETTLE_MS = 250;

/**
 * The token that plays a decoded audio file with the loop set in a sheet.
 *
 * path is the file, or null for a file whose loop can't be set. The host
 * gives a token per loop. While it prepares a changed loop, the token of the
 * loop before stays, so audio that plays isn't started over twice. null
 * until the host has answered for the file.
 */
export function useLoopAudition(sessionId: string, path: string | null, chosen: LoopChoice | undefined): string | null {
  const [held, setHeld] = useState<{ path: string; token: string } | null>(null);
  const key = path === null || chosen === undefined ? null : JSON.stringify([path, chosen]);

  useEffect(() => {
    if (key === null || path === null || chosen === undefined) {
      return;
    }

    let live = true;
    const timer = window.setTimeout(() => {
      void auditionReplace(sessionId, path, chosen).then(
        answer => {
          if (live && "token" in answer) {
            setHeld({ path, token: answer.token });
          }
        },
        () => {},
      );
    }, SETTLE_MS);

    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [sessionId, key]);

  return held && held.path === path ? held.token : null;
}
