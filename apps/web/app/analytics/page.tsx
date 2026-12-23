"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { ago, formatUnits, tierLabel } from "@plimsoll/sdk";
import { Breadcrumb } from "@/components/Breadcrumb";
import { ReporterGrowthChart } from "@/components/ReporterGrowthChart";
import { Skeleton, Stat, nowSecs } from "@/components/ui";
import { loadProtocolAnalytics, type ProtocolAnalytics } from "@/lib/analytics";
import { config } from "@/lib/config";
import { indexer } from "@/lib/data";

export default function AnalyticsPage() {
  const [data, setData] = useState<ProtocolAnalytics | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(nowSecs());
  const noIndexer = indexer === null;

  useEffect(() => {
    if (noIndexer) return;
    let cancelled = false;
    loadProtocolAnalytics()
      .then((result) => {
        if (cancelled) return;
        setData(result);
        setNow(nowSecs());
        setError(null);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err));
      });
    return () => {
      cancelled = true;
    };
  }, [noIndexer]);

  const latest = data?.reports[0];

  return (
    <>
      <Breadcrumb items={[{ label: "Home", href: "/" }, { label: "Analytics" }]} />
      <div className="eyebrow">Protocol analytics</div>
      <h1 style={{ margin: 0 }}>Coverage posted over time</h1>
      <p className="sub" style={{ maxWidth: 680 }}>
        How much reserve coverage has been posted on {config.networkName}, how many reports it took,
        and how many distinct reporters have signed them. Read from the Plimsoll indexer.
      </p>

      {noIndexer ? (
        <div className="notice notice-info mt">
          <p>
            Protocol analytics needs the Plimsoll indexer. The coverage ledger keeps only the latest
            report per tier for each asset, so the chain cannot rebuild the history this page
            charts.
          </p>
          <p>
            Set <code>NEXT_PUBLIC_INDEXER_URL</code> to an indexer&apos;s base URL and rebuild the
            site to show it here. <Link href="/about/">How readers and tiers work</Link>.
          </p>
        </div>
      ) : null}

      {error ? (
        <p className="notice notice-bad mt" role="alert">
          Could not load protocol analytics: {error}
        </p>
      ) : null}

      {!noIndexer && !error && data === undefined ? (
        <div className="mt" role="status" aria-busy="true">
          <span className="sr-only">Loading protocol analytics</span>
          <div className="stats">
            {[0, 1, 2, 3].map((i) => (
              <div className="stat" key={i}>
                <Skeleton height={12} width="60%" />
                <div style={{ marginTop: 10 }}>
                  <Skeleton height={24} width="45%" />
                </div>
              </div>
            ))}
          </div>
          <div className="card" style={{ marginTop: 16 }}>
            <Skeleton height={18} width="35%" />
            <div style={{ marginTop: 14 }}>
              <Skeleton height={180} />
            </div>
          </div>
        </div>
      ) : null}

      {data && data.totalReports === 0 ? (
        <p className="notice notice-info mt">
          No reserve reports have been posted yet. <Link href="/report/">Post the first one</Link>{" "}
          or <Link href="/">see the listed assets</Link>.
        </p>
      ) : null}

      {data && data.totalReports > 0 ? (
        <>
          <div className="stats mt">
            <Stat
              label="Total coverage posted"
              value={formatUnits(data.totalReserves, 7, 2)}
              sub="Latest reserve figure summed across listed assets"
            />
            <Stat
              label="Reserve reports"
              value={data.totalReports.toLocaleString()}
              sub={`${data.assets} listed asset${data.assets === 1 ? "" : "s"}`}
            />
            <Stat
              label="Unique reporters"
              value={data.uniqueReporters.toLocaleString()}
              sub="Distinct addresses with at least one report"
            />
            <Stat
              label="Latest report"
              value={latest ? ago(now - latest.postedAt) : "—"}
              sub={latest ? latest.code : undefined}
            />
          </div>

          <section className="card mt" aria-labelledby="reporters-over-time-heading">
            <h2 id="reporters-over-time-heading" style={{ marginTop: 0 }}>
              Unique reporters over time
            </h2>
            <p className="sub">
              Cumulative count of distinct reporter addresses, counted from each address&apos;s
              first reserve report. Times are UTC.
            </p>
            <ReporterGrowthChart points={data.reportersOverTime} />
            <details className="mt">
              <summary>View the chart as a table</summary>
              <div className="table-wrap" style={{ marginTop: 10 }}>
                <table>
                  <caption className="sr-only">
                    Cumulative unique reporters by the date of each first report
                  </caption>
                  <thead>
                    <tr>
                      <th scope="col">First report (UTC)</th>
                      <th scope="col">Unique reporters</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.reportersOverTime.map((p) => (
                      <tr key={p.t}>
                        <td>
                          <time dateTime={new Date(p.t * 1000).toISOString()}>
                            {new Date(p.t * 1000).toISOString().slice(0, 16).replace("T", " ")}
                          </time>
                        </td>
                        <td className="num">{p.count}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </details>
          </section>

          <section className="mt" aria-labelledby="recent-reports-heading">
            <h2 id="recent-reports-heading">Recent reports</h2>
            <div className="table-wrap">
              <table>
                <caption className="sr-only">
                  The most recent reserve reports across all listed assets
                </caption>
                <thead>
                  <tr>
                    <th scope="col">Asset</th>
                    <th scope="col">Tier</th>
                    <th scope="col">Reserves</th>
                    <th scope="col">Posted</th>
                  </tr>
                </thead>
                <tbody>
                  {data.reports.slice(0, 10).map((r) => (
                    <tr key={`${r.sac}-${r.postedAt}-${r.tier}`}>
                      <th scope="row">
                        <Link href={`/asset/?sac=${encodeURIComponent(r.sac)}`}>{r.code}</Link>
                      </th>
                      <td>{tierLabel(r.tier)}</td>
                      <td className="num">{formatUnits(r.amount, 7, 2)}</td>
                      <td className="num">
                        <time dateTime={new Date(r.postedAt * 1000).toISOString()}>
                          {ago(now - r.postedAt)}
                        </time>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </>
      ) : null}
    </>
  );
}
