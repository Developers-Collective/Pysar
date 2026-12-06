import { type ReactElement, type ReactNode, useState } from "react";
import type { WaveSoundDataEdit, WaveSoundDataList, WaveSoundDataResult } from "../../../shared/waveSoundData";
import type { WaveList } from "../../../shared/waves";
import { useHostFetch } from "../../core/useHostFetch";
import type { ArchiveTab } from "../../core/workspace/useArchiveTabs";
import { errorToast, showToast } from "../../ui/notify/Toasts";
import { undoOf } from "../../ui/notify/undo";
import { ViewHeader } from "../../ui/panel/PanelParts";
import panel from "../../ui/panel/panel.module.css";
import { SidebarTakeover, useOpenSidebarOnce } from "../../ui/sidebar/Sidebar";
import { useWavePlayback } from "./useWavePlayback";
import styles from "./WaveSoundData.module.css";
import layout from "./WavesView.module.css";
import { WsdAddEntrySheet } from "./WsdAddEntrySheet";
import { WsdCreateSoundSheet } from "./WsdCreateSoundSheet";
import { WsdEntryDetails } from "./WsdEntryDetails";
import { WsdEntryList } from "./WsdEntryList";
import { WsdFileList } from "./WsdFileList";
import { WsdToolbar } from "./WsdToolbar";
import { getWaves } from "./wavesHost";
import { editWaveSoundData, getWaveSoundData, getWaveSoundDataFile, importWaveSoundDataAudio } from "./wsdHost";
import { wsdWords } from "./wsdWords";

interface WaveSoundDataViewProps {
  archive: ArchiveTab;
  modeControl: ReactNode;
}

interface SoundSource {
  file: number;
  entry: number;
  list: WaveSoundDataList;
}

