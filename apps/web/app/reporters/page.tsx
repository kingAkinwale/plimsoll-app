"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { ago, shortAddress, type IndexerReporter } from "@plimsoll/sdk";
import { Breadcrumb } from "@/components/Breadcrumb";
import { CsvExportButton } from "@/components/CsvExportButton";
import { CopyButton, Skeleton, nowSecs } from "@/components/ui";
import { EXTERNAL_REL, config, explorer } from "@/lib/config";
import { indexer, loadReporters } from "@/lib/data";
import { reporterHref } from "@/lib/reporter-profile";
import {
  DEFAULT_REPORTER_FILTER,
  REPORTER_SORTS,
  SORT_LABELS,
  REPUTATION_TOOLTIP,
  activeFilterCount,
  filterReporters,
  groupReporters,
  parseReporterSort,
  readFilterPanelOpen,
  reputationOf,
  reputationText,
  updatedAt,
  writeFilterPanelOpen,
  defaultFilterPanelOpen,
  type ReporterFilter,
  type ReporterGroup,
  type SortDirection,
} from "@/lib/reporters";
import { useAutoRefresh, useRefreshIntervalSetting } from "@/lib/refresh-interval";
import { RefreshControls } from "@/components/RefreshControls";
import { useVirtualWindow } from "@/components/virtualization";

type InTableSort = "name" | "stake" | "reports" | "disputes" | "reputation" | "updated";

function formatStake(stroops: string | undefined): string {
  if (stroops === undefined) return "—";
  const n = Number(BigInt(stroops)) / 1e7;
  return `${n.toLocaleString(undefined, { maximumFractionDigits: 2 })} XLM`;
}

function reporterName(r: IndexerReporter): string {
  return r.name || shortAddress(r.address, 6);
}

function SortTh({
  col,
  label,
  current,
  dir,
  tooltip,
  onSort,
}: {
  col: InTableSort;
  label: string;
  current: InTableSort;
  dir: SortDirection;
  tooltip?: string;
  onSort: (k: InTableSort) => void;
}) {
  const active = col === current;
  const arrow = active ? (dir === "asc" ? " ↑" : " ↓") : "";
  return (
    <th
      scope="col"
      title={tooltip}
      aria-sort={active ? (dir === "asc" ? "ascending" : "descending") : "none"}
    >
      <button type="button" className="sort-btn" onClick={() => onSort(col)}>
        {label}
        {arrow}
      </button>
    </th>
  );
}

