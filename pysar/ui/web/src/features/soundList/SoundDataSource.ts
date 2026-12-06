import type { SoundPage, SoundRow, SoundStateSummary } from "../../../shared/archives";
import { ALL_KINDS } from "../../core/search/soundSearch";

export const SOUND_PAGE_SIZE = 128;
const SOUND_CACHE_PAGES = 8;

/**
 * Maximum rows per host response. Keep this in sync with PAGE_LIMIT in
 * pysar/ui/sounds/sound_list.py.
 */
export const SOUND_RANGE_LIMIT = 256;

type FetchPage = (id: string, offset: number, limit: number, query: string, types: number) => Promise<SoundPage | null>;

interface CachedPage {
  id: string;
  query: string;
  types: number;
  page: SoundPage;
}

interface Demand {
  id: string;
  query: string;
  types?: number;
  pages: number[];
  onPage(page: SoundPage): void;
  onError(error: Error): void;
}

/**
 * How an archive's sound list was left: the search, the kind filter, the
 * scroll position in px and the selected row.
 */
export interface SoundView {
  query: string;
  types?: number;
  scrollTop: number;
  selected: number | null;
  total?: number;
}

/** Whether two demands ask for the same archive, search and filter. */
function sameList(a: Demand, b: Demand): boolean {
  return a.id === b.id && a.query === b.query && (a.types ?? ALL_KINDS) === (b.types ?? ALL_KINDS);
}

/**
 * The pages of the sound lists of every archive in the window.
 *
 * The cache holds at most SOUND_CACHE_PAGES pages. The host is asked for one
 * page at a time. Scrolling and searching replace the pages the list waits
 * for, and requests for the old pages aren't queued.
 */
export class SoundDataSource {
  private cache = new Map<string, CachedPage>();
  private views = new Map<string, SoundView>();
  private live = new Set<string>();
  private demand: Demand | null = null;
  private running = false;
  private fetchPage: FetchPage;

  // Keys of the pages fetched before an edit. These pages keep showing until
  // they are fetched again. revisions holds each archive's edit revision.
  private stale = new Set<string>();
  private revisions = new Map<string, number>();
  private fetching: string | null = null;

  // Per-archive state counts from the latest page.
  private summaries = new Map<string, SoundStateSummary>();

  constructor(fetchPage: FetchPage) {
    this.fetchPage = fetchPage;
  }

  /**
   * Record the archive's edit revision (ArchiveDocument.editRevision).
   *
   * When the revision changes, the archive's pages are fetched again. Row
   * fields like SoundRow.empty can change with edits. The old pages show until
   * the new ones arrive.
   */
  revise(id: string, editRevision: number): void {
    const known = this.revisions.get(id);
    this.revisions.set(id, editRevision);
    if (known !== undefined && known !== editRevision) {
      this.refresh(id);
    }
  }

  /**
   * Fetch the archive's pages again, for example after
   * desktop.onSoundRowsChanged. The old pages show until the new ones arrive.
   */
  refresh(id: string): void {
    for (const [key, entry] of this.cache) {
      if (entry.id === id) {
        this.stale.add(key);
      }
    }

    // A page in flight may predate the change.
    if (this.fetching && JSON.parse(this.fetching)[0] === id) {
      this.stale.add(this.fetching);
    }

    void this.pump();
  }

  get cachedPageCount(): number {
    return this.cache.size;
  }

  get cachedRowCount(): number {
    let rows = 0;
    for (const entry of this.cache.values()) {
      rows += entry.page.rows.length;
    }

    return rows;
  }

  private key(id: string, query: string, page: number, types = ALL_KINDS): string {
    return JSON.stringify([id, query, types, page]);
  }

  row(id: string, query: string, index: number, types = ALL_KINDS): SoundRow | undefined {
    const entry = this.cache.get(this.key(id, query, Math.floor(index / SOUND_PAGE_SIZE), types));
    return entry?.page.rows[index % SOUND_PAGE_SIZE];
  }

  total(id: string, query: string, types = ALL_KINDS): number | undefined {
    for (const entry of this.cache.values()) {
      if (entry.id === id && entry.query === query && entry.types === types) {
        return entry.page.total;
      }
    }
  }

