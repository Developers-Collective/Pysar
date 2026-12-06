import { memo, type ReactElement } from "react";
import { count } from "../../core/wording/words";
import { RestartIcon, RowIcon, SearchIcon, SmallPlayIcon } from "../../ui/icons";
import {
  filterTitle,
  goToLine,
  goToLineTitle,
  groupName,
  groupTitle,
  labelCount,
  outlineCaption,
  playAgainLabel,
  playsFromTitle,
  restartTitle,
} from "./editorWords";
import { withoutPrefix } from "./navigatorModel";
import { ROW, type Row, type SequenceNavigatorProps, StartContext } from "./navigatorTypes";
import styles from "./SequenceNavigator.module.css";
import { trackStyle } from "./sequenceFacts";
import { useSequenceNavigator } from "./useSequenceNavigator";

type Navigation = ReturnType<typeof useSequenceNavigator>;

/**
 * The editor's left sidebar: the start card, a label filter and the outline
 * of the labels grouped by track.
 */
export const SequenceNavigator = memo(function SequenceNavigator(props: SequenceNavigatorProps) {
  const navigation = useSequenceNavigator(props);
  const {
    query,
    setQuery,
    words,
    entry,
    focus,
    soundsAt,
    startContext,
    listed,
    rows,
    found,
    firstStop,
    scroller,
    setView,
    first,
    last,
    setActive,
    moveTo,
    go,
    escape,
    onListKey,
    busy,
    root,
    filter,
    focusIsEntry,
    empty,
  } = navigation;

  return (
    <StartContext.Provider value={startContext}>
      <nav ref={root} className={styles.navigator} aria-label="Sequence navigator">
        {/* Editor playback may start at a different label than the sound. */}
        <section className={styles.card} aria-label="This sound">
          <div className={styles.start}>{props.startsAt}</div>
          {props.reserved}
          {focus && !focusIsEntry && (
            <div className={styles.playsFrom}>
              <button
                type="button"
                className={styles.playsFromLabel}
                title={playsFromTitle(focus.symbol, focus.line)}
                onClick={() => props.onLabel(focus, true)}
              >
                <SmallPlayIcon />
                <span>Plays from</span>
                <b>{focus.name}</b>
              </button>
              {entry && (
                <button
                  type="button"
                  className={styles.back}
                  aria-label={playAgainLabel(entry.name)}
                  title={restartTitle(entry.name)}
                  onClick={props.onRestart}
                >
                  <RestartIcon />
                </button>
              )}
            </div>
          )}
        </section>
        <label className={styles.filter}>
          <SearchIcon />
          <input
            ref={filter}
            type="search"
            aria-label="Find sequence label"
            value={query}
            spellCheck={false}
            placeholder="Filter labels…"
            title={filterTitle(soundsAt.size > 0)}
            onChange={event => {
              setQuery(event.target.value);
              if (scroller.current) {
                scroller.current.scrollTop = 0;
              }
              setActive(null);
            }}
            onKeyDown={event => {
              if (event.key === "ArrowDown") {
                event.preventDefault();
                moveTo(firstStop, true);
              } else if (event.key === "Enter") {
                const row = rows[firstStop];
                if (row) {
                  event.preventDefault();
                  go(row, true);
                }
              } else if (event.key === "Escape") {
                event.preventDefault();
                event.stopPropagation();
                escape();
              }
            }}
          />
        </label>
        <div className={styles.heading} role="heading" aria-level={3}>
          <span>Labels</span>
          <small>{labelCount(found, listed.length, Boolean(words))}</small>
        </div>
        <div
          className={styles.list}
          ref={scroller}
          role="group"
          aria-label="Sequence outline"
          data-nav-list
          onKeyDown={onListKey}
          onScroll={event => {
            const top = event.currentTarget.scrollTop;
            setView(old =>
              old.top === top
                ? old
                : {
                    ...old,
                    top,
                  },
            );
          }}
          onPointerEnter={() => {
            busy.current = true;
          }}
          onPointerLeave={() => {
            busy.current = false;
          }}
          onFocus={() => {
            busy.current = true;
          }}
          onBlur={event => {
            if (!event.currentTarget.contains(event.relatedTarget as Node)) {
              busy.current = false;
            }
          }}
        >
          <div
            className={styles.rows}
            style={{
              height: rows.length * ROW,
            }}
          >
            {rows.slice(first, last).map((row, i) => (
              <ListRow key={row.key} row={row} index={first + i} navigation={navigation} />
            ))}
          </div>
          {!rows.length && <p className={styles.empty}>{empty}</p>}
        </div>
      </nav>
    </StartContext.Provider>
  );
});

/** One row of the navigator's virtualized list, placed by its index. */
function ListRow({ row, index, navigation }: { row: Row; index: number; navigation: Navigation }): ReactElement {
  const place = { top: index * ROW, height: ROW };
  if (row.type === "caption") {
    return (
      <div className={styles.caption} style={place}>
        {outlineCaption(row.caption)}
      </div>
    );
  }

  const common = {
    "data-row": row.key,
    tabIndex: index === navigation.activeIndex ? 0 : -1,
    type: "button" as const,
    style: place,
    onFocus: () => navigation.setActive(row.key),
    onClick: () => navigation.go(row, true),
  };

  if (row.type === "line") {
    return (
      <button {...common} className={styles.row} data-line title={goToLineTitle(row.line)}>
        <span className={styles.mark}>
          <RowIcon name="line" className={styles.icon} />
        </span>
        <span className={styles.goLine}>{goToLine(row.line)}</span>
      </button>
    );
  }

  if (row.type === "group") {
    return (
      <button
        {...common}
        className={`${styles.row} ${styles.group}`}
        aria-expanded={row.open}
        title={groupTitle(row.group, row.count)}
      >
        <span className={styles.mark}>
          <span className={styles.fold} />
        </span>
        <span className={styles.groupName}>
          {typeof row.group === "number" ? (
            <span className={styles.swatch} style={trackStyle(row.group)} data-track />
          ) : (
            <span className={styles.swatch} />
          )}
          {typeof row.group === "number" && row.lead ? (
            <>
              <span className={styles.groupTrack}>{row.group}</span>
              <LabelName name={row.lead.name} prefix={navigation.prefix} />
            </>
          ) : (
            <span>{groupName(row.group)}</span>
          )}
        </span>
        <small className={styles.count}>{count(row.count)}</small>
      </button>
    );
  }

  const { label, kind, start, starts, match, grouped } = row;
  return (
    <button
      {...common}
      className={styles.row}
      data-kind={kind}
      data-start={start || undefined}
      data-starts={!start && starts.length ? "" : undefined}
      data-current={label === navigation.current || undefined}
      data-elsewhere={!label.included || undefined}
      data-grouped={grouped || undefined}
      data-symbol={label.symbol}
      title={navigation.hintOf(row)}
    >
      <span className={styles.mark}>
        <RowIcon name={start ? "start" : starts.length ? "starts" : kind} className={styles.icon} />
      </span>
      <LabelName name={label.name} prefix={navigation.prefix} />
      {match && <small className={styles.match}>{match}</small>}
    </button>
  );
}

/**
 * A label's name. The prefix that all names share is muted and is the first
 * part to truncate. Inside a track group the prefix is left out.
 */
function LabelName({ name, prefix }: { name: string; prefix: string }): ReactElement {
  const rest = withoutPrefix(name, prefix);
  const quiet = name.slice(0, name.length - rest.length);
  return (
    <span className={styles.name}>
      {quiet && <span className={styles.prefix}>{quiet}</span>}
      <span>{rest}</span>
    </span>
  );
}
