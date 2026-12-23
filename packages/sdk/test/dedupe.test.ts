import { nativeToScVal, rpc, xdr } from "@stellar/stellar-sdk";
import { describe, expect, it, vi } from "vitest";
import {
  IndexerClient,
  PlimsollContracts,
  RequestDeduplicator,
  RpcCache,
  TESTNET,
  Tier,
} from "../src/index";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

describe("RequestDeduplicator", () => {
  it("merges concurrent calls with the same key", async () => {
    const dedupe = new RequestDeduplicator();
    let resolve!: (v: string) => void;
    const fn = vi.fn(
      () =>
        new Promise<string>((r) => {
          resolve = r;
        }),
    );
    const a = dedupe.run("k", fn);
    const b = dedupe.run("k", fn);
    expect(fn).toHaveBeenCalledOnce();
    expect(dedupe.size).toBe(1);
    resolve("value");
    await expect(Promise.all([a, b])).resolves.toEqual(["value", "value"]);
    expect(dedupe.size).toBe(0);
  });

  it("keeps different keys separate", async () => {
    const dedupe = new RequestDeduplicator();
    const fn = vi.fn(async (v: string) => v);
    await expect(
      Promise.all([dedupe.run("a", () => fn("a")), dedupe.run("b", () => fn("b"))]),
    ).resolves.toEqual(["a", "b"]);
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it("propagates rejection to all waiters and allows a retry", async () => {
    const dedupe = new RequestDeduplicator();
    const fail = vi.fn(async () => {
      throw new Error("boom");
    });
    const a = dedupe.run("k", fail);
    const b = dedupe.run("k", fail);
    await expect(a).rejects.toThrow("boom");
    await expect(b).rejects.toThrow("boom");
    expect(fail).toHaveBeenCalledOnce();
    expect(dedupe.size).toBe(0);
    const next = vi.fn(async () => "ok");
    await expect(dedupe.run("k", next)).resolves.toBe("ok");
    expect(next).toHaveBeenCalledOnce();
  });
});

describe("IndexerClient request deduplication", () => {
  it("merges concurrent identical GET requests into one fetch", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    const f = vi.fn(async () => {
      await gate;
      return json({
        sac: "CAAA",
        code: "A",
        issuer: "G",
        listed_ledger: 1,
        listed_at: "",
        toml: null,
        supply: null,
        reports: {},
        coverage: null,
      });
    });
    const c = new IndexerClient("http://x", f as unknown as typeof fetch);
    const p1 = c.getAsset("CAAA");
    const p2 = c.getAsset("CAAA");
    release();
    const [a, b] = await Promise.all([p1, p2]);
    expect(f).toHaveBeenCalledOnce();
    expect(a.sac).toBe("CAAA");
    expect(b.sac).toBe("CAAA");
  });

  it("does not merge different query paths", async () => {
    const f = vi.fn(async (url: unknown) =>
      json(
        url === "http://x/v1/network"
          ? {
              network_passphrase: "p",
              rpc_url: "r",
              horizon_url: "h",
              coverage_ledger_id: "c",
              reporter_registry_id: "r",
            }
          : { status: "ok" },
      ),
    );
    const c = new IndexerClient("http://x", f as unknown as typeof fetch);
    await Promise.all([c.network(), c.health()]);
    expect(f).toHaveBeenCalledTimes(2);
  });

  it("does not share a caller-aborted request with another caller", async () => {
    const f = vi.fn(async (_url: unknown, init?: RequestInit) => {
      if (init?.signal?.aborted) throw new DOMException("aborted", "AbortError");
      return json({ status: "ok" });
    });
    const c = new IndexerClient("http://x", f as unknown as typeof fetch);
    const ctl = new AbortController();
    ctl.abort();
    const aborted = c.health({ signal: ctl.signal });
    const live = c.health();
    await expect(aborted).rejects.toMatchObject({ name: "IndexerAbortError" });
    await expect(live).resolves.toEqual({ status: "ok" });
  });
});

describe("RpcCache request deduplication", () => {
  it("merges concurrent misses for the same key", async () => {
    let release!: (v: string) => void;
    const cache = new RpcCache({ maxAge: 10_000 });
    const fetch = vi.fn(
      () =>
        new Promise<string>((r) => {
          release = r;
        }),
    );
    const a = cache.get("k", fetch);
    const b = cache.get("k", fetch);
    expect(fetch).toHaveBeenCalledOnce();
    release("v");
    await expect(Promise.all([a, b])).resolves.toEqual(["v", "v"]);
  });
});

describe("PlimsollContracts read deduplication", () => {
  it("simulates concurrent identical contract reads once", async () => {
    const config = { ...TESTNET, rpcUrl: "http://127.0.0.1:9" };
    const sac = TESTNET.assets.PUSD!.sac;
    const client = new PlimsollContracts(config);
    let release!: (v: rpc.Api.SimulateTransactionResponse) => void;
    const sim = vi.spyOn(client.server, "simulateTransaction").mockReturnValue(
      new Promise((r) => {
        release = r;
      }),
    );
    const p1 = client.coverage(sac, Tier.Transcribed);
    const p2 = client.coverage(sac, Tier.Transcribed);
    const response = {
      _parsed: true,
      id: "1",
      latestLedger: 1,
      events: [],
      transactionData: {},
      minResourceFee: "100",
      result: {
        auth: [],
        retval: nativeToScVal(
          {
            bps: 10_000,
            supply: 10n,
            reserves: 10n,
            tier: 1,
            supply_ledger: 1,
            supply_timestamp: 1n,
            report_as_of: 1n,
          },
          {
            type: {
              bps: ["symbol", "u32"],
              supply: ["symbol", "i128"],
              reserves: ["symbol", "i128"],
              tier: ["symbol", "u32"],
              supply_ledger: ["symbol", "u32"],
              supply_timestamp: ["symbol", "u64"],
              report_as_of: ["symbol", "u64"],
            },
          },
        ),
      },
    } as unknown as rpc.Api.SimulateTransactionResponse;
    release(response);
    const [a, b] = await Promise.all([p1, p2]);
    expect(sim).toHaveBeenCalledOnce();
    expect(a).toEqual(b);
    expect(a?.bps).toBe(10_000);
  });

  it("does not deduplicate different tiers", async () => {
    const config = { ...TESTNET, rpcUrl: "http://127.0.0.1:9" };
    const sac = TESTNET.assets.PUSD!.sac;
    const client = new PlimsollContracts(config);
    const sim = vi.spyOn(client.server, "simulateTransaction").mockResolvedValue({
      _parsed: true,
      id: "1",
      latestLedger: 1,
      events: [],
      transactionData: {},
      minResourceFee: "100",
    } as unknown as rpc.Api.SimulateTransactionResponse);
    await Promise.all([
      client.coverage(sac, Tier.Transcribed),
      client.coverage(sac, Tier.AuditorSigned),
    ]);
    expect(sim).toHaveBeenCalledTimes(2);
  });
});

// Keep xdr referenced for type-only imports used in TS strict mode.
void xdr;
