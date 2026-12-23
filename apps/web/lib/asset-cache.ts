import type { AssetView } from "./data";

const KEY = "plimsoll:asset-dashboard:v1";

type StoredReport = {
  tier: number;
  amount: string;
  asOf: number;
  postedAt: number;
  reporter: string;
  docHash: string;
  docUri: string;
  txHash?: string;
  origin: "event" | "chain";
};

type Stored = {
  savedAt: number;
  assets: Array<
    Omit<AssetView, "supply" | "reports" | "coverage"> & {
      supply: (Omit<NonNullable<AssetView["supply"]>, "amount"> & { amount: string }) | null;
      reports: StoredReport[];
      coverage:
        | (Omit<NonNullable<AssetView["coverage"]>, "supply" | "reserves"> & {
            supply: string;
            reserves: string;
          })
        | null;
    }
  >;
};

function storage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function saveAssetSnapshot(assets: AssetView[]): void {
  const store = storage();
  if (!store) return;
  try {
    const payload: Stored = {
      savedAt: Date.now(),
      assets: assets.map((a) => ({
        ...a,
        supply: a.supply ? { ...a.supply, amount: a.supply.amount.toString() } : null,
        reports: Object.values(a.reports)
          .filter((r): r is NonNullable<typeof r> => r !== undefined)
          .map((r) => ({ ...r, amount: r.amount.toString() })),
        coverage: a.coverage
          ? {
              ...a.coverage,
              supply: a.coverage.supply.toString(),
              reserves: a.coverage.reserves.toString(),
            }
          : null,
      })),
    };
    store.setItem(KEY, JSON.stringify(payload));
  } catch {
    // Storage unavailable or full: ignore.
  }
}

export function readAssetSnapshot(): { assets: AssetView[]; savedAt: number } | null {
  const store = storage();
  if (!store) return null;
  try {
    const raw = store.getItem(KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Stored;
    if (!parsed || !Array.isArray(parsed.assets)) return null;
    return {
      savedAt: typeof parsed.savedAt === "number" ? parsed.savedAt : 0,
      assets: parsed.assets.map((a) => {
        const reports: AssetView["reports"] = {};
        for (const r of a.reports ?? []) {
          const tier = r.tier as 1 | 2 | 3;
          reports[tier] = {
            ...r,
            tier,
            amount: BigInt(r.amount),
          } as NonNullable<AssetView["reports"][1 | 2 | 3]>;
        }
        return {
          ...a,
          supply: a.supply ? { ...a.supply, amount: BigInt(a.supply.amount) } : null,
          reports,
          coverage: a.coverage
            ? {
                ...a.coverage,
                supply: BigInt(a.coverage.supply),
                reserves: BigInt(a.coverage.reserves),
              }
            : null,
        } as AssetView;
      }),
    };
  } catch {
    return null;
  }
}

export function clearAssetSnapshot(): void {
  const store = storage();
  if (!store) return;
  try {
    store.removeItem(KEY);
  } catch {
    // ignore
  }
}
