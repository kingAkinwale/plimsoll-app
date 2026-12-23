import { Tier, tierFromName } from "@plimsoll/sdk";
import type { IndexerAsset, IndexerReport } from "@plimsoll/sdk";
import { indexer } from "./data";

/** One reserve report, normalised for protocol-wide analytics. Times are unix seconds. */
export interface AnalyticsReport {
  sac: string;
  code: string;
  reporter: string;
  tier: Tier;
  amount: bigint;
  asOf: number;
  postedAt: number;
}

/** A point on the cumulative unique-reporters line: this many reporters by time `t`. */
export interface ReporterGrowthPoint {
  t: number;
  count: number;
}

export interface ProtocolAnalytics {
  /** Number of listed assets read. */
  assets: number;
  /** Every report in the histories that were read. */
  totalReports: number;
  /** Sum of the latest reserve figure for each listed asset, in smallest units. */
  totalReserves: bigint;
  /** Distinct reporter addresses across all reports. */
  uniqueReporters: number;
  /** Reports, newest first. */
  reports: AnalyticsReport[];
  /** Cumulative count of distinct reporters, ordered by each reporter's first report. */
  reportersOverTime: ReporterGrowthPoint[];
}

const secs = (iso: string) => Math.floor(new Date(iso).getTime() / 1000);

/** Normalise one indexer report; null when its tier is not a known tier. */
function toAnalyticsReport(
  asset: { sac: string; code: string },
  r: IndexerReport,
): AnalyticsReport | null {
  const tier = tierFromName(r.tier);
  if (tier === undefined) return null;
  const postedAt = secs(r.posted_at);
  if (!Number.isFinite(postedAt)) return null;
  return {
    sac: asset.sac,
    code: asset.code,
    reporter: r.reporter,
    tier,
    amount: BigInt(r.amount),
    asOf: secs(r.as_of),
    postedAt,
  };
}

/**
 * Cumulative distinct reporters over time. Each point marks the post time of a
 * reporter's first report; later reports from the same address do not move the
 * count. Points that share a timestamp collapse into the highest count.
 */
export function uniqueReportersOverTime(
  reports: readonly Pick<AnalyticsReport, "reporter" | "postedAt">[],
): ReporterGrowthPoint[] {
  const sorted = [...reports].sort((a, b) => a.postedAt - b.postedAt);
  const seen = new Set<string>();
  const points: ReporterGrowthPoint[] = [];
  for (const r of sorted) {
    const key = r.reporter.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const last = points[points.length - 1];
    if (last && last.t === r.postedAt) {
      last.count = seen.size;
    } else {
      points.push({ t: r.postedAt, count: seen.size });
    }
  }
  return points;
}

/**
 * Latest reserve figure for an asset: the coverage reading when present, else
 * the newest report on record, else zero.
 */
export function latestReserves(asset: IndexerAsset): bigint {
  if (asset.coverage) return BigInt(asset.coverage.reserves);
  let amount = 0n;
  let at = -Infinity;
  for (const r of Object.values(asset.reports)) {
    if (!r) continue;
    const t = secs(r.posted_at);
    if (t >= at) {
      at = t;
      amount = BigInt(r.amount);
    }
  }
  return amount;
}

/**
 * Build the protocol analytics from the asset list and per-asset report
 * histories. Assets whose history is empty still contribute their current
 * reports, so an indexer without history pages shows the latest state.
 */
export function buildProtocolAnalytics(
  assets: readonly IndexerAsset[],
  histories: ReadonlyMap<string, readonly IndexerReport[]>,
): ProtocolAnalytics {
  const reports: AnalyticsReport[] = [];
  for (const asset of assets) {
    const history = histories.get(asset.sac) ?? [];
    const source =
      history.length > 0
        ? history
        : (Object.values(asset.reports).filter(Boolean) as IndexerReport[]);
    for (const r of source) {
      const report = toAnalyticsReport(asset, r);
      if (report) reports.push(report);
    }
  }
  reports.sort((a, b) => b.postedAt - a.postedAt || b.asOf - a.asOf);

  const totalReserves = assets.reduce((sum, asset) => sum + latestReserves(asset), 0n);
  const uniqueReporters = new Set(reports.map((r) => r.reporter.toLowerCase())).size;

  return {
    assets: assets.length,
    totalReports: reports.length,
    totalReserves,
    uniqueReporters,
    reports,
    reportersOverTime: uniqueReportersOverTime(reports),
  };
}

/**
 * Read protocol analytics from the indexer. Null when no indexer is configured:
 * the chain keeps only the latest report per tier, so it cannot build a
 * history of coverage posted or reporters over time.
 */
export async function loadProtocolAnalytics(): Promise<ProtocolAnalytics | null> {
  if (!indexer) return null;
  const client = indexer;
  const assets = await client.listAssets();
  const pages = await Promise.all(
    assets.map(async (asset) => {
      try {
        const history = await client.reportHistory(asset.sac, 1000);
        return [asset.sac, history] as [string, IndexerReport[]];
      } catch {
        // One asset's history failing must not hide the rest of the page.
        return [asset.sac, []] as [string, IndexerReport[]];
      }
    }),
  );
  return buildProtocolAnalytics(assets, new Map(pages));
}
