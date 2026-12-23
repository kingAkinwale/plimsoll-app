"use client";

import Link from "next/link";
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { AssetCard } from "@/components/AssetCard";
import { VirtualizedAssetGrid } from "@/components/VirtualizedAssetGrid";
import { CoverageLegend, Skeleton, TierLegend, nowSecs } from "@/components/ui";
import { RefreshControls } from "@/components/RefreshControls";
import {
  MAX_COMPARE,
  COMPARE_PARAM,
  comparisonHref,
  parseSelection,
  toggleSelection,
} from "@/lib/compare";
import { config } from "@/lib/config";
import { loadAssets, loadAsset, type AssetView } from "@/lib/data";
import { readAssetSnapshot, saveAssetSnapshot } from "@/lib/asset-cache";
import { useAutoRefresh, useRefreshIntervalSetting } from "@/lib/refresh-interval";
import { clearLastAsset, getLastAsset, attemptRestore } from "@/lib/session";
import { Tier, tierLabel } from "@plimsoll/sdk";

function matchesQuery(a: AssetView, q: string): boolean {
  const lq = q.toLowerCase();
  if (a.code.toLowerCase().includes(lq)) return true;
  if (a.issuer.toLowerCase().includes(lq)) return true;
  if (a.toml?.org_name?.toLowerCase().includes(lq)) return true;
  if (a.toml?.home_domain?.toLowerCase().includes(lq)) return true;
  return false;
}

export function ChainFallbackNotice({ networkName }: { networkName?: string }) {
  const net = networkName ?? config.networkName;
  return (
    <div className="notice notice-warn mt" role="status" data-testid="chain-fallback-notice">
      Reading directly from on-chain storage on {net}. This fallback list may not include every
      listed asset (may be incomplete).
    </div>
  );
}

const TIER_FILTERS: { value: string | null; label: string }[] = [
  { value: null, label: "All" },
  {
    value: String(Tier.Transcribed),
    label: `Tier 1 · ${tierLabel(Tier.Transcribed)}`,
  },
  {
    value: String(Tier.IssuerSigned),
    label: `Tier 2 · ${tierLabel(Tier.IssuerSigned)}`,
  },
  {
    value: String(Tier.AuditorSigned),
    label: `Tier 3 · ${tierLabel(Tier.AuditorSigned)}`,
  },
];

function TierFilter({
  tier,
  setTier,
}: {
  tier: string | null;
  setTier: (next: string | null) => void;
}) {
  const active = tier !== null;
  return (
    <div className="row mt" role="group" aria-label="Filter assets by coverage tier">
      <span className="sub">Filter by tier:</span>
      {TIER_FILTERS.map((f) => (
        <button
          key={f.label}
          type="button"
          onClick={() => setTier(f.value)}
          aria-pressed={tier === f.value ? true : undefined}
          aria-current={tier === f.value ? "true" : undefined}
          className={`pill ${tier === f.value ? "pill-covered" : ""}`}
        >
          {f.label}
        </button>
      ))}
      {active && (
        <button type="button" onClick={() => setTier(null)} className="button secondary">
          Clear filter
        </button>
      )}
    </div>
  );
}

// Restoration runs once per page lifetime: a reload resets this flag, but
// client-side navigation back to the homepage does not, so the user is not
// redirected away from a homepage they explicitly opened.
let restorationAttempted = false;

export default function Home() {
  return (
    <Suspense fallback={<Skeleton height={40} width="40%" />}>
      <Dashboard />
    </Suspense>
  );
}

