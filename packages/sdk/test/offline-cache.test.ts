import { describe, expect, it, vi } from "vitest";
import {
  IndexedDbStore,
  MemoryStore,
  OfflineCoverageCache,
  Tier,
  type Coverage,
  type PlimsollContracts,
} from "../src/index";

const coverage: Coverage = {
  bps: 10_200,
  supply: 10_000n,
  reserves: 10_200n,
  tier: Tier.IssuerSigned,
  supplyLedger: 5,
  supplyTimestamp: 100,
  reportAsOf: 90,
};

const contractsWith = (
  coverageFn: PlimsollContracts["coverage"],
): Pick<PlimsollContracts, "coverage"> => ({
  coverage: coverageFn,
});

describe("MemoryStore", () => {
  it("stores, reads, deletes and clears records", async () => {
    const store = new MemoryStore();
    const record = { value: coverage, savedAt: 123 };
    await store.set("k", record);
    await expect(store.get<Coverage>("k")).resolves.toEqual(record);
    await store.delete("k");
    await expect(store.get<Coverage>("k")).resolves.toBeNull();
    await store.set("a", record);
    await store.set("b", record);
    await store.clear();
    await expect(store.get("a")).resolves.toBeNull();
  });
});

describe("IndexedDbStore without IndexedDB", () => {
  it("treats storage as absent instead of throwing", async () => {
    expect(typeof IndexedDbStore.isAvailable()).toBe("boolean");
    const store = new IndexedDbStore({ indexedDB: undefined });
    await expect(store.get("k")).resolves.toBeNull();
    await expect(store.set("k", { value: 1, savedAt: 1 })).resolves.toBeUndefined();
    await expect(store.delete("k")).resolves.toBeUndefined();
    await expect(store.clear()).resolves.toBeUndefined();
  });
});

describe("OfflineCoverageCache", () => {
  it("stores a live reading and returns it with fromCache false", async () => {
    const store = new MemoryStore();
    const cache = new OfflineCoverageCache(contractsWith(vi.fn(async () => coverage)), {
      storage: store,
      now: () => 1_000,
    });
    const result = await cache.coverage("CSAC", Tier.IssuerSigned);
    expect(result).toEqual({ coverage, fromCache: false, savedAt: 1_000 });
    await expect(cache.cached("CSAC", Tier.IssuerSigned)).resolves.toEqual({
      value: coverage,
      savedAt: 1_000,
    });
  });

  it("serves the last known reading when the live read fails", async () => {
    const store = new MemoryStore();
    const live = vi
      .fn<PlimsollContracts["coverage"]>()
      .mockResolvedValueOnce(coverage)
      .mockRejectedValueOnce(new Error("offline"));
    const cache = new OfflineCoverageCache(contractsWith(live), {
      storage: store,
      now: () => 2_000,
    });
    await cache.coverage("CSAC");
    const offline = await cache.coverage("CSAC");
    expect(offline).toEqual({ coverage, fromCache: true, savedAt: 2_000 });
    expect(live).toHaveBeenCalledTimes(2);
  });

  it("rethrows the live error when nothing is cached", async () => {
    const cache = new OfflineCoverageCache(
      contractsWith(
        vi.fn(async () => {
          throw new Error("offline");
        }),
      ),
      { storage: new MemoryStore() },
    );
    await expect(cache.coverage("CMISSING")).rejects.toThrow("offline");
  });

  it("keeps separate cache entries per asset and tier", async () => {
    const store = new MemoryStore();
    const live = vi
      .fn<PlimsollContracts["coverage"]>()
      .mockResolvedValueOnce(coverage)
      .mockRejectedValue(new Error("offline"));
    const cache = new OfflineCoverageCache(contractsWith(live), { storage: store });
    await cache.coverage("CSAC", Tier.Transcribed);
    await expect(cache.coverage("CSAC", Tier.AuditorSigned)).rejects.toThrow("offline");
    await expect(cache.coverage("CSAC", Tier.Transcribed)).resolves.toMatchObject({
      coverage,
      fromCache: true,
    });
  });

  it("does not cache a null reading", async () => {
    const store = new MemoryStore();
    const cache = new OfflineCoverageCache(contractsWith(vi.fn(async () => null)), {
      storage: store,
    });
    await expect(cache.coverage("CSAC")).resolves.toEqual({
      coverage: null,
      fromCache: false,
      savedAt: null,
    });
    await expect(cache.cached("CSAC")).resolves.toBeNull();
  });

  it("ignores cache write failures for a live reading", async () => {
    const failingStore = {
      get: vi.fn(async () => null),
      set: vi.fn(async () => {
        throw new Error("quota");
      }),
      delete: vi.fn(async () => {}),
      clear: vi.fn(async () => {}),
    };
    const cache = new OfflineCoverageCache(contractsWith(vi.fn(async () => coverage)), {
      storage: failingStore,
      now: () => 5,
    });
    await expect(cache.coverage("CSAC")).resolves.toEqual({
      coverage,
      fromCache: false,
      savedAt: 5,
    });
  });

  it("supports delete and clear", async () => {
    const store = new MemoryStore();
    const cache = new OfflineCoverageCache(contractsWith(vi.fn(async () => coverage)), {
      storage: store,
    });
    await cache.coverage("CSAC");
    await cache.delete("CSAC");
    await expect(cache.cached("CSAC")).resolves.toBeNull();
    await cache.coverage("CSAC");
    await cache.clear();
    await expect(cache.cached("CSAC")).resolves.toBeNull();
  });
});
