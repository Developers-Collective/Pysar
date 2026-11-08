import type { SoundPage, SoundRow, SoundStateSummary } from "../../shared/archives";

export const SOUND_PAGE_SIZE = 128;
const SOUND_CACHE_PAGES = 8;
/** The most rows the host returns at once (PAGE_LIMIT in pysar/ui/archives/sound_list.py) */
export const SOUND_RANGE_LIMIT = 256;

type FetchPage = (id: string, offset: number, limit: number, query: string, types: number) => Promise<SoundPage | null>;
interface CachedPage { id: string; query: string; types: number; page: SoundPage }
interface Demand {
  id: string;
  query: string;
  types?: number;
  pages: number[];
  onPage(page: SoundPage): void;
  onError(error: Error): void;
}
export interface SoundView { query: string; types?: number; scrollTop: number; selected: number | null; total?: number }

/** One bounded page cache and one in-flight page request for the whole window. Scrolling and
    searching replace the demand instead of queueing requests. */
export class SoundDataSource {
  private cache = new Map<string, CachedPage>();
  private views = new Map<string, SoundView>();
  private live = new Set<string>();
  private demand: Demand | null = null;
  private running = false;
  private fetchPage: FetchPage;
  // Pages fetched before an edit. They keep showing until refetched. revisions holds each
  // archive's page revision.
  private stale = new Set<string>();
  private revisions = new Map<string, number>();
  private fetching: string | null = null;
  // Per-archive state counts from the latest page.
  private summaries = new Map<string, SoundStateSummary>();

  constructor(fetchPage: FetchPage) { this.fetchPage = fetchPage; }

  /** Sets the archive's edit revision (ArchiveDocument.editRevision). Pages from another
      revision are refetched, since row fields like SoundRow.empty can change with edits. Old
      pages show until the new ones arrive. */
  revise(id: string, editRevision: number) {
    const known = this.revisions.get(id);
    this.revisions.set(id, editRevision);
    if (known !== undefined && known !== editRevision) this.refresh(id);
  }

  /** Refetches the archive's pages after desktop.onSoundRowsChanged. Old pages show meanwhile. */
  refresh(id: string) {
    for (const [key, entry] of this.cache) if (entry.id === id) this.stale.add(key);
    // A page in flight may predate the change.
    if (this.fetching && JSON.parse(this.fetching)[0] === id) this.stale.add(this.fetching);
    void this.pump();
  }

  get cachedPageCount() { return this.cache.size; }
  get cachedRowCount() { return [...this.cache.values()].reduce((sum, entry) => sum + entry.page.rows.length, 0); }

  private key(id: string, query: string, page: number, types = 7) { return JSON.stringify([id, query, types, page]); }

  row(id: string, query: string, index: number, types = 7): SoundRow | undefined {
    return this.cache.get(this.key(id, query, Math.floor(index / SOUND_PAGE_SIZE), types))?.page.rows[index % SOUND_PAGE_SIZE];
  }

  total(id: string, query: string, types = 7): number | undefined {
    for (const entry of this.cache.values()) if (entry.id === id && entry.query === query && entry.types === types) return entry.page.total;
  }

  /** State counts from the latest page (SoundPage.states), independent of search and filter */
  stateSummary(id: string): SoundStateSummary | undefined { return this.summaries.get(id); }

  private took(id: string, page: SoundPage) { if (page.states && this.live.has(id)) this.summaries.set(id, page.states); }

  view(id: string, query: string, types = 7): SoundView {
    const view = this.views.get(id);
    return view?.query === query && (view.types ?? 7) === types ? view : { query, types, scrollTop: 0, selected: null };
  }

  saveView(id: string, view: SoundView) { if (this.live.has(id)) this.views.set(id, view); }

  /** A sound's index in the searched and filtered list, plus the list's total. null when the
      search or filter hides it.

      Uses cached pages when possible. Otherwise it binary-searches pages from the host. The host
      lists sounds in id order for any search (archives/sound_list.py). No more sounds precede it
      than in the unfiltered list, so its unfiltered page is an upper bound and the first page
      tried. The page it's found on is cached so its row shows at once. */
  async locate(id: string, query: string, types: number, soundId: number): Promise<{ index: number; total: number } | null> {
    for (const entry of this.cache.values()) {
      if (entry.id !== id || entry.query !== query || entry.types !== types) continue;
      const at = entry.page.rows.findIndex(row => row.sound_id === soundId);
      if (at >= 0) return { index: entry.page.offset + at, total: entry.page.total };
    }
    const known = this.total(id, query, types);
    let low = 0;
    let high = Math.floor(soundId / SOUND_PAGE_SIZE);
    if (known !== undefined) high = Math.min(high, Math.ceil(known / SOUND_PAGE_SIZE) - 1);
    let page = high;
    while (low <= high) {
      const result = await this.fetchPage(id, page * SOUND_PAGE_SIZE, SOUND_PAGE_SIZE, query, types);
      if (result) this.took(id, result);
      if (!result || result.total === 0) return null;
      const { rows } = result;
      // The list is shorter than assumed. Try its last page next.
      high = Math.min(high, Math.ceil(result.total / SOUND_PAGE_SIZE) - 1);
      if (!rows.length) {
        if (page <= high) return null;
      } else if (soundId < rows[0]!.sound_id) {
        high = Math.min(high, page - 1);
      } else if (soundId > rows[rows.length - 1]!.sound_id) {
        low = page + 1;
      } else {
        const at = rows.findIndex(row => row.sound_id === soundId);
        if (at < 0) return null;
        const key = this.key(id, query, page, types);
        if (this.live.has(id) && !this.cache.has(key)) {
          this.cache.set(key, { id, query, types, page: result });
          while (this.cache.size > SOUND_CACHE_PAGES) this.cache.delete(this.cache.keys().next().value!);
        }
        return { index: page * SOUND_PAGE_SIZE + at, total: result.total };
      }
      page = Math.floor((low + high) / 2);
    }
    return null;
  }

