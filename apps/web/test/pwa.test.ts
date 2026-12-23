import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import manifest from "../app/manifest";
import { readAssetSnapshot, saveAssetSnapshot, clearAssetSnapshot } from "../lib/asset-cache";
import type { AssetView } from "../lib/data";

function makeStore() {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
  };
}

const webRoot = process.cwd().endsWith("apps/web")
  ? process.cwd()
  : path.join(process.cwd(), "apps/web");

describe("web app manifest", () => {
  it("declares the Plimsoll app with standalone display and real icons", () => {
    const m = manifest();
    expect(m.name).toBe("Plimsoll");
    expect(m.short_name).toBe("Plimsoll");
    expect(m.start_url).toBe("/");
    expect(m.scope).toBe("/");
    expect(m.display).toBe("standalone");
    expect(m.background_color).toBe("#f5f3ee");
    expect(m.theme_color).toBe("#0f1d2b");
    const icons = m.icons ?? [];
    expect(icons.map((i) => i.src)).toEqual(["/icon-192.png", "/icon-512.png", "/icon.svg"]);
    for (const icon of icons) {
      const file = path.join(webRoot, "public", icon.src.replace(/^\//, ""));
      expect(fs.existsSync(file)).toBe(true);
      const stat = fs.statSync(file);
      expect(stat.size).toBeGreaterThan(0);
    }
  });
});

describe("asset snapshot cache", () => {
  function withWindow(win: unknown, fn: () => void) {
    const original = (globalThis as { window?: unknown }).window;
    (globalThis as { window?: unknown }).window = win;
    try {
      fn();
    } finally {
      (globalThis as { window?: unknown }).window = original;
    }
  }

  it("round-trips assets and preserves bigint values", () => {
    const store = makeStore();
    withWindow({ localStorage: store }, () => {
      const assets: AssetView[] = [
        {
          sac: "CABC",
          code: "USDC",
          issuer: "GISSUER",
          supply: {
            amount: 1000n,
            ledger: 1,
            postedAt: 10,
            breakdownHash: "00".repeat(32),
            poster: "GPOSTER",
            origin: "chain",
          },
          reports: {
            3: {
              tier: 3,
              amount: 1200n,
              asOf: 9,
              postedAt: 11,
              reporter: "GAUDITOR",
              docHash: "11".repeat(32),
              docUri: "https://example.com/report.pdf",
              origin: "chain",
            },
          },
          coverage: {
            bps: 12000,
            tier: 3,
            supply: 1000n,
            reserves: 1200n,
            supplyPostedAt: 10,
            reportAsOf: 9,
          },
          toml: null,
          source: "chain",
        },
      ];
      saveAssetSnapshot(assets);
      const snap = readAssetSnapshot();
      expect(snap).not.toBeNull();
      const first = snap!.assets[0]!;
      expect(first.supply?.amount).toBe(1000n);
      expect(first.reports[3]?.amount).toBe(1200n);
      expect(first.coverage?.reserves).toBe(1200n);
      clearAssetSnapshot();
      expect(readAssetSnapshot()).toBeNull();
    });
  });

  it("ignores corrupt storage", () => {
    withWindow(
      { localStorage: { getItem: () => "{nope", setItem: () => {}, removeItem: () => {} } },
      () => {
        expect(readAssetSnapshot()).toBeNull();
      },
    );
  });
});

describe("service worker", () => {
  const sw = fs.readFileSync(path.join(webRoot, "public/sw.js"), "utf8");

  it("uses versioned cache and cleans old caches on activate", () => {
    expect(sw).toContain('const CACHE_NAME = "plimsoll-v1"');
    expect(sw).toContain(".keys()");
    expect(sw).toContain("caches.delete(key)");
    expect(sw).toContain("self.clients.claim()");
  });

  it("does not cache non-GET, cross-origin, or authorized requests", () => {
    expect(sw).toContain('request.method !== "GET"');
    expect(sw).toContain("url.origin !== self.location.origin");
    expect(sw).toContain('request.headers.has("authorization")');
    expect(sw).not.toContain("Bearer");
    expect(sw).not.toContain("token");
  });

  it("uses network-first navigation fallback and only caches ok basic responses", () => {
    expect(sw).toContain('request.mode === "navigate"');
    expect(sw).toContain("networkFirst(request)");
    expect(sw).toContain('response.ok && response.type === "basic"');
  });
});
