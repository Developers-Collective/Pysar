import { useRef, useState } from "react";
import type { ArchiveDocument } from "../../shared/archives";
import { errorMessage } from "../common";
import { OpenFolderIcon } from "../icons";
import type { SoundPlayer } from "./SoundPlayer";
import { useMounted } from "./useMounted";
import styles from "./ArchiveStreamFolder.module.css";

export function ArchiveStreamFolder({ archive, player }: { archive: ArchiveDocument; player: SoundPlayer }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const mounted = useMounted();
  const pending = useRef(false);

  async function choose() {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setMessage("");
    setError("");
    try {
      // No sound needs to be selected and resolving a folder never starts audio.
      const result = await player.findStreams(archive.id, null, "folder");
      if (!mounted.current || !result || result === true) return;
      if ("error" in result) setError(result.error);
      else setMessage(`Found ${result.matched} of ${result.total} missing stream files.` +
        (result.ambiguous ? ` ${result.ambiguous} fit several files of the same name: locate those one by one.` : ""));
    } catch (reason) {
      if (mounted.current) setError(errorMessage(reason));
    } finally {
      pending.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  if (!archive.streams.missing && !busy && !message && !error) return null;
  return <div className={styles.control} role="group" aria-label="Archive stream files" aria-busy={busy}>
    {(archive.streams.missing > 0 || busy) && <>
      <button type="button" disabled={busy} onClick={() => { void choose(); }}
        title="Find the missing stream files in a folder and its subfolders, to play them. The archive keeps its paths.">
        <OpenFolderIcon />
        {busy ? "Loading…" : "Find stream files…"}
      </button>
      <span className={styles.missing} role="status">{archive.streams.missing} {archive.streams.missing === 1 ? "stream file missing" : "stream files missing"}</span>
    </>}
    {message && <span className={styles.message} role="status">{message}</span>}
    {error && <span className={styles.error} role="alert">{error}</span>}
  </div>;
}
