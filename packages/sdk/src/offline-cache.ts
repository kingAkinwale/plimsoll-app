/**
 * Offline cache for last-known coverage readings, backed by IndexedDB in the
 * browser. When a live coverage read fails (for example while offline), the
 * last stored reading is returned with `fromCache: true`.
 */

import type { PlimsollContracts } from "./contract";
import { Tier, type Coverage } from "./types";

/** Default IndexedDB database and object-store names. */
export const DEFAULT_OFFLINE_DB_NAME = "plimsoll-sdk";
export const DEFAULT_OFFLINE_STORE_NAME = "coverage";

/** A cached value with the time (epoch milliseconds) it was saved. */
export interface CacheRecord<T> {
  value: T;
  savedAt: number;
}

/** Key/value storage used by {@link OfflineCoverageCache}. */
export interface OfflineStore {
  get<T>(key: string): Promise<CacheRecord<T> | null>;
  set<T>(key: string, record: CacheRecord<T>): Promise<void>;
  delete(key: string): Promise<void>;
  clear(): Promise<void>;
}

export interface IndexedDbStoreOptions {
  dbName?: string;
  storeName?: string;
  /** Override `globalThis.indexedDB` (for tests or non-browser hosts). */
  indexedDB?: IDBFactory;
}

/** In-memory {@link OfflineStore}, useful where IndexedDB is not available. */
export class MemoryStore implements OfflineStore {
  private readonly records = new Map<string, CacheRecord<unknown>>();

  async get<T>(key: string): Promise<CacheRecord<T> | null> {
    const record = this.records.get(key);
    return record ? (record as CacheRecord<T>) : null;
  }

  async set<T>(key: string, record: CacheRecord<T>): Promise<void> {
    this.records.set(key, record as CacheRecord<unknown>);
  }

  async delete(key: string): Promise<void> {
    this.records.delete(key);
  }

  async clear(): Promise<void> {
    this.records.clear();
  }
}

/** An {@link OfflineStore} backed by one IndexedDB object store. */
export class IndexedDbStore implements OfflineStore {
  private readonly dbName: string;
  private readonly storeName: string;
  private readonly factory: IDBFactory | undefined;
  private dbPromise: Promise<IDBDatabase | null> | undefined;

  constructor(options: IndexedDbStoreOptions = {}) {
    this.dbName = options.dbName ?? DEFAULT_OFFLINE_DB_NAME;
    this.storeName = options.storeName ?? DEFAULT_OFFLINE_STORE_NAME;
    this.factory =
      options.indexedDB ??
      (typeof globalThis.indexedDB !== "undefined" ? globalThis.indexedDB : undefined);
  }

  /** True when this environment provides `indexedDB`. */
  static isAvailable(): boolean {
    return typeof globalThis.indexedDB !== "undefined";
  }

  private open(): Promise<IDBDatabase | null> {
    if (!this.factory) return Promise.resolve(null);
    if (!this.dbPromise) {
      const factory = this.factory;
      this.dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
        const request = factory.open(this.dbName, 1);
        request.onupgradeneeded = () => {
          const db = request.result;
          if (!db.objectStoreNames.contains(this.storeName)) {
            db.createObjectStore(this.storeName);
          }
        };
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error ?? new Error("Could not open IndexedDB"));
      });
      this.dbPromise.catch(() => {
        this.dbPromise = undefined;
      });
    }
    return this.dbPromise;
  }

  private async request<T>(
    mode: IDBTransactionMode,
    run: (store: IDBObjectStore) => IDBRequest<T>,
  ): Promise<T> {
    const db = await this.open();
    if (!db) throw new Error("IndexedDB is not available");
    return new Promise<T>((resolve, reject) => {
      const tx = db.transaction(this.storeName, mode);
      const req = run(tx.objectStore(this.storeName));
      req.onerror = () => reject(req.error ?? new Error("IndexedDB request failed"));
      tx.oncomplete = () => resolve(req.result);
      tx.onerror = () => reject(tx.error ?? req.error ?? new Error("IndexedDB transaction failed"));
      tx.onabort = () => reject(tx.error ?? new Error("IndexedDB transaction aborted"));
    });
  }

  async get<T>(key: string): Promise<CacheRecord<T> | null> {
    if (!this.factory) return null;
    const record = await this.request<CacheRecord<T> | undefined>("readonly", (store) =>
      store.get(key),
    );
    return record ?? null;
  }

  async set<T>(key: string, record: CacheRecord<T>): Promise<void> {
    if (!this.factory) return;
    await this.request("readwrite", (store) => store.put(record, key));
  }

  async delete(key: string): Promise<void> {
    if (!this.factory) return;
    await this.request("readwrite", (store) => store.delete(key));
  }

  async clear(): Promise<void> {
    if (!this.factory) return;
    await this.request("readwrite", (store) => store.clear());
  }
}

