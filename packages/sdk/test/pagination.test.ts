import { describe, expect, it, vi } from "vitest";
import {
  DEFAULT_MAX_PAGES,
  IndexerClient,
  collectPages,
  collectReporterReports,
  type ReporterReportsPage,
} from "../src/index";

const json = (body: unknown) =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });

const REPORT = {
  sac: "CA",
  tier: "auditor_signed" as const,
  amount: "100",
  as_of: "2026-01-01T00:00:00Z",
  posted_at: "2026-01-02T00:00:00Z",
  reporter: "GA",
  doc_hash: "00",
  doc_uri: "https://example.com/r.pdf",
  tx_hash: "ab",
};

describe("collectPages", () => {
  it("walks cursors until nextCursor is null", async () => {
    const fetchPage = vi
      .fn<(cursor: number | undefined) => Promise<{ items: number[]; nextCursor: number | null }>>()
      .mockResolvedValueOnce({ items: [1, 2], nextCursor: 90 })
      .mockResolvedValueOnce({ items: [3], nextCursor: 40 })
      .mockResolvedValueOnce({ items: [4], nextCursor: null });
    const result = await collectPages(fetchPage);
    expect(result).toEqual({ items: [1, 2, 3, 4], complete: true, pages: 3 });
    expect(fetchPage.mock.calls.map((c) => c[0])).toEqual([undefined, 90, 40]);
  });

  it("stops complete on an empty page", async () => {
    const result = await collectPages(async () => ({ items: [], nextCursor: 10 }));
    expect(result).toEqual({ items: [], complete: true, pages: 1 });
  });

  it("stops incomplete when the cursor does not move older", async () => {
    const fetchPage = vi.fn(async () => ({ items: [1], nextCursor: 50 }));
    const result = await collectPages(fetchPage);
    expect(result.complete).toBe(false);
    expect(fetchPage).toHaveBeenCalledTimes(2);
  });

  it("stops incomplete at maxPages", async () => {
    let next = 1_000;
    const fetchPage = vi.fn(async () => ({ items: [1], nextCursor: --next }));
    const result = await collectPages(fetchPage, { maxPages: 3 });
    expect(result.complete).toBe(false);
    expect(result.pages).toBe(3);
    expect(fetchPage).toHaveBeenCalledTimes(3);
  });

  it("rejects an invalid maxPages", async () => {
    await expect(
      collectPages(async () => ({ items: [], nextCursor: null }), { maxPages: 0 }),
    ).rejects.toThrow(/positive integer/);
  });

  it("exports a default page cap", () => {
    expect(DEFAULT_MAX_PAGES).toBeGreaterThan(0);
  });
});

describe("collectReporterReports", () => {
  const page = (n: number, nextBefore: number | null): ReporterReportsPage => ({
    reports: Array.from({ length: n }, () => REPORT),
    nextBefore,
  });

  it("follows nextBefore until the last page", async () => {
    const fetchPage = vi
      .fn<(before: number | undefined) => Promise<ReporterReportsPage>>()
      .mockResolvedValueOnce(page(2, 90))
      .mockResolvedValueOnce(page(1, null));
    await expect(collectReporterReports(fetchPage)).resolves.toEqual({
      reports: [REPORT, REPORT, REPORT],
      complete: true,
    });
  });

  it("respects a maxPages cap", async () => {
    let next = 500;
    const fetchPage = vi.fn(async () => page(1, --next));
    const result = await collectReporterReports(fetchPage, { maxPages: 2 });
    expect(result.complete).toBe(false);
    expect(fetchPage).toHaveBeenCalledTimes(2);
  });
});

describe("IndexerClient.reporterReportsAll", () => {
  it("walks every page and merges the reports", async () => {
    const calls: string[] = [];
    const f = vi.fn(async (url: unknown) => {
      calls.push(String(url));
      if (calls.length === 1) return json({ reports: [REPORT, REPORT], next_before: 90 });
      return json({ reports: [REPORT], next_before: null });
    });
    const c = new IndexerClient("http://x", f as unknown as typeof fetch);
    const result = await c.reporterReportsAll("GA", { limit: 2, asset: "CA" });
    expect(result.reports).toHaveLength(3);
    expect(result.complete).toBe(true);
    expect(result.pages).toBe(2);
    expect(calls).toEqual([
      "http://x/v1/reporters/GA/reports?limit=2&asset=CA",
      "http://x/v1/reporters/GA/reports?limit=2&before=90&asset=CA",
    ]);
  });

  it("reports incomplete when the page cap is reached", async () => {
    let next = 1_000;
    const f = vi.fn(async () => json({ reports: [REPORT], next_before: --next }));
    const c = new IndexerClient("http://x", f as unknown as typeof fetch);
    const result = await c.allReporterReports("GA", {}, { maxPages: 2 });
    expect(result.complete).toBe(false);
    expect(result.pages).toBe(2);
    expect(f).toHaveBeenCalledTimes(2);
  });

  it("honours a starting before cursor from the query", async () => {
    const urls: string[] = [];
    const f = vi.fn(async (url: unknown) => {
      urls.push(String(url));
      return json({ reports: [], next_before: null });
    });
    const c = new IndexerClient("http://x", f as unknown as typeof fetch);
    await c.reporterReportsAll("GA", { before: 90 });
    expect(urls).toEqual(["http://x/v1/reporters/GA/reports?before=90"]);
  });
});