/** Browse WSD files beside their entries, with entry settings in Details. */
export function WaveSoundDataView({ archive, modeControl }: WaveSoundDataViewProps): ReactElement {
  const [pickedFile, setFile] = useState<number | null>(null);
  const [pickedEntry, setEntry] = useState<number | null>(null);
  const [refresh, setRefresh] = useState(0);
  const [busy, setBusy] = useState(false);
  const [creating, setCreating] = useState<SoundSource | null>(null);
  const [adding, setAdding] = useState<{ file: number; waves: WaveList } | null>(null);
  const playback = useWavePlayback(archive.id);
  const version = `${archive.editRevision}/${refresh}`;
  const listing = useHostFetch(archive.id, version, () => getWaveSoundData(archive.id));
  const waves = useHostFetch(archive.id, version, () => getWaves(archive.id));
  const list = listing.value;
  const file = list?.files.find(each => each.id === pickedFile) ?? list?.files[0];
  const details = useHostFetch(file ? `${archive.id}/${file.id}` : null, version, () =>
    getWaveSoundDataFile(archive.id, file!.id),
  );
  const detail = details.value && !("error" in details.value) ? details.value : null;
  const entry = detail?.entries.find(each => each.index === pickedEntry) ?? detail?.entries[0];
  const currentWaves = waves.value?.editRevision === list?.editRevision ? waves.value : undefined;
  const disabled =
    busy ||
    listing.loading ||
    details.loading ||
    !list?.editable ||
    Boolean(detail && detail.editRevision !== list?.editRevision);
  const manageReason = !list?.editable ? wsdWords.readOnly : !list.manageFiles ? wsdWords.standalone : undefined;
  const editReason = disabled ? (list?.editable ? wsdWords.loading : wsdWords.readOnly) : undefined;
  const error =
    listing.error ?? details.error ?? (details.value && "error" in details.value ? details.value.error : null);
  const heading = `wsd-${archive.id}`;
  useOpenSidebarOnce("right");

  function accept(result: WaveSoundDataResult): void {
    setFile(result.file ?? null);
    setEntry(result.entry ?? null);
    setRefresh(value => value + 1);
    showToast({ text: result.message ?? "", undo: undoOf(archive.id, result.undo ?? null) });
  }

  async function run(perform: () => Promise<WaveSoundDataResult>): Promise<void> {
    if (busy) {
      return;
    }

    setBusy(true);
    playback.stop();
    try {
      const result = await perform();
      if (result.error) {
        showToast(errorToast(result));
      } else if (result.changed) {
        accept(result);
      }
    } catch (reason) {
      showToast(errorToast(reason));
    } finally {
      setBusy(false);
    }
  }

  function edit(request: WaveSoundDataEdit): void {
    if (!list) {
      return;
    }

    void run(() => editWaveSoundData(archive.id, list.editRevision, request));
  }

  return (
    <section className={panel.view} aria-labelledby={heading} aria-busy={busy || listing.loading}>
      <ViewHeader id={heading} title="Waves" archive={archive} actions={modeControl} />
      <WsdToolbar
        entryReason={editReason ?? (!entry ? wsdWords.chooseEntry : undefined)}
        createReason={manageReason ?? (list?.players.length ? undefined : wsdWords.noPlayers)}
        deleteEntryReason={entry?.users.length ? wsdWords.used : undefined}
        deleteFileReason={
          editReason ?? manageReason ?? detail?.deleteReason ?? (!file ? wsdWords.chooseFile : undefined)
        }
        onCreateSound={() => {
          if (file && entry && list) {
            setCreating({ file: file.id, entry: entry.index, list });
          }
        }}
        onDuplicate={() => file && entry && edit({ action: "duplicate", file: file.id, entry: entry.index })}
        onDeleteEntry={() => file && entry && edit({ action: "remove", file: file.id, entry: entry.index })}
        onDeleteFile={() => file && edit({ action: "delete", file: file.id })}
      />
      <div className={layout.layout}>
        <WsdFileList
          archiveId={archive.id}
          list={list}
          selected={file?.id ?? null}
          busy={busy || listing.loading}
          createReason={manageReason}
          onCreate={() => edit({ action: "create" })}
          onSelect={id => {
            setFile(id);
            setEntry(null);
          }}
        />
        <div className={layout.waves}>
          {file && (
            <WsdEntryList
              key={`${file.id}/${list?.editRevision}`}
              detail={detail}
              selected={entry?.index ?? null}
              disabled={disabled}
              onSelect={setEntry}
              addReason={currentWaves?.waves.length ? undefined : wsdWords.noWaves}
              onAdd={() => {
                if (currentWaves) {
                  playback.stop();
                  setAdding({ file: file.id, waves: currentWaves });
                }
              }}
              onImport={() => {
                if (list) {
                  void run(() => importWaveSoundDataAudio(archive.id, list.editRevision, file.id, null));
                }
              }}
            />
          )}
          {error ? (
            <p className={styles.empty} role="alert">
              {error}
            </p>
          ) : (
            !detail?.entries.length && (
              <div className={styles.empty}>
                {listing.loading || (file && details.loading)
                  ? wsdWords.loading
                  : file
                    ? wsdWords.emptyEntries
                    : wsdWords.emptyFiles}
              </div>
            )
          )}
        </div>
      </div>
      <SidebarTakeover side="right" label="Details" title="Details">
        {file && detail && entry ? (
          <WsdEntryDetails
            key={`${file.id}/${entry.index}/${detail.editRevision}`}
            archiveId={archive.id}
            detail={detail}
            entry={entry}
            waves={currentWaves}
            playback={playback}
            disabled={disabled}
            onSave={patch => edit({ action: "update", file: file.id, entry: entry.index, patch })}
          />
        ) : (
          <div className={styles.empty}>{file ? wsdWords.chooseEntry : wsdWords.chooseFile}</div>
        )}
      </SidebarTakeover>
      {creating && (
        <WsdCreateSoundSheet
          archiveId={archive.id}
          {...creating}
          onCreated={accept}
          onClose={() => setCreating(null)}
        />
      )}
      {adding && (
        <WsdAddEntrySheet archiveId={archive.id} {...adding} onAdded={accept} onClose={() => setAdding(null)} />
      )}
    </section>
  );
}
