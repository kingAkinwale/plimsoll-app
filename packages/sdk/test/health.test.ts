import { describe, expect, it, vi } from "vitest";
import {
  connectionQuality,
  healthCheck,
  rpcConnectionQuality,
  type HealthCheckResult,
} from "../src/health";

describe("healthCheck", () => {
  it("returns structured ok and latencyMs for indexer and rpc", async () => {
    const fetchFn = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/healthz")) {
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }
      return new Response(
        JSON.stringify({ jsonrpc: "2.0", id: 1, result: { status: "healthy" } }),
        {
          status: 200,
        },
      );
    }) as unknown as typeof fetch;

    const result: HealthCheckResult = await healthCheck({
      indexerUrl: "https://indexer.example.com",
      rpcUrl: "https://rpc.example.com",
      fetchFn,
    });

    expect(result.indexer.ok).toBe(true);
    expect(typeof result.indexer.latencyMs).toBe("number");
    expect(result.indexer.latencyMs).toBeGreaterThanOrEqual(0);

    expect(result.rpc.ok).toBe(true);
    expect(typeof result.rpc.latencyMs).toBe("number");
    expect(result.rpc.latencyMs).toBeGreaterThanOrEqual(0);
  });

  it("handles failing endpoints gracefully", async () => {
    const fetchFn = vi.fn(async () => {
      throw new Error("network down");
    }) as unknown as typeof fetch;

    const result = await healthCheck({
      indexerUrl: "https://indexer.example.com",
      rpcUrl: "https://rpc.example.com",
      fetchFn,
    });

    expect(result.indexer.ok).toBe(false);
    expect(result.rpc.ok).toBe(false);
  });
});

describe("connectionQuality", () => {
  it.each([
    [{ ok: true, latencyMs: 10 }, "excellent"],
    [{ ok: true, latencyMs: 99 }, "excellent"],
    [{ ok: true, latencyMs: 100 }, "good"],
    [{ ok: true, latencyMs: 299 }, "good"],
    [{ ok: true, latencyMs: 300 }, "fair"],
    [{ ok: true, latencyMs: 799 }, "fair"],
    [{ ok: true, latencyMs: 800 }, "poor"],
    [{ ok: true, latencyMs: 5000 }, "poor"],
    [{ ok: false, latencyMs: 0 }, "unavailable"],
    [{ ok: false, latencyMs: 50 }, "unavailable"],
  ])("classifies %o as %s", (health, expected) => {
    expect(connectionQuality(health as never)).toBe(expected);
  });
});

describe("rpcConnectionQuality", () => {
  it("reports the quality of the rpc endpoint from a health check result", () => {
    const result: HealthCheckResult = {
      indexer: { ok: true, latencyMs: 10 },
      rpc: { ok: true, latencyMs: 450 },
    };
    expect(rpcConnectionQuality(result)).toBe("fair");
  });

  it("reports unavailable when the rpc endpoint failed", () => {
    const result: HealthCheckResult = {
      indexer: { ok: true, latencyMs: 10 },
      rpc: { ok: false, latencyMs: 0 },
    };
    expect(rpcConnectionQuality(result)).toBe("unavailable");
  });
});