function ReporterTable({ group, now }: { group: ReporterGroup; now: number }) {
  const [sortKey, setSortKey] = useState<InTableSort>("name");
  const [sortDir, setSortDir] = useState<SortDirection>("asc");

  const hasExtended = group.reporters.some(
    (r) =>
      r.stake !== undefined ||
      r.reports !== undefined ||
      r.disputes !== undefined ||
      r.reputation !== undefined,
  );

  const handleSort = (key: InTableSort) => {
    if (key === sortKey) {
      setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setSortKey(key);
      setSortDir(key === "updated" ? "desc" : "asc");
    }
  };

  const rows = [...group.reporters].sort((a, b) => {
    const sign = sortDir === "asc" ? 1 : -1;
    if (sortKey === "stake") {
      return Number(BigInt(a.stake ?? "0") - BigInt(b.stake ?? "0")) * sign;
    }
    if (sortKey === "reports") return ((a.reports ?? 0) - (b.reports ?? 0)) * sign;
    if (sortKey === "disputes") return ((a.disputes ?? 0) - (b.disputes ?? 0)) * sign;
    if (sortKey === "reputation") {
      const ra = reputationOf(a);
      const rb = reputationOf(b);
      if (ra !== rb) {
        if (ra === null) return 1;
        if (rb === null) return -1;
        return (ra - rb) * sign;
      }
    }
    if (sortKey === "updated") {
      const at = (r: IndexerReporter) => updatedAt(r.updated_at)?.epoch ?? 0;
      return (at(a) - at(b)) * sign;
    }
    return (
      a.name.toLowerCase().localeCompare(b.name.toLowerCase()) * sign ||
      a.address.localeCompare(b.address) * sign
    );
  });
  const {
    ref: virtualRef,
    range: virtualRange,
    onScroll: virtualOnScroll,
    onFocusCapture: virtualOnFocusCapture,
    onBlurCapture: virtualOnBlurCapture,
  } = useVirtualWindow(rows.length, 56);
  const windowed = rows.length > 80;
  const first = windowed ? virtualRange.start : 0;
  const last = windowed ? virtualRange.end : rows.length;
  const visibleRows = rows.slice(first, last);
  const columns = hasExtended ? 7 : 3;

  return (
    <div
      ref={virtualRef}
      className={`table-wrap${windowed ? " virtualized-scroll virtualized-table" : ""}`}
      onScroll={windowed ? virtualOnScroll : undefined}
      onFocusCapture={
        windowed
          ? (event) => {
              if (event.target instanceof Element && event.target.closest("tbody")) {
                virtualOnFocusCapture();
              }
            }
          : undefined
      }
      onBlurCapture={windowed ? virtualOnBlurCapture : undefined}
    >
      <table aria-rowcount={windowed ? rows.length + 1 : undefined}>
        <caption className="sr-only">
          Registered {group.heading.toLowerCase()}, with their Stellar account and the last update
          to their entry
          {windowed
            ? `. Showing rows ${first + 1}–${last} of ${rows.length}; keyboard focus exposes all rows.`
            : "."}
        </caption>
        <thead>
          <tr>
            <SortTh col="name" label="Name" current={sortKey} dir={sortDir} onSort={handleSort} />
            <th scope="col">Address</th>
            {hasExtended ? (
              <>
                <SortTh
                  col="stake"
                  label="Stake"
                  current={sortKey}
                  dir={sortDir}
                  onSort={handleSort}
                />
                <SortTh
                  col="reports"
                  label="Reports"
                  current={sortKey}
                  dir={sortDir}
                  onSort={handleSort}
                />
                <SortTh
                  col="disputes"
                  label="Disputes"
                  current={sortKey}
                  dir={sortDir}
                  onSort={handleSort}
                />
                <SortTh
                  col="reputation"
                  label="Reputation"
                  tooltip={REPUTATION_TOOLTIP}
                  current={sortKey}
                  dir={sortDir}
                  onSort={handleSort}
                />
              </>
            ) : null}
            <SortTh
              col="updated"
              label="Last update"
              current={sortKey}
              dir={sortDir}
              onSort={handleSort}
            />
          </tr>
        </thead>
        <tbody>
          {windowed && virtualRange.top > 0 ? (
            <tr aria-hidden="true">
              <td colSpan={columns} style={{ height: virtualRange.top, padding: 0, border: 0 }} />
            </tr>
          ) : null}
          {visibleRows.map((reporter, index) => {
            const at = updatedAt(reporter.updated_at);
            return (
              <tr
                key={reporter.address}
                aria-rowindex={windowed ? first + index + 2 : undefined}
                className={windowed ? "virtualized-reporter-row" : undefined}
              >
                <td>
                  <Link href={reporterHref(reporter.address)}>
                    {reporter.name || shortAddress(reporter.address, 6)}
                  </Link>
                </td>
                <td>
                  <a
                    className="mono"
                    href={explorer.account(reporter.address)}
                    target="_blank"
                    rel={EXTERNAL_REL}
                    title={reporter.address}
                  >
                    {shortAddress(reporter.address, 8)}
                  </a>{" "}
                  <CopyButton value={reporter.address} label="reporter address" variant="icon" />
                </td>
                {hasExtended ? (
                  <>
                    <td className="num">{formatStake(reporter.stake)}</td>
                    <td className="num">
                      {reporter.reports !== undefined ? reporter.reports.toLocaleString() : "—"}
                    </td>
                    <td className="num">
                      {reporter.disputes !== undefined ? reporter.disputes.toLocaleString() : "—"}
                    </td>
                    <td className="num" title={REPUTATION_TOOLTIP}>
                      {reputationText(reporter)}
                    </td>
                  </>
                ) : null}
                <td className="num">
                  {at ? (
                    <time dateTime={at.iso} title={new Date(at.epoch * 1000).toUTCString()}>
                      {ago(now - at.epoch)}
                    </time>
                  ) : (
                    "—"
                  )}
                </td>
              </tr>
            );
          })}
          {windowed && virtualRange.bottom > 0 ? (
            <tr aria-hidden="true">
              <td
                colSpan={columns}
                style={{ height: virtualRange.bottom, padding: 0, border: 0 }}
              />
            </tr>
          ) : null}
        </tbody>
      </table>
    </div>
  );
}

