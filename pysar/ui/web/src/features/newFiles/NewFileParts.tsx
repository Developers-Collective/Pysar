import type { ReactElement } from "react";
import { FileIcon, KindIcon, WarningIcon } from "../../ui/icons";
import { ErrorDetails } from "../../ui/notify/ErrorDetails";
import exporting from "../../ui/sheet/ExportOptions.module.css";
import kit from "../../ui/sheet/Sheet.module.css";
import { Row } from "../creating/NewSoundParts";
import creating from "../creating/NewSoundSheet.module.css";
import { fileFacts, SOUND_TYPES } from "../creating/newSoundModel";
import { consolesOf, type FileFormatChoice, formatsOf, type NewFileAudio, type NewFileKind } from "./newFileModel";
import { NO_AUDIO_CHOSEN, onlyEncoding } from "./newFileWords";

interface AudioFileRowProps {
  kind: NewFileKind;

  /** The file as the host read it. null until one is chosen. */
  audio: NewFileAudio | null;
  reading: boolean;
  disabled: boolean;
  onChoose(): void;
}

/**
 * Show the chosen audio file and a button to choose another. Its tooltip
 * contains the path and audio facts. Files that cannot be read show an error.
 */
export function AudioFileRow({ kind, audio, reading, disabled, onChoose }: AudioFileRowProps): ReactElement {
  const usable = audio && !audio.error ? audio : null;
  const facts = usable ? fileFacts({ ...usable, error: null }, kind) : [];
  const type = SOUND_TYPES[kind];

  return (
    <div className={`${exporting.row} ${creating.row}`}>
      <span className={exporting.label}>File</span>
      <div className={exporting.place}>
        <span className={exporting.placeBox} data-kind={usable ? type : undefined}>
          {usable ? <KindIcon kind={type} /> : <FileIcon />}
          {audio ? (
            <span className={`${exporting.folderName} ${creating.data}`} title={[audio.path, ...facts].join("\n")}>
              {audio.fileName}
            </span>
          ) : (
            <span className={exporting.none}>{reading ? "Reading…" : NO_AUDIO_CHOSEN}</span>
          )}
        </span>
        <button type="button" className={exporting.choose} disabled={reading || disabled} onClick={onChoose}>
          Choose…
        </button>
      </div>
      {audio?.error && (
        <div className={creating.fileProblem}>
          <span className={creating.fieldProblem} role="alert">
            <WarningIcon />
            {audio.error}
          </span>
          <ErrorDetails details={audio.details} />
        </div>
      )}
    </div>
  );
}

interface FormatRowsProps {
  id: string;

  /** Every format on offer. null while the host lists them. */
  formats: FileFormatChoice[] | null;
  format: FileFormatChoice | null;

  /** The value of the encoding that shows. */
  encoding: string | null;

  /** Why the format can't hold the audio file. null while it can. */
  problem: string | null;
  disabled: boolean;
  onFormat(value: string): void;
  onEncoding(value: string): void;
}

/**
 * The console, the format and the encoding of a new file. A choice shows as
 * a select. Where the console leaves only one format, or the format only one
 * encoding, that one shows as plain text.
 */
export function FormatRows(props: FormatRowsProps): ReactElement {
  const { id, formats, format, encoding, problem, disabled, onFormat, onEncoding } = props;
  const all = formats ?? [];
  const own = format ? formatsOf(all, format.console) : [];
  const encodings = format?.encodings ?? [];
  const select = `${kit.select} ${creating.control}`;

  return (
    <>
      <Row id={`${id}-console`} label="Console">
        <select
          id={`${id}-console`}
          className={select}
          disabled={!formats || disabled}
          value={format?.console ?? ""}
          onChange={event => onFormat(formatsOf(all, event.target.value)[0]?.value ?? "")}
        >
          {consolesOf(all).map(console => (
            <option key={console} value={console}>
              {console}
            </option>
          ))}
        </select>
      </Row>
      <Row id={`${id}-format`} label="Format" problem={problem}>
        {own.length > 1 ? (
          <select
            id={`${id}-format`}
            className={select}
            disabled={disabled}
            value={format?.value ?? ""}
            onChange={event => onFormat(event.target.value)}
          >
            {own.map(each => (
              <option key={each.value} value={each.value}>
                {each.format}
              </option>
            ))}
          </select>
        ) : (
          <span id={`${id}-format`} className={creating.stored}>
            {format?.format}
          </span>
        )}
      </Row>
      <Row id={`${id}-encoding`} label="Encoding">
        {encodings.length > 1 ? (
          <select
            id={`${id}-encoding`}
            className={select}
            disabled={disabled}
            value={encoding ?? ""}
            onChange={event => onEncoding(event.target.value)}
          >
            {encodings.map(each => (
              <option key={each.value} value={each.value}>
                {each.label}
              </option>
            ))}
          </select>
        ) : (
          <span
            id={`${id}-encoding`}
            className={creating.stored}
            title={format ? onlyEncoding(format.format) : undefined}
          >
            {encodings[0]?.label}
          </span>
        )}
      </Row>
    </>
  );
}