  /**
   * Return archive-wide state counts from the latest page response. Search
   * and filters do not affect these counts. undefined means no response yet.
   */
  stateSummary(id: string): SoundStateSummary | undefined {
    return this.summaries.get(id);
  }

  private took(id: string, page: SoundPage): void {
    if (page.states && this.live.has(id)) {
      this.summaries.set(id, page.states);
    }
  }

  /**
   * Return how the archive's list was left for this search and filter. A
   * list that was left with another search or filter starts at the top with
   * nothing selected.
   */
  view(id: string, query: string, types = ALL_KINDS): SoundView {
    const view = this.views.get(id);
    if (view?.query === query && (view.types ?? ALL_KINDS) === types) {
      return view;
    }

    return { query, types, scrollTop: 0, selected: null };
  }

  saveView(id: string, view: SoundView): void {
    if (this.live.has(id)) {
      this.views.set(id, view);
    }
  }

  /**
   * Find a sound in the searched and filtered list. Return its row index and
   * the number of rows in the list, or null when the search or filter hides
   * the sound.
   *
   * Cached pages are tried first. Otherwise this binary-searches pages from
   * the host. The host lists sounds in ID order for any search. A filtered
   * list has no more sounds before this sound than the unfiltered list. So
   * the sound's page in the unfiltered list is an upper bound and the first
   * page tried. The page that holds the sound is cached so its row shows at
   * once.
   */
  async locate(
    id: string,
    query: string,
    types: number,
    soundId: number,
  ): Promise<{ index: number; total: number } | null> {
    for (const entry of this.cache.values()) {
      if (entry.id !== id || entry.query !== query || entry.types !== types) {
        continue;
      }

      const at = entry.page.rows.findIndex(row => row.sound_id === soundId);
      if (at >= 0) {
        return { index: entry.page.offset + at, total: entry.page.total };
      }
    }

    const known = this.total(id, query, types);
    let low = 0;
    let high = Math.floor(soundId / SOUND_PAGE_SIZE);
    if (known !== undefined) {
      high = Math.min(high, Math.ceil(known / SOUND_PAGE_SIZE) - 1);
    }

    let page = high;
    while (low <= high) {
      const result = await this.fetchPage(id, page * SOUND_PAGE_SIZE, SOUND_PAGE_SIZE, query, types);
      if (result) {
        this.took(id, result);
      }

      if (!result || result.total === 0) {
        return null;
      }

      const { rows } = result;

      // The list can be shorter than assumed. Never search past its last page.
      high = Math.min(high, Math.ceil(result.total / SOUND_PAGE_SIZE) - 1);
      if (!rows.length) {
        if (page <= high) {
          return null;
        }
      } else if (soundId < rows[0]!.sound_id) {
        high = Math.min(high, page - 1);
      } else if (soundId > rows[rows.length - 1]!.sound_id) {
        low = page + 1;
      } else {
        const at = rows.findIndex(row => row.sound_id === soundId);
        if (at < 0) {
          return null;
        }

        const key = this.key(id, query, page, types);
        if (this.live.has(id) && !this.cache.has(key)) {
          this.cache.set(key, { id, query, types, page: result });
          while (this.cache.size > SOUND_CACHE_PAGES) {
            this.cache.delete(this.cache.keys().next().value!);
          }
        }

        return { index: page * SOUND_PAGE_SIZE + at, total: result.total };
      }

      page = Math.floor((low + high) / 2);
    }

    return null;
  }

  /**
   * Return the rows first to last from cached pages, or null when a page isn't
   * cached. The range stops at the list's end.
   *
   * A Shift-press uses these rows to select a range at once. The selection is
   * then complete before a drag can start.
   */
  rowsAtHand(id: string, query: string, types: number, first: number, last: number): SoundRow[] | null {
    const total = this.total(id, query, types);
    if (total === undefined) {
      return null;
    }

    const end = Math.min(last, total - 1);
    const known: SoundRow[] = [];
    for (let index = first; index <= end; index++) {
      const row = this.row(id, query, index, types);
      if (!row) {
        return null;
      }

      known.push(row);
    }

    return known.length === end - first + 1 ? known : null;
  }

