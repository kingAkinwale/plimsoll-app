"use client";

import { safeHref } from "@/lib/safe-href";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import {
  Tier,
  ago,
  checkStellarToml,
  fetchHomeDomain,
  bpsToPercent,
  formatUnits,
  matchesHash,
  parseBreakdown,
  sha256Hex,
  shortAddress,
  subscribeCoverageEvents,
  tierLabel,
  type IndexerReconcileStatus,
  type SupplyBreakdown,
  type TomlCheck,
} from "@plimsoll/sdk";
import { Breadcrumb } from "@/components/Breadcrumb";
import {
  CopyButton,
  DisputeConfirmModal,
  Gauge,
  HashVerificationStatus,
  Skeleton,
  Stat,
  StatusDot,
  StatusPill,
  TierLegend,
  TierPill,
  copyToClipboard,
  nowSecs,
  ratioText,
  statusOf,
  type DisputedReportDetails,
  type HashVerificationState,
} from "@/components/ui";
import { LiveUpdates } from "@/components/LiveUpdates";
import { CsvExportButton } from "@/components/CsvExportButton";
import { assetFromSearch } from "@/lib/asset-query";
import { AssetTitleManager, formatAssetTitle } from "@/lib/asset-title";
import { EXTERNAL_REL, config, explorer } from "@/lib/config";
import { connectWallet, signXdr } from "@/lib/wallet";
import { logger } from "@/lib/logger";
import { reporterHref } from "@/lib/reporter-profile";
import { embedCode } from "@/lib/badge";
import { RECONCILE_DOCS, reconcileSummary, reconcileTime } from "@/lib/reconcile";
import { setLastAsset } from "@/lib/session";
import {
  contracts,
  indexer,
  loadAsset,
  loadReporterNames,
  type AssetView,
  type Origin,
  type ReportView,
} from "@/lib/data";
import { useRefreshIntervalSetting } from "@/lib/refresh-interval";
import { RefreshControls } from "@/components/RefreshControls";
import { HistoryChart, type HistoryPoint } from "@/components/HistoryChart";
import {
  addWatch,
  coverageDroppedBelow,
  isWatching,
  notifyIfUnder,
  removeWatch,
  requestNotificationPermission,
} from "@/lib/watchlist";
import { useAutoRefresh } from "@/lib/refresh";
import {
  confirmedIn,
  loadPending,
  onPendingChange,
  pendingFor,
  removePending,
  reportFromEvent,
  toView,
  withReport,
  type PendingReport,
} from "@/lib/pending-reports";

/** How often to re-read the asset while a report is pending, in case an SSE event was missed. */
const PENDING_POLL_MS = 15_000;

export default function AssetPage() {
  return (
    <Suspense fallback={<Skeleton height={40} width="40%" />}>
      <AssetDetail />
    </Suspense>
  );
}

function AssetDetail() {
  const search = useSearchParams();
  const tab = search.get("tab") ?? "reports";
  const query = assetFromSearch(search.toString(), config.network.networkPassphrase);
  return <AssetContent key={query.ok ? query.sac : ""} query={query} tab={tab} />;
}