export interface OfflineCoverageCacheOptions {
  /** Storage backend; defaults to {@link IndexedDbStore}. */
  storage?: OfflineStore;
  dbName?: string;
  storeName?: string;
  indexedDB?: IDBFactory;
  /** Prefix for stored keys. Default: `"plimsoll"`. */
  keyPrefix?: string;
  /** Clock for `savedAt`; defaults to `Date.now`. */
  now?: () => number;
}

/** Result of an offline-aware coverage read. */
export interface CoverageReadResult {
  coverage: Coverage | null;
  /** True when `coverage` came from the cache because the live read failed. */
  fromCache: boolean;
  /** When the reading was stored (epoch milliseconds), or null if not cached. */
  savedAt: number | null;
}

/**
 * Wraps {@link PlimsollContracts.coverage} with a last-known-value cache.
 *
 * A successful live read is written to the cache. If the live read throws
 * (network down, RPC unreachable), the last cached reading for the same asset
 * and tier is returned with `fromCache: true`. If there is no cached reading,
 * the original error is rethrown. Cache write failures never fail a live read.
 */
export class OfflineCoverageCache {
  private readonly storage: OfflineStore;
  private readonly keyPrefix: string;
  private readonly now: () => number;

  constructor(
    private readonly contracts: Pick<PlimsollContracts, "coverage">,
    options: OfflineCoverageCacheOptions = {},
  ) {
    if (options.storage) {
      this.storage = options.storage;
    } else {
      const dbOptions: IndexedDbStoreOptions = {};
      if (options.dbName !== undefined) dbOptions.dbName = options.dbName;
      if (options.storeName !== undefined) dbOptions.storeName = options.storeName;
      if (options.indexedDB !== undefined) dbOptions.indexedDB = options.indexedDB;
      this.storage = new IndexedDbStore(dbOptions);
    }
    this.keyPrefix = options.keyPrefix ?? "plimsoll";
    this.now = options.now ?? Date.now;
  }

  private key(sac: string, minTier: Tier): string {
    return `${this.keyPrefix}:coverage:${sac}:${minTier}`;
  }

  /**
   * Read coverage from the contracts, storing it for offline use. On a live
   * failure, serve the last cached reading for that asset and tier.
   */
  async coverage(sac: string, minTier: Tier = Tier.Transcribed): Promise<CoverageReadResult> {
    try {
      const live = await this.contracts.coverage(sac, minTier);
      if (live !== null) {
        const savedAt = this.now();
        await this.storage.set(this.key(sac, minTier), { value: live, savedAt }).catch(() => {
          // A cache write failure must not hide a live reading.
        });
        return { coverage: live, fromCache: false, savedAt };
      }
      return { coverage: null, fromCache: false, savedAt: null };
    } catch (err) {
      let record: CacheRecord<Coverage> | null = null;
      try {
        record = await this.storage.get<Coverage>(this.key(sac, minTier));
      } catch {
        record = null;
      }
      if (record) {
        return { coverage: record.value, fromCache: true, savedAt: record.savedAt };
      }
      throw err;
    }
  }

  /** Alias for {@link coverage}. */
  getCoverage(sac: string, minTier: Tier = Tier.Transcribed): Promise<CoverageReadResult> {
    return this.coverage(sac, minTier);
  }

  /** Read the stored reading without touching the network. */
  async cached(
    sac: string,
    minTier: Tier = Tier.Transcribed,
  ): Promise<CacheRecord<Coverage> | null> {
    try {
      return await this.storage.get<Coverage>(this.key(sac, minTier));
    } catch {
      return null;
    }
  }

  /** Forget the stored reading for one asset and tier. */
  async delete(sac: string, minTier: Tier = Tier.Transcribed): Promise<void> {
    try {
      await this.storage.delete(this.key(sac, minTier));
    } catch {
      // Cache cleanup is best-effort.
    }
  }

  /** Forget every stored reading. */
  async clear(): Promise<void> {
    try {
      await this.storage.clear();
    } catch {
      // Cache cleanup is best-effort.
    }
  }
}