function Dashboard() {
  const router = useRouter();
  const params = useSearchParams();
  const selected = parseSelection(new URLSearchParams(params.toString()));
  const tier = params.get("tier");

  const setTier = useCallback(
    (next: string | null) => {
      const p = new URLSearchParams(params.toString());
      if (next) p.set("tier", next);
      else p.delete("tier");
      router.replace(`?${p.toString()}`, { scroll: false });
    },
    [params, router],
  );

  const [assets, setAssets] = useState<AssetView[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(nowSecs());
  const [offline, setOffline] = useState(false);
  const [snapshotAt, setSnapshotAt] = useState<number | null>(null);
  const [usingSnapshot, setUsingSnapshot] = useState(false);
  const [intervalValue, setIntervalValue] = useRefreshIntervalSetting();
  const cancelRef = useRef<(() => void) | null>(null);
  const [query, setQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const update = () => setOffline(typeof navigator !== "undefined" && !navigator.onLine);
    update();
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);

  const fetch = useCallback(() => {
    if (cancelRef.current) cancelRef.current();
    let cancelled = false;
    cancelRef.current = () => {
      cancelled = true;
    };
    loadAssets()
      .then((list) => {
        if (!cancelled) {
          setAssets(list);
          setNow(nowSecs());
          setError(null);
          setUsingSnapshot(false);
          setSnapshotAt(Date.now());
          saveAssetSnapshot(list);
        }
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        const snapshot = readAssetSnapshot();
        if (snapshot && snapshot.assets.length > 0) {
          setAssets(snapshot.assets);
          setSnapshotAt(snapshot.savedAt);
          setUsingSnapshot(true);
          setError(null);
          return;
        }
        setError(err instanceof Error ? err.message : String(err));
      });
  }, []);

  const { refresh } = useAutoRefresh(fetch, intervalValue);

  const handleSearch = (value: string) => {
    setQuery(value);
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => setDebouncedQuery(value), 200);
  };

  useEffect(() => {
    if (restorationAttempted) return;
    restorationAttempted = true;

    void attemptRestore({
      getStored: getLastAsset,
      clearStored: clearLastAsset,
      loadAsset,
      navigate: (sac) => router.push(`/asset/?sac=${sac}`),
    });
  }, [router]);
  const tierFiltered = useMemo(() => {
    if (!assets) return null;
    if (!tier) return assets;
    const t = Number(tier);
    return assets.filter((a) => a.coverage?.tier === t);
  }, [assets, tier]);

  const filtered = useMemo(() => {
    if (!tierFiltered) return null;
    const q = debouncedQuery.trim();
    if (!q) return tierFiltered;
    return tierFiltered.filter((a) => matchesQuery(a, q));
  }, [tierFiltered, debouncedQuery]);

  const source = assets?.[0]?.source;
  const full = selected.length >= MAX_COMPARE;

  const applySelection = (next: string[]) => {
    const url = new URL(window.location.href);
    if (next.length === 0) url.searchParams.delete(COMPARE_PARAM);
    else url.searchParams.set(COMPARE_PARAM, next.join(","));
    router.replace(url.pathname + url.search, { scroll: false });
  };

  const toggle = (sac: string) => applySelection(toggleSelection(selected, sac));

  return (
    <>
      <section className="hero">
        <div className="eyebrow">Reserve coverage for Stellar-issued assets</div>
        <h1>Is it backed? Check before you take it.</h1>
        <p>
          Plimsoll puts each asset&apos;s circulating supply and its latest signed reserve report
          side by side on-chain. You see the ratio, who signed it and how old it is. Any Soroban
          contract can refuse an asset that falls below the line.
        </p>
      </section>

      <CoverageLegend />
      <TierLegend />

      <div className="spread mt">
        <h2 style={{ margin: 0 }}>Listed assets</h2>
        <div className="row" style={{ gap: 12, alignItems: "center" }}>
          <span className="sub">
            {source === "indexer"
              ? "Read from the Plimsoll indexer"
              : source === "chain"
                ? `Read directly from the coverage ledger on ${config.networkName}`
                : null}
          </span>
          <RefreshControls
            interval={intervalValue}
            onChange={setIntervalValue}
            onRefresh={refresh}
          />
        </div>
      </div>

      {offline || usingSnapshot ? (
        <p className="notice notice-warn mt" role="status" data-testid="offline-dashboard-notice">
          {offline ? "Offline." : "Showing saved data."}
          {snapshotAt ? ` Last updated ${new Date(snapshotAt).toLocaleString()}.` : ""}
          {usingSnapshot ? " Live data could not be loaded." : ""}
        </p>
      ) : null}

      {assets !== null ? (
        <div className="mt" style={{ maxWidth: 480 }}>
          <label htmlFor="asset-search" className="sr-only">
            Search assets
          </label>
          <input
            id="asset-search"
            type="search"
            className="search-input"
            placeholder="Search by code, issuer or organisation…"
            value={query}
            onChange={(e) => handleSearch(e.target.value)}
            aria-label="Search assets by code, issuer or organisation"
          />
        </div>
      ) : null}

      {source === "chain" ? <ChainFallbackNotice /> : null}

      <section className="card compare-bar mt" aria-label="Compare assets">
        <div>
          <strong aria-live="polite">
            {selected.length} of {MAX_COMPARE} selected
          </strong>
          <div className="sub">
            Pick up to five assets to plot their coverage histories on one chart.
          </div>
        </div>
        <div className="row">
          {selected.length > 0 ? (
            <Link className="button" href={comparisonHref(selected)}>
              Compare selected
            </Link>
          ) : (
            <button type="button" disabled aria-describedby="compare-bar-hint">
              Compare selected
            </button>
          )}
          <button
            type="button"
            className="secondary"
            onClick={() => applySelection([])}
            disabled={selected.length === 0}
          >
            Clear all
          </button>
        </div>
        <span id="compare-bar-hint" className="sr-only">
          Select at least one asset with the Compare checkboxes on the cards below.
        </span>
      </section>

      <TierFilter tier={tier} setTier={setTier} />

      {error ? (
        <p className="notice notice-bad mt" role="alert">
          Could not load assets: {error}
        </p>
      ) : null}

      {filtered && filtered.length > 80 ? (
        <div className="mt">
          <p id="asset-list-help" className="sr-only">
            Scroll this list to browse all assets. Keyboard focus makes every result available for
            sequential navigation.
          </p>
          <VirtualizedAssetGrid
            count={filtered.length}
            label={`Listed assets, ${filtered.length} results`}
            instructionsId="asset-list-help"
            renderItem={(index) => {
              const a = filtered[index]!;
              return (
                <AssetCard
                  asset={a}
                  now={now}
                  selection={{
                    checked: selected.includes(a.sac),
                    disabled: full && !selected.includes(a.sac),
                    onToggle: () => toggle(a.sac),
                  }}
                />
              );
            }}
          />
        </div>
      ) : (
        <div className="grid mt" aria-busy={assets === null}>
          {assets === null && !error
            ? [0, 1].map((i) => (
                <div className="card" key={i} style={{ display: "grid", gap: 12 }}>
                  <Skeleton height={26} width="40%" />
                  <Skeleton height={36} width="55%" />
                  <Skeleton height={14} />
                  <Skeleton height={14} width="70%" />
                </div>
              ))
            : filtered?.map((a) => (
                <AssetCard
                  key={a.sac}
                  asset={a}
                  now={now}
                  selection={{
                    checked: selected.includes(a.sac),
                    disabled: full && !selected.includes(a.sac),
                    onToggle: () => toggle(a.sac),
                  }}
                />
              ))}
        </div>
      )}

      {filtered && filtered.length === 0 && debouncedQuery.trim() ? (
        <p className="notice notice-info mt">No assets match &ldquo;{debouncedQuery}&rdquo;.</p>
      ) : null}

      {assets && filtered!.length === 0 && !debouncedQuery.trim() ? (
        tier ? (
          <p className="notice notice-info mt">
            No assets match this filter.{" "}
            <button type="button" onClick={() => setTier(null)} className="button secondary">
              Clear filter
            </button>
          </p>
        ) : (
          <p className="notice notice-info mt">
            No assets listed yet. <Link href="/list/">List the first one</Link>.
          </p>
        )
      ) : null}

      <h2>How a reading is made</h2>
      <ol className="steps">
        <li className="card">
          <h3>Supply from the ledger</h3>
          <p className="sub">
            The indexer sums every holding of the asset: trustlines, claimable balances, liquidity
            pools and contract balances. It posts the total on-chain with a hash of the breakdown.
          </p>
        </li>
        <li className="card">
          <h3>Reserves from a signer</h3>
          <p className="sub">
            The issuer&apos;s own account, a registered auditor, or a registered transcriber posts
            the reserve figure with a hash of the source document. The signer decides the tier.
          </p>
        </li>
        <li className="card">
          <h3>One call to check</h3>
          <p className="sub">
            <code>is_covered(asset, min_bps, max_age, min_tier)</code> answers yes or no for any
            contract. <Link href="/integrate/">See the integration guide</Link>.
          </p>
        </li>
      </ol>
    </>
  );
}