  /**
   * Return the rows first to last, for range selections and Select All. The
   * range stops at the list's end.
   *
   * Cached pages are used when they cover the range. Otherwise the host is
   * asked for SOUND_RANGE_LIMIT rows at a time. Pass more to stop early. It
   * gets the rows fetched so far and returns false to stop.
   *
   * The fetched rows aren't cached. There can be many, and caching them would
   * evict the pages the list shows.
   */
  async rowsFrom(
    id: string,
    query: string,
    types: number,
    first: number,
    last: number,
    more?: (rows: readonly SoundRow[]) => boolean,
  ): Promise<SoundRow[]> {
    const known = this.rowsAtHand(id, query, types, first, last);
    if (known) {
      return known;
    }

    const rows: SoundRow[] = [];
    for (let offset = first; offset <= last; ) {
      const limit = Math.min(SOUND_RANGE_LIMIT, last - offset + 1);
      const page = await this.fetchPage(id, offset, limit, query, types);
      if (!page) {
        break;
      }

      rows.push(...page.rows);
      offset += page.rows.length;
      if (page.rows.length < limit || offset >= page.total || (more && !more(rows))) {
        break;
      }
    }

    return rows;
  }

  /** Forget the pages, views and counts of every archive not in ids. */
  retain(ids: readonly string[]): void {
    this.live = new Set(ids);
    for (const [key, entry] of this.cache) {
      if (!this.live.has(entry.id)) {
        this.cache.delete(key);
        this.stale.delete(key);
      }
    }

    for (const id of this.views.keys()) {
      if (!this.live.has(id)) {
        this.views.delete(id);
      }
    }

    for (const id of this.revisions.keys()) {
      if (!this.live.has(id)) {
        this.revisions.delete(id);
      }
    }

    for (const id of this.summaries.keys()) {
      if (!this.live.has(id)) {
        this.summaries.delete(id);
      }
    }

    if (this.demand && !this.live.has(this.demand.id)) {
      this.demand = null;
    }
  }

  /**
   * Fetch the pages that the list waits for, one at a time. Each call
   * replaces the pages of the call before. Call the returned function when
   * the list no longer waits for them.
   */
  watch(demand: Demand): () => void {
    this.demand = demand;

    // The cache evicts the oldest pages first. Moving the visible pages to the
    // end keeps them cached the longest.
    for (const page of demand.pages) {
      const key = this.key(demand.id, demand.query, page, demand.types);
      const existing = this.cache.get(key);
      if (existing) {
        this.cache.delete(key);
        this.cache.set(key, existing);
      }
    }

    void this.pump();
    return () => {
      if (this.demand === demand) {
        this.demand = null;
      }
    };
  }

  private async pump(): Promise<void> {
    if (this.running) {
      return;
    }

    this.running = true;
    try {
      while (this.demand) {
        const demand = this.demand;
        const index = demand.pages.find(page => {
          const key = this.key(demand.id, demand.query, page, demand.types);
          return !this.cache.has(key) || this.stale.has(key);
        });
        if (index === undefined) {
          break;
        }

        await this.fetchFor(demand, index);
      }
    } finally {
      this.running = false;
    }
  }

  // Fetch one page that demand waits for and cache it. The list gets the page
  // only while it still waits for the same search and filter.
  private async fetchFor(demand: Demand, index: number): Promise<void> {
    const key = this.key(demand.id, demand.query, index, demand.types);
    this.fetching = key;
    this.stale.delete(key);

    let page: SoundPage | null;
    try {
      const types = demand.types ?? ALL_KINDS;
      page = await this.fetchPage(demand.id, index * SOUND_PAGE_SIZE, SOUND_PAGE_SIZE, demand.query, types);
    } catch (error) {
      this.fetching = null;
      const current = this.demand;
      if (current && sameList(current, demand)) {
        this.demand = null;
        current.onError(error instanceof Error ? error : new Error(String(error)));
      }
      return;
    }

    this.fetching = null;
    if (!page) {
      if (this.demand === demand) {
        this.demand = null;
      }
      return;
    }

    this.took(demand.id, page);
    if (this.live.has(demand.id)) {
      this.cache.set(key, { id: demand.id, query: demand.query, types: demand.types ?? ALL_KINDS, page });
      while (this.cache.size > SOUND_CACHE_PAGES) {
        this.cache.delete(this.cache.keys().next().value!);
      }
    }

    const current = this.demand;
    if (current && sameList(current, demand)) {
      current.onPage(page);
    }
  }
}
