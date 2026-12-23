import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Tier, type IndexerAsset, type IndexerReport } from "@plimsoll/sdk";
import { buildProtocolAnalytics, latestReserves, uniqueReportersOverTime } from "../lib/analytics";
import { ReporterGrowthChart } from "../components/ReporterGrowthChart";

const report = (over: Partial<IndexerReport> = {}): IndexerReport => ({
  tier: "transcribed",
  amount: "1000",
  as_of: "2026-01-02T00:00:00Z",
  posted_at: "2026-01-02T00:00:10Z",
  reporter: "GR1",
  doc_hash: "dh",
  doc_uri: "https://example.com/r.pdf",
  tx_hash: "tx",
  ...over,
});

const asset = (over: Partial<IndexerAsset> = {}): IndexerAsset => ({
  sac: "CSAC1",
  code: "PUSD",
  issuer: "GISSUER",
  listed_ledger: 1,
  listed_at: "2026-01-01T00:00:00Z",
  toml: null,
  supply: null,
  reports: { transcribed: report() },
  coverage: {
    bps: 10_000,
    ratio: "1",
    tier: "transcribed",
    supply: "1000",
    reserves: "2000",
    supply_ledger: 5,
    supply_posted_at: "2026-01-02T00:00:00Z",
    report_as_of: "2026-01-02T00:00:00Z",
    report_age_seconds: 1,
    supply_age_seconds: 1,
    reporter: "GR1",
    doc_uri: "https://example.com/r.pdf",
  },
  ...over,
});

describe("uniqueReportersOverTime", () => {
  it("counts each address once at its first report", () => {
    const points = uniqueReportersOverTime([
      { reporter: "GA", postedAt: 100 },
      { reporter: "GB", postedAt: 200 },
      { reporter: "GA", postedAt: 300 },
      { reporter: "GC", postedAt: 400 },
      { reporter: "gb", postedAt: 500 },
    ]);
    expect(points).toEqual([
      { t: 100, count: 1 },
      { t: 200, count: 2 },
      { t: 400, count: 3 },
    ]);
  });

  it("collapses reporters that first post at the same time", () => {
    expect(
      uniqueReportersOverTime([
        { reporter: "GA", postedAt: 100 },
        { reporter: "GB", postedAt: 100 },
      ]),
    ).toEqual([{ t: 100, count: 2 }]);
  });

  it("returns no points for no reports", () => {
    expect(uniqueReportersOverTime([])).toEqual([]);
  });
});

describe("latestReserves", () => {
  it("uses the coverage reserves when present", () => {
    expect(latestReserves(asset())).toBe(2000n);
  });

  it("falls back to the newest report when coverage is missing", () => {
    const a = asset({
      coverage: null,
      reports: {
        transcribed: report({ amount: "500", posted_at: "2026-01-02T00:00:10Z" }),
        auditor_signed: report({ amount: "900", posted_at: "2026-01-03T00:00:10Z" }),
      },
    });
    expect(latestReserves(a)).toBe(900n);
  });

  it("is zero when nothing was posted", () => {
    expect(latestReserves(asset({ coverage: null, reports: {} }))).toBe(0n);
  });
});

describe("buildProtocolAnalytics", () => {
  it("sums reserves, reports and unique reporters across assets", () => {
    const second = asset({
      sac: "CSAC2",
      code: "USDC",
      coverage: { ...asset().coverage!, reserves: "3000" },
    });
    const histories = new Map<string, IndexerReport[]>([
      [
        "CSAC1",
        [
          report({ reporter: "GA", posted_at: "2026-01-02T00:00:10Z", amount: "1000" }),
          report({
            reporter: "GB",
            tier: "auditor_signed",
            posted_at: "2026-01-03T00:00:10Z",
            amount: "2000",
          }),
        ],
      ],
      ["CSAC2", [report({ reporter: "GA", posted_at: "2026-01-04T00:00:10Z" })]],
    ]);

    const out = buildProtocolAnalytics([asset(), second], histories);
    expect(out.assets).toBe(2);
    expect(out.totalReports).toBe(3);
    expect(out.totalReserves).toBe(5000n);
    expect(out.uniqueReporters).toBe(2);
    expect(out.reports[0]?.code).toBe("USDC");
    expect(out.reports[0]?.postedAt).toBe(Date.parse("2026-01-04T00:00:10Z") / 1000);
    expect(out.reportersOverTime).toEqual([
      { t: Date.parse("2026-01-02T00:00:10Z") / 1000, count: 1 },
      { t: Date.parse("2026-01-03T00:00:10Z") / 1000, count: 2 },
    ]);
  });

  it("includes the asset's current reports when its history is empty", () => {
    const out = buildProtocolAnalytics([asset()], new Map());
    expect(out.totalReports).toBe(1);
    expect(out.reports[0]?.tier).toBe(Tier.Transcribed);
  });

  it("skips reports with an unknown tier", () => {
    const bad = { ...report(), tier: "mystery" } as unknown as IndexerReport;
    const out = buildProtocolAnalytics([asset()], new Map([["CSAC1", [bad]]]));
    expect(out.totalReports).toBe(0);
  });
});

describe("ReporterGrowthChart", () => {
  it("renders an accessible labelled chart with a point title", () => {
    const html = renderToStaticMarkup(
      createElement(ReporterGrowthChart, {
        points: [
          { t: Date.parse("2026-01-02T00:00:00Z") / 1000, count: 1 },
          { t: Date.parse("2026-01-03T00:00:00Z") / 1000, count: 3 },
        ],
      }),
    );
    expect(html).toContain('role="img"');
    expect(html).toContain("Unique reporters over time: 3 reporters (UTC)");
    expect(html).toContain("01/02");
    expect(html).toContain("01/03");
    expect(html).toContain("<path");
  });

  it("renders nothing with no points", () => {
    expect(renderToStaticMarkup(createElement(ReporterGrowthChart, { points: [] }))).toBe("");
  });
});
