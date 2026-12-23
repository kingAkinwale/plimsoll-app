import { TESTNET } from "./networks";

export interface EndpointHealth {
  ok: boolean;
  latencyMs: number;
}

/**
 * Quality of a connection, judged purely on measured round-trip latency.
 * Thresholds are conservative defaults for a public Soroban RPC: under 100 ms
 * is excellent, under 300 ms is good, under 800 ms is fair, and anything
 * slower (or a failing endpoint) is poor or unavailable.
 */
export type ConnectionQuality = "excellent" | "good" | "fair" | "poor" | "unavailable";

const EXCELLENT_MS = 100;
const GOOD_MS = 300;
const FAIR_MS = 800;

/** Classify a single probed endpoint into a connection quality band. */
export function connectionQuality(health: EndpointHealth): ConnectionQuality {
  if (!health.ok) return "unavailable";
  if (health.latencyMs < EXCELLENT_MS) return "excellent";
  if (health.latencyMs < GOOD_MS) return "good";
  if (health.latencyMs < FAIR_MS) return "fair";
  return "poor";
}

/**
 * Human-readable label for a connection quality band, suitable for a status
 * indicator or tooltip.
 */
export function connectionQualityLabel(quality: ConnectionQuality): string {
  switch (quality) {
    case "excellent":
      return "Excellent";
    case "good":
      return "Good";
    case "fair":
      return "Fair";
    case "poor":
      return "Poor";
    case "unavailable":
      return "Unavailable";
  }
}

export interface HealthCheckResult {
  indexer: EndpointHealth;
  rpc: EndpointHealth;
}

/**
 * The connection quality of the Soroban RPC endpoint from a health check
 * result, so a UI can show a per-endpoint indicator without re-probing.
 */
export function rpcConnectionQuality(result: HealthCheckResult): ConnectionQuality {
  return connectionQuality(result.rpc);
}

export interface HealthCheckOptions {
  /** Base URL of the Plimsoll indexer (optional). */
  indexerUrl?: string;
  /** Soroban RPC URL (defaults to `TESTNET.rpcUrl`). */
  rpcUrl?: string;
  /** Custom fetch implementation (defaults to global `fetch`). */
  fetchFn?: typeof fetch;
}

async function probeEndpoint(fn: () => Promise<boolean>): Promise<EndpointHealth> {
  const start = performance.now();
  try {
    const ok = await fn();
    return { ok, latencyMs: Math.round(performance.now() - start) };
  } catch {
    return { ok: false, latencyMs: Math.round(performance.now() - start) };
  }
}

/**
 * Check health and measure latency (via `performance.now()`) for both the
 * indexer and Soroban RPC endpoints.
 */
export async function healthCheck(options: HealthCheckOptions = {}): Promise<HealthCheckResult> {
  const { indexerUrl, rpcUrl = TESTNET.rpcUrl, fetchFn = fetch } = options;

  const [indexer, rpc] = await Promise.all([
    probeEndpoint(async () => {
      if (!indexerUrl) return false;
      const res = await fetchFn(`${indexerUrl.replace(/\/$/, "")}/healthz`);
      return res.ok;
    }),
    probeEndpoint(async () => {
      const res = await fetchFn(rpcUrl, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getHealth" }),
      });
      if (!res.ok) return false;
      const json = (await res.json()) as { result?: { status?: string } };
      return json.result?.status === "healthy";
    }),
  ]);

  return { indexer, rpc };
}