function TabNav({
  tabs,
  active,
  onTabChange,
}: {
  tabs: Record<string, string>;
  active: string;
  onTabChange: (tab: string) => void;
}) {
  return (
    <div className="tab-nav" style={{ display: "flex", gap: 8, marginBottom: 24 }}>
      {Object.entries(tabs).map(([key, label]) => (
        <button
          key={key}
          type="button"
          className={`tab-btn ${active === label ? "active" : ""}`}
          onClick={() => onTabChange(key)}
          style={{ padding: "6px 12px", fontSize: "0.85rem", borderRadius: "4px" }}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

function AssetContent({ query, tab }: { query: ReturnType<typeof assetFromSearch>; tab?: string }) {
  const sac = query.ok ? query.sac : "";
  const [assetState, setAsset] = useState<AssetView | null | undefined>(undefined);
  const [names, setNames] = useState<ReadonlyMap<string, string>>(new Map());
  const [intervalValue, setIntervalValue] = useRefreshIntervalSetting();
  const [history, setHistory] = useState<HistoryPoint[] | null>(null);
  const [disputeReport, setDisputeReport] = useState<DisputedReportDetails | null>(null);
  const [disputeSubmitting, setDisputeSubmitting] = useState(false);
  const [disputeError, setDisputeError] = useState<string | null>(null);
  const [disputeNotice, setDisputeNotice] = useState<string | null>(null);
  const tabNames = {
    reports: "Reports",
    details: "Details",
    supply: "Supply",
  };
  const tabKey = typeof tab !== "undefined" ? tab : "reports";
  const [activeTab, setActiveTab] = useState(
    tabNames[tabKey as keyof typeof tabNames] || tabNames.reports,
  );

  const handleConfirmDispute = async () => {
    if (!disputeReport) return;
    setDisputeSubmitting(true);
    setDisputeError(null);
    try {
      const source = await connectWallet();
      const xdr = await contracts.prepareDisputeReport(
        source,
        disputeReport.sac ?? assetState?.sac ?? sac,
        disputeReport.asOf,
      );
      const signed = await signXdr(xdr, source);
      await contracts.submit(signed);
      setDisputeNotice("Dispute submitted successfully.");
      setDisputeReport(null);
    } catch (err) {
      setDisputeError(err instanceof Error ? err.message : String(err));
    } finally {
      setDisputeSubmitting(false);
    }
  };
  const [pending, setPending] = useState<PendingReport[]>([]);

  useEffect(() => {
    if (!sac || !indexer) return;
    Promise.all([indexer.reportHistory(sac, 60), indexer.supplyHistory(sac, 1)])
      .then(([reports, supplies]) => {
        const latestSupply = BigInt(supplies[0]?.amount ?? "0");
        if (latestSupply === 0n || reports.length === 0) return;
        const pts: HistoryPoint[] = reports
          .map((r) => {
            const t = Math.floor(new Date(r.posted_at).getTime() / 1000);
            const reserves = BigInt(r.amount);
            const bps =
              latestSupply > 0n ? Math.min(Number((reserves * 10_000n) / latestSupply), 65535) : 0;
            return { t, bps };
          })
          .sort((a, b) => a.t - b.t);
        setHistory(pts);
      })
      .catch(() => {
        /* indexer unavailable; leave history null */
      });
  }, [sac]);

  const [loadedAsset, setLoadedAsset] = useState<{
    sac: string;
    asset: AssetView | null;
  } | null>(null);
  const titleManager = useRef<AssetTitleManager | null>(null);
  const currentAsset = loadedAsset?.sac === sac ? loadedAsset.asset : undefined;
  const currentCoverage = currentAsset?.coverage;

  const load = useCallback(async () => {
    if (!sac) return;
    const a = await loadAsset(sac);
    setLoadedAsset({ sac, asset: a });
    setAsset(a);
    if (!a) return;
    const addresses = Object.values(a.reports)
      .filter((r): r is ReportView => r !== undefined)
      .map((r) => r.reporter);
    if (a.supply) addresses.push(a.supply.poster);
    try {
      setNames(await loadReporterNames(addresses));
    } catch (e: unknown) {
      logger.warn("Could not load reporter names", e);
    }
  }, [sac]);
  const { now, refreshing, error, refresh } = useAutoRefresh(load);

  const currentError = error;
  const title =
    query.ok && !currentError && currentAsset && currentCoverage
      ? formatAssetTitle(
          currentAsset.code,
          currentCoverage.bps,
          statusOf(
            currentCoverage.bps,
            currentCoverage.reportAsOf,
            currentCoverage.supplyPostedAt,
            now,
          ),
        )
      : null;

  // Watcher wallet stub (feature incomplete in this branch).
  const watcher: string | null = null;
  const connectWatcher = () => {};
  const connecting = false;
  const walletStatus: string | null = null;

  // Reports this browser has signed for the asset but not yet seen confirmed.
  useEffect(() => {
    if (!sac) return;
    const sync = () => setPending(pendingFor(loadPending(), sac));
    sync();
    return onPendingChange(sync);
  }, [sac]);

  // A pending report that the loaded data already contains is confirmed.
  useEffect(() => {
    if (!assetState || pending.length === 0) return;
    removePending(confirmedIn(pending, assetState));
  }, [assetState, pending]);

  // While something is pending, listen for the indexer's event and swap the
  // confirmed report in as soon as it arrives. A poll backs the stream up, in
  // case the event landed before the stream opened, or there is no indexer.
  const waiting = pending.length > 0;
  useEffect(() => {
    if (!sac || !waiting) return;
    const sub = config.indexerUrl
      ? subscribeCoverageEvents(config.indexerUrl.replace(/\/+$/, ""), sac, (ev) => {
          if (ev.kind !== "report_posted") return;
          const report = reportFromEvent(ev);
          if (report) setAsset((prev) => (prev ? withReport(prev, report) : prev));
          // Coverage and supply figures move with the report: read them again.
          refresh();
        })
      : null;
    const poll = window.setInterval(refresh, PENDING_POLL_MS);
    return () => {
      sub?.unsubscribe();
      window.clearInterval(poll);
    };
  }, [sac, waiting, refresh]);

  useEffect(() => {
    titleManager.current ??= new AssetTitleManager(document);
    titleManager.current.update(title);
  }, [title]);

  useEffect(() => () => titleManager.current?.restore(), []);

  // Remember the last asset opened so the homepage can restore it after a
  // reload. Every navigation path that opens an asset passes through this
  // page, so storing here keeps the value consistent.
  useEffect(() => {
    if (sac) setLastAsset(sac);
  }, [sac]);

  if (!query.ok) {
    return (
      <section className="card mt" aria-labelledby="asset-query-heading">
        <div className="eyebrow">Asset link</div>
        <h1 id="asset-query-heading">
          {query.missing ? "No asset selected" : "That asset link is not valid"}
        </h1>
        <p className={`notice ${query.missing ? "notice-info" : "notice-bad"}`} role="alert">
          {query.error}
        </p>
        <p className="sub">
          Open an asset with <code>?asset=CODE:ISSUER</code> or <code>?sac=C...</code>.
        </p>
        <p>
          <Link href="/">Back to all assets</Link>
        </p>
      </section>
    );
  }
  if (currentError)
    return (
      <p className="notice notice-bad" role="alert">
        Could not load this asset: {currentError}
      </p>
    );
  if (currentAsset === undefined) {
    return (
      <div style={{ display: "grid", gap: 14 }}>
        <Skeleton height={40} width="30%" />
        <Skeleton height={60} width="45%" />
        <Skeleton height={14} />
      </div>
    );
  }
  if (currentAsset === null) {
    return (
      <p className="notice notice-info">
        This asset is not listed on the coverage ledger. <Link href="/list/">List it</Link>.
      </p>
    );
  }

  const asset = currentAsset;
  const c = asset.coverage;
  const status = statusOf(c?.bps, c?.reportAsOf, c?.supplyPostedAt, now);
  const tiers = [Tier.AuditorSigned, Tier.IssuerSigned, Tier.Transcribed];

  const setTab = (tabKey: string) => {
    const url = new URL(window.location.href);
    url.searchParams.set("tab", tabKey);
    window.history.pushState({}, "", url.pathname + url.search);
    setActiveTab(tabNames[tabKey as keyof typeof tabNames] || tabNames.reports);
  };

  return (
    <>
      <Breadcrumb
        items={[
          { label: "Home", href: "/" },
          { label: "Assets", href: "/" },
          { label: asset.code },
        ]}
      />
      {error ? (
        <p className="notice notice-bad mt" role="status">
          Could not refresh this asset: {error}
        </p>
      ) : null}
      <p className="sub">
        <Link href={`/asset/history/?sac=${asset.sac}`}>History</Link>
      </p>
      <LiveUpdates sac={asset.sac} onRefresh={refresh} />
      <WatchButton sac={asset.sac} code={asset.code} bps={c?.bps} status={status} />
      <div className="spread">
        <div>
          <h1 style={{ marginBottom: 4 }}>{asset.code}</h1>
          <div className="sub">
            Issuer{" "}
            <a
              className="mono"
              href={explorer.account(asset.issuer)}
              target="_blank"
              rel="noreferrer"
            >
              {shortAddress(asset.issuer, 6)}
            </a>
            <CopyButton value={asset.issuer} label="issuer address" />
            {asset.toml?.home_domain ? <> · {asset.toml.home_domain}</> : null}
            {asset.toml?.org_name ? <> · {asset.toml.org_name}</> : null}
          </div>
        </div>
        <div className="row" style={{ gap: 12, alignItems: "flex-start", flexWrap: "wrap" }}>
          <RefreshControls
            interval={intervalValue}
            onChange={setIntervalValue}
            onRefresh={refresh}
          />
          <div className="row">
            <StatusDot status={status} />
            <StatusPill status={status} />
            {c ? <TierPill tier={c.tier} /> : null}
            <Link
              href={`/share/?sac=${encodeURIComponent(asset.sac)}&tab=${encodeURIComponent(tabKey)}`}
              className="button secondary"
              style={{ padding: "6px 12px", fontSize: "0.85rem" }}
            >
              Share ↗
            </Link>
            <button
              type="button"
              className="secondary"
              onClick={refresh}
              disabled={refreshing}
              aria-label={`Refresh ${asset.code}`}
              style={{ padding: "3px 10px", fontSize: "0.82rem" }}
            >
              {refreshing ? "Refreshing…" : "Refresh"}
            </button>
          </div>
        </div>
      </div>

      <TabNav tabs={tabNames} active={activeTab} onTabChange={setTab} />

      <section className="card mt" aria-labelledby="coverage-h">
        <h2 id="coverage-h" className="sr-only">
          Coverage
        </h2>
        <div className="spread">
          <div>
            <div className="ratio" style={{ fontSize: "2.6rem" }}>
              {ratioText(c?.bps)}
            </div>
            <div className="sub">
              {c
                ? `${formatUnits(c.reserves)} in reserves against ${formatUnits(c.supply)} circulating`
                : "Needs both a supply snapshot and a reserve report."}
            </div>
          </div>
          <div className="asset-print-hide">
            <LiveCheck sac={asset.sac} />
          </div>
        </div>
        <div className="mt">
          <Gauge bps={c?.bps} status={status} />
          {c ? (
            <div className="gauge-print asset-print-only" aria-hidden="true">
              <div
                className={`gauge-print-fill ${status}`}
                style={{ width: `${Math.min((c.bps / 12500) * 100, 100)}%` }}
              />
            </div>
          ) : null}
        </div>
      </section>

      <div className="stats mt">
        <Stat
          label="Circulating supply"
          value={asset.supply ? formatUnits(asset.supply.amount) : "—"}
          sub={
            asset.supply ? `at ledger ${asset.supply.ledger.toLocaleString()}` : "not posted yet"
          }
        />
        <Stat
          label="Supply posted"
          value={asset.supply ? ago(now - asset.supply.postedAt) : "—"}
          sub={asset.supply ? <Provenance view={asset.supply} /> : undefined}
        />
        <Stat
          label="Report as of"
          value={c ? new Date(c.reportAsOf * 1000).toISOString().slice(0, 10) : "—"}
          sub={c ? ago(now - c.reportAsOf) : undefined}
        />
        <Stat
          label="Asset contract"
          value={
            <>
              <span className="mono">{shortAddress(asset.sac, 6)}</span>{" "}
              <CopyButton value={asset.sac} label="asset contract id" />
            </>
          }
          sub={
            <a href={explorer.contract(asset.sac)} target="_blank" rel={EXTERNAL_REL}>
              View on Stellar Expert
            </a>
          }
        />
      </div>

      <div className="spread">
        <div>
          <h2>Reserve reports</h2>
        </div>
        <div className="row" style={{ gap: 8 }}>
          <CsvExportButton
            rows={reportCsvRows(asset, pending, names)}
            filename="plimsoll-reserve-reports"
            label="Export CSV"
          />
          {!watcher && Object.values(asset.reports).some(Boolean) ? (
            <button
              type="button"
              className="secondary"
              onClick={connectWatcher}
              disabled={connecting}
            >
              {connecting ? "Checking wallet…" : "Connect watcher wallet"}
            </button>
          ) : null}
        </div>
      </div>
      {walletStatus ? (
        <p className="sub" role="status">
          {walletStatus}
        </p>
      ) : null}
      <p className="sub">
        Latest report per signer tier. Coverage uses the freshest one. Each report carries the
        SHA-256 of its source document, so you can check the file has not changed.
      </p>
      <p className="sub" aria-live="polite">
        {pending.length > 0
          ? `${pending.length === 1 ? "1 report you posted is" : `${pending.length} reports you posted are`} waiting for confirmation.`
          : null}
      </p>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Tier</th>
              <th>Reserves</th>
              <th>Covers</th>
              <th>As of</th>
              <th>Signed by</th>
              <th>Document</th>
              <th>Action</th>
            </tr>
          </thead>
          <tbody>
            {tiers.flatMap((tier) => {
              const r = asset.reports[tier];
              // Newest pending report first, above the confirmed one it will replace.
              const rows = pendingFor(pending, asset.sac)
                .filter((p) => p.tier === tier)
                .reverse()
                .map((p) => (
                  <ReportRow
                    key={`pending-${p.txHash}`}
                    report={toView(p)}
                    pending
                    supply={asset.supply?.amount}
                    issuer={asset.issuer}
                    now={now}
                    name={names.get(p.reporter)}
                  />
                ));
              if (r) {
                rows.push(
                  <ReportRow
                    key={tier}
                    report={r}
                    supply={asset.supply?.amount}
                    issuer={asset.issuer}
                    now={now}
                    name={names.get(r.reporter)}
                    onDispute={(rep, bps) => {
                      setDisputeNotice(null);
                      setDisputeError(null);
                      setDisputeReport({
                        reporter: rep.reporter,
                        reporterName: names.get(rep.reporter),
                        asOf: rep.asOf,
                        bps,
                        tier: rep.tier,
                        amount: rep.amount,
                        sac: asset.sac,
                      });
                    }}
                  />,
                );
              } else if (rows.length === 0) {
                rows.push(
                  <tr key={tier}>
                    <td>{tierLabel(tier)}</td>
                    <td colSpan={5} className="sub">
                      No report at this tier.
                    </td>
                  </tr>,
                );
              }
              return rows;
            })}
          </tbody>
        </table>
      </div>

      <TierLegend />

      {disputeNotice ? (
        <p className="notice notice-ok mt" role="status">
          {disputeNotice}
        </p>
      ) : null}

      <DisputeConfirmModal
        isOpen={disputeReport !== null}
        report={disputeReport}
        onConfirm={handleConfirmDispute}
        onCancel={() => {
          if (!disputeSubmitting) {
            setDisputeReport(null);
            setDisputeError(null);
          }
        }}
        submitting={disputeSubmitting}
        error={disputeError}
      />

      {asset.supply ? (
        <SupplySection
          hash={asset.supply.breakdownHash}
          poster={asset.supply.poster}
          posterName={names.get(asset.supply.poster)}
        />
      ) : null}

      <ReconcileSection sac={asset.sac} />
      {history && history.length > 1 ? (
        <section className="mt" aria-labelledby="history-h">
          <h2 id="history-h">Coverage history</h2>
          <p className="sub">
            Reserve coverage ratio from the last {history.length} reports. Timestamps are UTC.
          </p>
          <HistoryChart points={history} />
        </section>
      ) : null}

      <h2>What the issuer publishes</h2>
      <IssuerToml asset={asset} />

      <div className="asset-print-hide">
        <EmbedBadge sac={asset.sac} />
      </div>
    </>
  );
}

/**
 * Says how a figure reached us. A figure observed in an event names the
 * transaction that produced it. One the indexer read back from contract state,
 * to fill a gap in event ingestion, has no transaction to name, and saying so
 * is better than leaving a blank where a link usually is.
 */
function Provenance({ view }: { view: { txHash?: string; origin: Origin } }) {
  if (view.txHash) {
    return (
      <>
        <a href={explorer.tx(view.txHash)} target="_blank" rel="noreferrer">
          transaction
        </a>{" "}
        <CopyButton value={view.txHash} label="transaction hash" variant="icon" />
      </>
    );
  }
  if (view.origin === "chain") return <>read from contract state, no transaction recorded</>;
  return null;
}

function ReportRow({
  report,
  supply,
  issuer,
  now,
  name,
  onDispute,
  pending = false,
}: {
  report: ReportView;
  supply: bigint | undefined;
  issuer: string;
  now: number;
  name?: string;
  onDispute?: (report: ReportView, bps: number) => void;
  /** Signed by this browser, not yet confirmed by the indexer. */
  pending?: boolean;
}) {
  const bps = supply && supply > 0n ? Number((report.amount * 10_000n) / supply) : 0;
  const covers = supply && supply > 0n ? bpsToPercent(bps) : "—";
  return (
    <tr className={pending ? "row-pending" : undefined}>
      <td>
        <TierPill tier={report.tier} />
        {pending ? (
          <div>
            <span className="pill pill-pending">Pending</span>
            <div className="sub">waiting for confirmation</div>
          </div>
        ) : null}
      </td>
      <td className="num">{formatUnits(report.amount)}</td>
      <td className="num">{covers}</td>
      <td className="num">
        {new Date(report.asOf * 1000).toISOString().slice(0, 10)}
        <div className="sub">{ago(now - report.asOf)}</div>
      </td>
      <td>
        {/* The registry name when there is one, with the address it belongs to
            underneath, so the claim stays checkable against the ledger. An
            issuer signs with its own account and is not a registered reporter,
            so it has no name here and keeps the note it always had. */}
        {name ? (
          <div>
            <Link href={reporterHref(report.reporter)}>{name}</Link>
          </div>
        ) : null}
        <a
          className={name ? "mono sub" : "mono"}
          href={explorer.account(report.reporter)}
          target="_blank"
          rel={EXTERNAL_REL}
        >
          {shortAddress(report.reporter)}
        </a>{" "}
        <CopyButton value={report.reporter} label="reporter address" />
        {report.reporter === issuer ? <div className="sub">issuer account</div> : null}
        <div className="sub">
          <Provenance view={report} />
        </div>
      </td>
      <td>
        {safeHref(report.docUri) ? (
          <>
            <a href={safeHref(report.docUri)} target="_blank" rel="noreferrer">
              Open
            </a>
            <div>
              Hash <span className="mono">{shortAddress(report.docHash, 8)}</span>{" "}
              <CopyButton value={report.docHash} label="document hash" variant="icon" />
            </div>
            <DocCheck uri={report.docUri} hash={report.docHash} />
          </>
        ) : (
          <>
            <span className="sub">
              <code>{report.docUri}</code>
            </span>
            {report.docHash ? (
              <div>
                Hash <span className="mono">{shortAddress(report.docHash, 8)}</span>{" "}
                <CopyButton value={report.docHash} label="document hash" variant="icon" />
              </div>
            ) : null}
            <div className="sub hash-check-row">
              <HashVerificationStatus state={{ kind: "pending" }} />
              <span>Not a web link, so it is shown as text and not checked here.</span>
            </div>
          </>
        )}
      </td>
      <td>
        <button
          type="button"
          className="secondary"
          style={{ padding: "2px 8px", fontSize: "0.8rem" }}
          onClick={() => onDispute?.(report, bps)}
          title="Dispute this reserve report"
        >
          Dispute
        </button>
      </td>
    </tr>
  );
}

function reportCsvRows(
  asset: AssetView,
  pending: PendingReport[],
  names: ReadonlyMap<string, string>,
) {
  const supply = asset.supply?.amount;
  const rows: Array<{
    tier: string;
    reserves: string;
    covers: string;
    asOf: string;
    signedBy: string;
    document: string;
    documentHash: string;
    status: string;
  }> = [];

  for (const tier of [Tier.AuditorSigned, Tier.IssuerSigned, Tier.Transcribed]) {
    const r = asset.reports[tier];
    if (r) rows.push(reportCsvRow(r, supply, names, "Confirmed"));
  }
  for (const p of pendingFor(pending, asset.sac)) {
    rows.push(reportCsvRow(toView(p), supply, names, "Pending"));
  }
  return rows;
}

function reportCsvRow(
  report: ReportView,
  supply: bigint | undefined,
  names: ReadonlyMap<string, string>,
  status: string,
) {
  const bps = supply && supply > 0n ? Number((report.amount * 10_000n) / supply) : 0;
  return {
    tier: tierLabel(report.tier),
    reserves: formatUnits(report.amount),
    covers: bpsToPercent(bps) ?? "—",
    asOf: new Date(report.asOf * 1000).toISOString().slice(0, 10),
    signedBy: names.get(report.reporter) ?? shortAddress(report.reporter),
    document: report.docUri,
    documentHash: shortAddress(report.docHash, 8),
    status,
  };
}

type CheckState =
  | { kind: "idle" }
  | { kind: "busy" }
  | { kind: "ok" }
  | { kind: "bad"; reason: "mismatch" | "fetch"; msg: string };

function DocCheck({ uri, hash }: { uri: string; hash: string }) {
  const [state, setState] = useState<CheckState>({ kind: "idle" });
  const run = useCallback(async () => {
    setState({ kind: "busy" });
    try {
      const res = await fetch(uri);
      if (!res.ok) throw new Error(`download failed (${res.status})`);
      const ok = await matchesHash(new Uint8Array(await res.arrayBuffer()), hash);
      setState(
        ok ? { kind: "ok" } : { kind: "bad", reason: "mismatch", msg: "hash does not match" },
      );
    } catch (e) {
      setState({
        kind: "bad",
        reason: "fetch",
        msg: e instanceof Error ? e.message : "could not fetch (CORS?)",
      });
    }
  }, [uri, hash]);

  const verificationState: HashVerificationState =
    state.kind === "ok"
      ? { kind: "verified" }
      : state.kind === "bad"
        ? { kind: "failed", reason: state.reason, message: state.msg }
        : { kind: "pending", checking: state.kind === "busy" };

  return (
    <div className="sub hash-check-row">
      <HashVerificationStatus state={verificationState} />
      <span aria-live="polite">
        {state.kind === "idle" ? (
          <button
            type="button"
            className="secondary"
            style={{ padding: "2px 8px", fontSize: "0.8rem" }}
            onClick={run}
          >
            Verify hash
          </button>
        ) : state.kind === "busy" ? (
          "Checking…"
        ) : state.kind === "ok" ? (
          <span style={{ color: "var(--ok)" }}>Hash matches</span>
        ) : (
          <span style={{ color: "var(--bad)" }}>{state.msg}</span>
        )}
      </span>
    </div>
  );
}

type CoveredParams = { bps: number; days: number; tier: Tier };

/** Parses the form text. Percent may have up to two decimals (whole basis points). */
function parseCoveredParams(
  pct: string,
  days: string,
  tier: string,
): { ok: true; value: CoveredParams } | { ok: false; error: string } {
  if (!/^\d{1,4}(\.\d{1,2})?$/.test(pct.trim())) {
    return {
      ok: false,
      error: "Minimum percentage must be a number from 0 to 1000, with at most two decimals.",
    };
  }
  const bps = Math.round(Number(pct) * 100);
  if (bps > 100_000) return { ok: false, error: "Minimum percentage cannot exceed 1000%." };
  if (!/^\d{1,4}$/.test(days.trim()) || Number(days) < 1 || Number(days) > 3650) {
    return { ok: false, error: "Maximum age must be a whole number of days from 1 to 3650." };
  }
  const t = Number(tier);
  if (t !== Tier.Transcribed && t !== Tier.IssuerSigned && t !== Tier.AuditorSigned) {
    return { ok: false, error: "Choose a minimum tier." };
  }
  return { ok: true, value: { bps, days: Number(days), tier: t } };
}

function coveredCommands(sac: string, p: CoveredParams) {
  const maxAge = p.days * 86_400;
  return {
    cli:
      `stellar contract invoke --network ${config.networkName} --send=no \\\n` +
      `  --id ${config.network.coverageLedgerId} -- \\\n` +
      `  is_covered --sac ${sac} \\\n` +
      `  --min_bps ${p.bps} --max_age ${maxAge} --min_tier ${p.tier}`,
    sdk: `await plimsoll.isCovered("${sac}", ${p.bps}, ${maxAge}, ${p.tier});`,
  };
}

function LiveCheck({ sac }: { sac: string }) {
  const [pct, setPct] = useState("100");
  const [days, setDays] = useState("31");
  const [tier, setTier] = useState(String(Tier.Transcribed));
  const [state, setState] = useState<
    | { kind: "idle" | "busy" }
    | { kind: "done"; text: string; ran: CoveredParams }
    | { kind: "err"; text: string }
  >({ kind: "idle" });
  const parsed = parseCoveredParams(pct, days, tier);
  const run = async () => {
    if (!parsed.ok) return;
    const p = parsed.value;
    setState({ kind: "busy" });
    try {
      const [cov, ok] = await Promise.all([
        contracts.coverage(sac, p.tier),
        contracts.isCovered(sac, p.bps, p.days * 86_400, p.tier),
      ]);
      setState({
        kind: "done",
        ran: p,
        text: cov
          ? `On-chain: ${bpsToPercent(cov.bps) ?? "no supply"} · is_covered(${p.bps / 100}%, ${p.days} days, ${tierLabel(p.tier)}) = ${ok}`
          : "On-chain: no coverage yet",
      });
    } catch (e) {
      setState({ kind: "err", text: e instanceof Error ? e.message : String(e) });
    }
  };
  const shown = state.kind === "done" ? state.ran : parsed.ok ? parsed.value : null;
  const cmds = shown ? coveredCommands(sac, shown) : null;
  return (
    <div style={{ textAlign: "right" }} aria-live="polite">
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", justifyContent: "flex-end" }}>
        <label>
          Min coverage %
          <input
            inputMode="decimal"
            value={pct}
            onChange={(e) => setPct(e.target.value)}
            aria-invalid={!parsed.ok}
            style={{ width: 90 }}
          />
        </label>
        <label>
          Max age (days)
          <input
            inputMode="numeric"
            value={days}
            onChange={(e) => setDays(e.target.value)}
            aria-invalid={!parsed.ok}
            style={{ width: 90 }}
          />
        </label>
        <label>
          Min tier
          <select value={tier} onChange={(e) => setTier(e.target.value)}>
            {[Tier.Transcribed, Tier.IssuerSigned, Tier.AuditorSigned].map((t) => (
              <option key={t} value={t}>
                {tierLabel(t)}
              </option>
            ))}
          </select>
        </label>
      </div>
      {!parsed.ok ? (
        <div className="sub" role="alert" style={{ marginTop: 6 }}>
          {parsed.error}
        </div>
      ) : null}
      <button
        type="button"
        className="secondary"
        onClick={run}
        disabled={state.kind === "busy" || !parsed.ok}
        style={{ marginTop: 6 }}
      >
        {state.kind === "busy" ? "Reading contract…" : "Check on-chain now"}
      </button>
      {"text" in state ? (
        <div className="sub" style={{ marginTop: 6 }}>
          {state.text}
        </div>
      ) : null}
      {cmds ? (
        <details style={{ marginTop: 6, textAlign: "left" }}>
          <summary>CLI command and SDK call</summary>
          <pre style={{ overflowX: "auto" }}>{cmds.cli}</pre>
          <pre style={{ overflowX: "auto" }}>{cmds.sdk}</pre>
        </details>
      ) : null}
    </div>
  );
}

function SupplySection({
  hash,
  poster,
  posterName,
}: {
  hash: string;
  poster: string;
  posterName?: string;
}) {
  const [breakdown, setBreakdown] = useState<SupplyBreakdown | null>(null);
  const [verified, setVerified] = useState<boolean | null>(null);
  useEffect(() => {
    if (!indexer) return;
    indexer
      .breakdown(hash)
      .then(async (bytes) => {
        setBreakdown(parseBreakdown(bytes));
        setVerified((await sha256Hex(bytes)) === hash);
      })
      .catch(() => setBreakdown(null));
  }, [hash]);

  const rows: [string, keyof SupplyBreakdown][] = [
    ["Trustlines, authorised", "authorized"],
    ["Trustlines, maintain liabilities only", "authorized_to_maintain_liabilities"],
    ["Trustlines, unauthorised", "unauthorized"],
    ["Claimable balances", "claimable_balances"],
    ["Liquidity pools", "liquidity_pools"],
    ["Held by contracts", "contracts"],
  ];
  return (
    <>
      <h2>How supply was counted</h2>
      <p className="sub">
        Posted by {posterName ? `${posterName}, ` : null}
        <a className="mono" href={explorer.account(poster)} target="_blank" rel="noreferrer">
          {shortAddress(poster)}
        </a>{" "}
        <CopyButton value={poster} label="supply poster address" variant="icon" />. Breakdown hash{" "}
        <code className="break">{hash}</code> <CopyButton value={hash} label="breakdown hash" />
      </p>
      {breakdown ? (
        <div className="table-wrap">
          <table>
            <tbody>
              {rows.map(([label, key]) => (
                <tr key={key}>
                  <td>{label}</td>
                  <td className="num">{formatUnits(BigInt(breakdown[key] as string))}</td>
                </tr>
              ))}
              <tr>
                <td>
                  <strong>Total</strong>
                </td>
                <td className="num">
                  <strong>{formatUnits(BigInt(breakdown.total))}</strong>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      ) : (
        <p className="sub">
          {config.indexerUrl
            ? "Breakdown not available from the indexer."
            : "The per-bucket breakdown is served by the indexer, which this deployment is not using."}
        </p>
      )}
      {verified !== null ? (
        <p className={`notice mt ${verified ? "notice-ok" : "notice-bad"}`}>
          {verified
            ? "The breakdown hashes to the value recorded on-chain."
            : "The breakdown does NOT match the on-chain hash."}
        </p>
      ) : null}
    </>
  );
}

/**
 * The indexer's state reconciler for this asset: when it last ran and whether
 * that run succeeded. Collapsed by default because it is diagnostic detail
 * about where a figure came from, not part of the coverage reading.
 */
function ReconcileSection({ sac }: { sac: string }) {
  const [status, setStatus] = useState<IndexerReconcileStatus | null | undefined>(undefined);
  const [now, setNow] = useState(nowSecs());

  useEffect(() => {
    if (!indexer) return;
    let cancelled = false;
    indexer
      .reconcileStatus(sac)
      .then((s) => {
        if (cancelled) return;
        setStatus(s);
        setNow(nowSecs());
      })
      .catch((e: unknown) => {
        // A status that cannot be read is not proof the job is broken, and the
        // section still has to say something: no status reads as not running.
        logger.warn("Could not read the reconciler status", e);
        if (!cancelled) setStatus(null);
      });
    return () => {
      cancelled = true;
    };
  }, [sac]);

  if (!indexer) return null;
  if (status === undefined) return <p className="sub mt">Checking the reconciler…</p>;

  const summary = reconcileSummary(status, sac, now);
  const asset = status?.assets?.find((a) => a.sac === sac) ?? null;
  const lastRun = reconcileTime(asset?.last_run_at ?? status?.last_run_at);
  const outcome = asset?.outcome ?? status?.last_run_outcome ?? null;
  const error = asset?.error ? `: ${asset.error.slice(0, 200)}` : "";

  return (
    <details className="card reconcile mt">
      <summary>
        <span className="eyebrow">Reconciler</span> {summary.headline}
      </summary>
      <p className="sub" style={{ marginTop: 10 }}>
        {summary.detail}
      </p>
      <dl className="reconcile-facts">
        <dt>Last run</dt>
        <dd>{lastRun ? <time dateTime={lastRun}>{lastRun}</time> : "not reported"}</dd>
        <dt>Outcome</dt>
        <dd>
          {outcome === "ok"
            ? "Completed"
            : outcome === "failed"
              ? `Failed${error}`
              : "not reported"}
        </dd>
        <dt>Rows recovered</dt>
        <dd>
          {asset
            ? `${asset.recovered_supply ?? 0} supply, ${asset.recovered_reports ?? 0} report`
            : "not reported for this asset"}
        </dd>
      </dl>
      <p className="sub" style={{ marginBottom: 0 }}>
        <a href={RECONCILE_DOCS} target="_blank" rel="noreferrer">
          How the state reconciler works
        </a>{" "}
        in the indexer docs.
      </p>
    </details>
  );
}

/**
 * The issuer's SEP-1 stellar.toml entry for this asset. Uses the indexer's
 * copy when it confirms the asset; otherwise checks live from the browser,
 * so a newly published file shows up without waiting for the indexer.
 */
function IssuerToml({ asset }: { asset: AssetView }) {
  const cached = asset.toml?.currency ? asset.toml : null;
  const [live, setLive] = useState<{ domain: string; check: TomlCheck } | null>(null);

  useEffect(() => {
    if (cached || !config.network.horizonUrl) return;
    let cancelled = false;
    fetchHomeDomain(config.network.horizonUrl, asset.issuer)
      .then(async (domain) => {
        const check = await checkStellarToml(domain, asset.code, asset.issuer);
        if (!cancelled) setLive({ domain, check });
      })
      .catch((e: unknown) => {
        if (!cancelled)
          setLive({
            domain: "",
            check: { status: "unreachable", detail: e instanceof Error ? e.message : String(e) },
          });
      });
    return () => {
      cancelled = true;
    };
  }, [cached, asset.issuer, asset.code]);

  const domain = cached?.home_domain ?? live?.domain ?? "";
  const currency =
    cached?.currency ?? (live?.check.status === "confirmed" ? live.check.currency : undefined);
  const orgName = cached?.org_name ?? live?.check.orgName;

  if (!cached && !live) return <p className="sub">Checking the issuer&apos;s home domain…</p>;

  if (!currency) {
    const reason: Record<TomlCheck["status"], string> = {
      confirmed: "",
      "no-domain": "The issuer account has no home_domain set, so it publishes no stellar.toml.",
      "not-found": `${domain} has no /.well-known/stellar.toml (404).`,
      "not-listed": `The stellar.toml at ${domain} does not list this code and issuer under [[CURRENCIES]].`,
      invalid: `The stellar.toml at ${domain} does not parse as TOML.`,
      unreachable: `The stellar.toml at ${domain} could not be loaded from your browser.`,
    };
    return <p className="sub">{reason[live?.check.status ?? "unreachable"]}</p>;
  }

  const url = `https://${domain}/.well-known/stellar.toml`;
  return (
    <div className="card">
      <p>
        From{" "}
        <a href={url} target="_blank" rel="noreferrer">
          <code>{url}</code>
        </a>{" "}
        (SEP-1){orgName ? <>, published by {orgName}</> : null}.{" "}
        <span className="pill pill-covered">Confirms this issuer</span>
      </p>
      <ul>
        {currency.name ? <li>Name: {currency.name}</li> : null}
        <li>
          Anchored:{" "}
          {currency.is_asset_anchored
            ? `yes, to ${currency.anchor_asset ?? "an off-chain asset"}`
            : "not stated"}
        </li>
        <li>
          Reserve attestation link:{" "}
          {currency.attestation_of_reserve ? (
            safeHref(currency.attestation_of_reserve) ? (
              <a href={safeHref(currency.attestation_of_reserve)} target="_blank" rel="noreferrer">
                {currency.attestation_of_reserve}
              </a>
            ) : (
              <>
                <code>{currency.attestation_of_reserve}</code> (not a web link)
              </>
            )
          ) : (
            "not published"
          )}
        </li>
      </ul>
      <p className="sub" style={{ margin: 0 }}>
        {cached ? "Read by the Plimsoll indexer." : "Checked live from your browser."}
      </p>
    </div>
  );
}

type CopyState = "idle" | "copied" | "failed";

function EmbedBadge({ sac }: { sac: string }) {
  const [state, setState] = useState<CopyState>("idle");
  const timeout = useRef<ReturnType<typeof setTimeout> | null>(null);
  const snippetRef = useRef<HTMLPreElement>(null);
  const origin = typeof window !== "undefined" ? window.location.origin : "";
  const snippet = embedCode(sac, { origin, basePath: config.basePath });

  useEffect(
    () => () => {
      if (timeout.current) clearTimeout(timeout.current);
    },
    [],
  );

  const copy = async () => {
    const copied = await copyToClipboard(snippet);
    setState(copied ? "copied" : "failed");
    if (timeout.current) clearTimeout(timeout.current);
    timeout.current = setTimeout(() => setState("idle"), 2000);
    if (copied) return;
    // No clipboard API (or permission denied): select the snippet in place so
    // the reader can copy it with the keyboard instead.
    const pre = snippetRef.current;
    const selection = typeof window === "undefined" ? null : window.getSelection();
    if (!pre || !selection) return;
    const range = document.createRange();
    range.selectNodeContents(pre);
    selection.removeAllRanges();
    selection.addRange(range);
  };

  return (
    <section className="card mt" aria-labelledby="embed-h">
      <h2 id="embed-h">Embed badge</h2>
      <p className="sub">
        Copy this snippet to show a live reserve-coverage badge that links back to this asset page.
      </p>
      <pre ref={snippetRef} tabIndex={0} style={{ overflowX: "auto", margin: "8px 0" }}>
        {snippet}
      </pre>
      <button type="button" className="secondary" onClick={copy}>
        {state === "copied" ? "Copied!" : "Copy embed code"}
      </button>
      <p className="sub" role="status" aria-live="polite" style={{ margin: "8px 0 0" }}>
        {state === "copied"
          ? "Snippet copied to the clipboard."
          : state === "failed"
            ? "Copying is unavailable here. The snippet is selected above — press Ctrl/Cmd+C to copy it."
            : null}
      </p>
    </section>
  );
}

// ---- Watchlist ---------------------------------------------------------------

interface WatchButtonProps {
  sac: string;
  code: string;
  bps: number | undefined;
  status: ReturnType<typeof statusOf>;
}

/**
 * A toggle button that adds/removes the asset from the browser-local watchlist
 * and fires a Notification API alert when coverage drops below the threshold.
 */
function WatchButton({ sac, code, bps, status }: WatchButtonProps) {
  const [watching, setWatching] = useState(() => {
    if (typeof window === "undefined") return false;
    return isWatching(sac);
  });
  const [notice, setNotice] = useState<string | null>(null);
  const previousStatus = useRef<WatchButtonProps["status"] | undefined>(undefined);

  useEffect(() => {
    if (watching && coverageDroppedBelow(previousStatus.current, status) && bps != null) {
      notifyIfUnder(sac, code, bps, status);
    }
    previousStatus.current = status;
  }, [watching, sac, code, bps, status]);

  const toggle = useCallback(async () => {
    if (watching) {
      removeWatch(sac);
      setWatching(false);
      setNotice("Removed from your browser watchlist.");
    } else {
      const granted = await requestNotificationPermission();
      addWatch({ sac, code, thresholdBps: 10_000 });
      setWatching(true);
      setNotice(
        granted
          ? "Added to your browser watchlist. You will be notified when coverage falls below 100%."
          : "Added to your browser watchlist, but browser notifications are unavailable or blocked.",
      );
      if (granted && bps != null) {
        notifyIfUnder(sac, code, bps, status);
      }
    }
  }, [watching, sac, code, bps, status]);

  return (
    <>
      <button
        type="button"
        className="secondary"
        onClick={() => void toggle()}
        aria-pressed={watching}
        style={{ marginBottom: 8 }}
        title={
          watching
            ? "Remove from watchlist"
            : "Watch this asset — get a browser notification when coverage drops below 100%"
        }
      >
        {watching ? "★ Watching" : "☆ Watch"}
      </button>
      {notice ? (
        <p className="sub" role="status" aria-live="polite">
          {notice}
        </p>
      ) : null}
    </>
  );
}