export default function ReportersPage() {
  const [reporters, setReporters] = useState<IndexerReporter[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(nowSecs());
  const [filter, setFilter] = useState<ReporterFilter>(DEFAULT_REPORTER_FILTER);
  const [panelOpen, setPanelOpen] = useState(false);
  const toggle = useRef<HTMLButtonElement>(null);
  const noIndexer = indexer === null;
  const [intervalValue, setIntervalValue] = useRefreshIntervalSetting();
  const cancelRef = useRef<(() => void) | null>(null);

  const fetch = useCallback(() => {
    if (cancelRef.current) cancelRef.current();
    let cancelled = false;
    cancelRef.current = () => {
      cancelled = true;
    };
    loadReporters()
      .then((list) => {
        if (cancelled) return;
        setReporters(list);
        setNow(nowSecs());
        setError(null);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err));
      });
  }, []);

  const { refresh } = useAutoRefresh(fetch, intervalValue);

  useEffect(() => {
    const stored = readFilterPanelOpen(typeof window === "undefined" ? null : window.localStorage);
    const desktop =
      typeof window !== "undefined" && window.matchMedia("(min-width: 720px)").matches;
    setPanelOpen(stored ?? defaultFilterPanelOpen(desktop));
  }, []);

  const setPanel = (open: boolean) => {
    setPanelOpen(open);
    writeFilterPanelOpen(typeof window === "undefined" ? null : window.localStorage, open);
  };

  const filtered = reporters ? filterReporters(reporters, filter) : [];
  const groups = groupReporters(filtered).filter((g) => g.reporters.length > 0);
  const filtersActive = activeFilterCount(filter);
  const clearFilters = () => setFilter(DEFAULT_REPORTER_FILTER);

  return (
    <>
      <Breadcrumb items={[{ label: "Reporters" }]} />
      <div className="spread">
        <div>
          <div className="eyebrow">Reporter registry</div>
          <h1 style={{ margin: 0 }}>Reporters</h1>
        </div>
        <RefreshControls interval={intervalValue} onChange={setIntervalValue} onRefresh={refresh} />
      </div>
      <p className="sub" style={{ maxWidth: 680 }}>
        Reserve figures carry the weight of whoever signed them. These are the auditors,
        transcribers and supply posters registered on {config.networkName}, their stake, report and
        dispute history, and when each was last updated.
      </p>

      {noIndexer ? (
        <div className="notice notice-info mt">
          <p>
            This list needs the Plimsoll indexer. The reporter registry is keyed by address, so the
            chain can confirm the role of an address you already know but cannot enumerate the
            addresses that have been registered.
          </p>
          <p>
            Set <code>NEXT_PUBLIC_INDEXER_URL</code> to an indexer&apos;s base URL and rebuild the
            site to show it here. <Link href="/about/">How reporters and tiers work</Link>.
          </p>
        </div>
      ) : null}

      {error ? (
        <p className="notice notice-bad mt" role="alert">
          Could not load the reporter registry: {error}
        </p>
      ) : null}

      {!noIndexer && !error && reporters === null ? (
        <div className="mt" role="status" aria-busy="true">
          <span className="sr-only">Loading reporters</span>
          {[0, 1].map((i) => (
            <div className="card" key={i} style={{ display: "grid", gap: 12, marginTop: 16 }}>
              <Skeleton height={24} width="30%" />
              <Skeleton height={14} />
              <Skeleton height={14} width="80%" />
              <Skeleton height={14} width="60%" />
            </div>
          ))}
        </div>
      ) : null}

      {reporters && reporters.length === 0 ? (
        <p className="notice notice-info mt">
          No reporters are registered yet. <Link href="/about/">See what each role means</Link>.
        </p>
      ) : null}

      {reporters && reporters.length > 0 ? (
        <section className="card mt" aria-labelledby="reporter-filters-heading">
          <div className="spread">
            <div className="row">
              <h2 id="reporter-filters-heading" style={{ margin: 0 }}>
                Filters
              </h2>
              {!panelOpen && filtersActive > 0 ? (
                <span className="pill pill-unknown">
                  {filtersActive} active filter{filtersActive === 1 ? "" : "s"}
                </span>
              ) : null}
            </div>
            <button
              ref={toggle}
              type="button"
              className="secondary"
              aria-expanded={panelOpen}
              aria-controls="reporter-filter-panel"
              onClick={() => setPanel(!panelOpen)}
            >
              {panelOpen ? "Hide filters" : "Show filters"}
            </button>
          </div>
          <div
            id="reporter-filter-panel"
            className="filter-panel"
            hidden={!panelOpen}
            onKeyDown={(e) => {
              if (e.key !== "Escape") return;
              e.preventDefault();
              setPanel(false);
              toggle.current?.focus();
            }}
          >
            <label>
              Search reporters
              <input
                type="search"
                value={filter.query}
                onChange={(e) => setFilter((f) => ({ ...f, query: e.target.value }))}
                placeholder="Name, address or role"
              />
            </label>
            <label>
              Sort by
              <select
                value={filter.sort}
                onChange={(e) =>
                  setFilter((f) => ({ ...f, sort: parseReporterSort(e.target.value) }))
                }
              >
                {REPORTER_SORTS.map((sort) => (
                  <option key={sort} value={sort}>
                    {SORT_LABELS[sort]}
                  </option>
                ))}
              </select>
            </label>
            {filtersActive > 0 ? (
              <div style={{ alignSelf: "end" }}>
                <button type="button" className="secondary" onClick={clearFilters}>
                  Clear filters
                </button>
              </div>
            ) : null}
          </div>
          <p className="sub" style={{ margin: "12px 0 0" }}>
            Showing {filtered.length} of {reporters.length} reporters.
          </p>
        </section>
      ) : null}

      {reporters && reporters.length > 0 && filtered.length === 0 ? (
        <div className="notice notice-info mt">
          <p>No reporters match this search.</p>
          <button type="button" className="secondary" onClick={clearFilters}>
            Clear filters
          </button>
        </div>
      ) : null}

      {groups.map((group) => {
        const rows = group.reporters.map((r) => {
          const at = updatedAt(r.updated_at);
          return {
            role: group.heading,
            name: reporterName(r),
            address: r.address,
            stake: formatStake(r.stake),
            reports: r.reports !== undefined ? r.reports.toLocaleString() : "—",
            disputes: r.disputes !== undefined ? r.disputes.toLocaleString() : "—",
            reputation: reputationText(r),
            lastUpdate: at ? new Date(at.epoch * 1000).toISOString().slice(0, 10) : "—",
          };
        });
        return (
          <section key={group.role} className="mt" aria-labelledby={`role-${group.role}`}>
            <div className="spread">
              <div>
                <h2 id={`role-${group.role}`} style={{ margin: 0 }}>
                  {group.heading}
                </h2>
              </div>
              <div className="row" style={{ gap: 8 }}>
                <CsvExportButton
                  rows={rows}
                  filename={`plimsoll-reporters-${group.role}`}
                  label="Export CSV"
                />
              </div>
              <span className="sub">{group.reporters.length} registered</span>
            </div>
            <p className="sub">{group.description}</p>
            <ReporterTable group={group} now={now} />
          </section>
        );
      })}
    </>
  );
}
