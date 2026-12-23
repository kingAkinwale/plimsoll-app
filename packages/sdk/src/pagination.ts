import type { IndexerReporterReport, ReporterReportsPage } from "./indexer";

/** Default upper bound on pages fetched by {@link collectPages}. */
export const DEFAULT_MAX_PAGES = 100;

export interface CollectPagesOptions {
  /** Most pages to fetch before stopping with `complete: false`. Default: 100. */
  maxPages?: number;
}

/** One cursor-based page returned by a fetcher to {@link collectPages}. */
export interface CursorPage<T> {
  items: readonly T[];
  /** Cursor for the next older page, or null when this is the last page. */
  nextCursor: number | null;
}

export interface CollectedPage<T> {
  items: T[];
  /** True when the walk reached the last page; false at a cap or bad cursor. */
  complete: boolean;
  /** Number of pages actually fetched. */
  pages: number;
}

/**
 * Walk a cursor-paginated query until it ends, reaches `maxPages`, or the
 * cursor fails to move to an older value. A fetcher that returns an empty
 * page ends the walk; a cursor that does not decrease stops the walk as
 * incomplete so a misbehaving server cannot loop forever.
 *
 * @example
 * ```ts
 * const { items } = await collectPages((before) =>
 *   client.reporterReports(address, { before }).then((p) => ({
 *     items: p.reports,
 *     nextCursor: p.nextBefore,
 *   })),
 * );
 * ```
 */
export async function collectPages<T>(
  fetchPage: (cursor: number | undefined) => Promise<CursorPage<T>>,
  options: CollectPagesOptions = {},
): Promise<CollectedPage<T>> {
  const maxPages = options.maxPages ?? DEFAULT_MAX_PAGES;
  if (!Number.isInteger(maxPages) || maxPages < 1) {
    throw new RangeError("maxPages must be a positive integer");
  }

  const items: T[] = [];
  let cursor: number | undefined;
  for (let pages = 1; pages <= maxPages; pages++) {
    const page = await fetchPage(cursor);
    items.push(...page.items);
    if (page.nextCursor === null || page.items.length === 0) {
      return { items, complete: true, pages };
    }
    if (cursor !== undefined && page.nextCursor >= cursor) {
      return { items, complete: false, pages };
    }
    cursor = page.nextCursor;
  }
  return { items, complete: false, pages: maxPages };
}

/** Result of walking a reporter's full report history. */
export interface CollectedReporterReports {
  reports: IndexerReporterReport[];
  /** False when the walk stopped before the oldest report. */
  complete: boolean;
}

/**
 * Walk every page of a reporter's report history. Stops at the last page, at
 * `maxPages`, or when the cursor fails to move older, so a misbehaving
 * indexer cannot hold the call in a loop.
 */
export async function collectReporterReports(
  fetchPage: (before: number | undefined) => Promise<ReporterReportsPage>,
  options: CollectPagesOptions = {},
): Promise<CollectedReporterReports> {
  const result = await collectPages<IndexerReporterReport>(async (before) => {
    const page = await fetchPage(before);
    return { items: page.reports, nextCursor: page.nextBefore };
  }, options);
  return { reports: result.items, complete: result.complete };
}
