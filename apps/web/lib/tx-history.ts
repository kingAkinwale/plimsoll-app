import { config } from "./config";
import { logger } from "./logger";

/**
 * Transaction history for an account, from Horizon.
 *
 * Uses Horizon's /accounts/{address}/transactions endpoint to fetch
 * transactions that involved the given account. Results are normalised
 * for the UI.
 */

export interface TxHistoryEntry {
  hash: string;
  status: "SUCCESS" | "ERROR" | "PENDING";
  type: string;
  _links: {
    self: { href: string };
    account: { href: string };
  };
  createdAt: string;
  paging_token: string;
}

interface HorizonTxPage {
  _embedded: {
    records: TxHistoryEntry[];
  };
  _links: {
    next: { href: string } | null;
    prev: { href: string } | null;
  };
}

/**
 * Fetch transaction history for an account from Horizon.
 *
 * Returns the most recent transactions, newest first. Limited to the
 * configured page size to keep the response manageable.
 *
 * Returns null when Horizon is not configured for this network.
 */
export async function getAccountTxHistory(
  address: string,
  limit = 50,
): Promise<TxHistoryEntry[] | null> {
  const horizonUrl = config.network.horizonUrl;
  if (!horizonUrl) {
    logger.warn("Horizon not configured; cannot fetch tx history");
    return null;
  }

  try {
    const url = new URL(`${horizonUrl.replace(/\/+$/, "")}/accounts/${address}/transactions`);
    url.searchParams.set("limit", String(limit));
    url.searchParams.set("order", "desc");

    const response = await fetch(url.toString(), {
      headers: { Accept: "application/json" },
    });

    if (!response.ok) {
      throw new Error(`Horizon returned ${response.status}`);
    }

    const page: HorizonTxPage = await response.json();
    return page._embedded.records;
  } catch (err) {
    logger.warn(`Could not fetch tx history for ${address}`, err);
    throw err;
  }
}

/**
 * Format a transaction timestamp for display.
 */
export function formatTxTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";

  const now = new Date();
  const diffMs = now.getTime() - date.getTime();
  const diffSecs = Math.floor(diffMs / 1000);
  const diffMins = Math.floor(diffSecs / 60);
  const diffHours = Math.floor(diffMins / 60);
  const diffDays = Math.floor(diffHours / 24);

  if (diffSecs < 60) return "just now";
  if (diffMins < 60) return `${diffMins}m ago`;
  if (diffHours < 24) return `${diffHours}h ago`;
  if (diffDays < 7) return `${diffDays}d ago`;

  return date.toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

/**
 * Format a transaction hash for display (truncated with full hash in title).
 */
export function formatTxHash(hash: string): string {
  if (hash.length <= 16) return hash;
  return `${hash.slice(0, 8)}…${hash.slice(-8)}`;
}