  /** Rows first to last (or the list's end) from cached pages, or null if any are missing. Lets
      a Shift-press select a range before a drag can start. */
  rowsAtHand(id: string, query: string, types: number, first: number, last: number): SoundRow[] | null {
    const total = this.total(id, query, types);
    if (total === undefined) return null;
    const end = Math.min(last, total - 1);
    const known: SoundRow[] = [];
    for (let index = first; index <= end; index++) {
      const row = this.row(id, query, index, types);
      if (!row) return null;
      known.push(row);
    }
    return known.length === end - first + 1 ? known : null;
  }

  /** Rows first to last (or the list's end) for range selections and Select All.

      Uses cached pages when they cover the range. Otherwise it fetches SOUND_RANGE_LIMIT rows at
      a time while more(rowsSoFar) returns true. The results aren't cached: there can be many, and caching
      them would evict the pages the list shows. */
  async rowsFrom(id: string, query: string, types: number, first: number, last: number,
    more?: (rows: readonly SoundRow[]) => boolean): Promise<SoundRow[]> {
    const known = this.rowsAtHand(id, query, types, first, last);
    if (known) return known;
    const rows: SoundRow[] = [];
    for (let offset = first; offset <= last;) {
      const limit = Math.min(SOUND_RANGE_LIMIT, last - offset + 1);
      const page = await this.fetchPage(id, offset, limit, query, types);
      if (!page) break;
      rows.push(...page.rows);
      offset += page.rows.length;
      if (page.rows.length < limit || offset >= page.total || (more && !more(rows))) break;
    }
    return rows;
  }

  retain(ids: readonly string[]) {
    this.live = new Set(ids);
    for (const [key, entry] of this.cache) if (!this.live.has(entry.id)) { this.cache.delete(key); this.stale.delete(key); }
    for (const id of this.views.keys()) if (!this.live.has(id)) this.views.delete(id);
    for (const id of this.revisions.keys()) if (!this.live.has(id)) this.revisions.delete(id);
    for (const id of this.summaries.keys()) if (!this.live.has(id)) this.summaries.delete(id);
    if (this.demand && !this.live.has(this.demand.id)) this.demand = null;
  }

  watch(demand: Demand): () => void {
    this.demand = demand;
    // Protect the visible pages from prefetch eviction.
    for (const page of demand.pages) {
      const key = this.key(demand.id, demand.query, page, demand.types);
      const existing = this.cache.get(key);
      if (existing) { this.cache.delete(key); this.cache.set(key, existing); }
    }
    void this.pump();
    return () => { if (this.demand === demand) this.demand = null; };
  }

  private async pump() {
    if (this.running) return;
    this.running = true;
    try {
      while (this.demand) {
        const demand = this.demand;
        const index = demand.pages.find(page => {
          const key = this.key(demand.id, demand.query, page, demand.types);
          return !this.cache.has(key) || this.stale.has(key);
        });
        if (index === undefined) break;
        this.fetching = this.key(demand.id, demand.query, index, demand.types);
        this.stale.delete(this.fetching);
        let page: SoundPage | null;
        try { page = await this.fetchPage(demand.id, index * SOUND_PAGE_SIZE, SOUND_PAGE_SIZE, demand.query, demand.types ?? 7); }
        catch (error) {
          this.fetching = null;
          const current = this.demand;
          if (current?.id === demand.id && current.query === demand.query && (current.types ?? 7) === (demand.types ?? 7)) {
            this.demand = null;
            current.onError(error instanceof Error ? error : new Error(String(error)));
          }
          continue;
        }
        this.fetching = null;
        if (!page) { if (this.demand === demand) this.demand = null; continue; }
        this.took(demand.id, page);
        if (this.live.has(demand.id)) {
          this.cache.set(this.key(demand.id, demand.query, index, demand.types), { id: demand.id, query: demand.query, types: demand.types ?? 7, page });
          while (this.cache.size > SOUND_CACHE_PAGES) this.cache.delete(this.cache.keys().next().value!);
        }
        const current = this.demand;
        if (current?.id === demand.id && current.query === demand.query && (current.types ?? 7) === (demand.types ?? 7)) current.onPage(page);
      }
    } finally { this.running = false; }
  }
}
