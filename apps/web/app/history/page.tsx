"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  formatTxHash,
  formatTxTime,
  getAccountTxHistory,
  type TxHistoryEntry,
} from "@/lib/tx-history";
import { Breadcrumb } from "@/components/Breadcrumb";
import { CopyButton, Skeleton } from "@/components/ui";
import { connectWallet, connectedWalletAddress } from "@/lib/wallet";
import { EXTERNAL_REL, config, explorer } from "@/lib/config";

export default function HistoryPage() {
  const [address, setAddress] = useState<string | null>(connectedWalletAddress());
  const [txs, setTxs] = useState<TxHistoryEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const refreshRef = useRef<(() => void) | null>(null);

  const fetchTxs = useCallback(async () => {
    const addr = connectedWalletAddress();
    if (!addr) {
      setTxs(null);
      return;
    }

    setLoading(true);
    setError(null);

    try {
      const entries = await getAccountTxHistory(addr, 50);
      if (entries === null) {
        setError("Horizon is not configured for this network.");
        return;
      }
      setTxs(entries);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load transaction history");
      setTxs([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchTxs();
    refreshRef.current = fetchTxs;
  }, []);

  const handleConnect = async () => {
    setConnecting(true);
    try {
      const addr = await connectWallet();
      setAddress(addr);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Connection failed");
    } finally {
      setConnecting(false);
    }
  };

  const handleRefresh = () => {
    refreshRef.current?.();
  };

  return (
    <>
      <Breadcrumb items={[{ label: "Home", href: "/" }, { label: "Transaction history" }]} />

      <div className="spread">
        <div>
          <div className="eyebrow">Wallet activity</div>
          <h1 style={{ margin: 0 }}>Transaction history</h1>
        </div>
      </div>

      <p className="sub" style={{ maxWidth: 680 }}>
        All transactions your connected wallet has submitted on {config.networkName}. Connect a
        wallet to see your activity.
      </p>

      {!address ? (
        <section className="card mt" aria-labelledby="connect-heading">
          <h2 id="connect-heading" className="sr-only">
            Connect a wallet
          </h2>
          <p className="sub">
            Connect a Stellar wallet (Freighter, xBull, Albedo, Lobstr, Hana, or Ledger) to see your
            transaction history.
          </p>
          <button type="button" className="button" onClick={handleConnect} disabled={connecting}>
            {connecting ? "Connecting..." : "Connect wallet"}
          </button>
        </section>
      ) : error && txs === null ? (
        <p className="notice notice-bad mt" role="alert">
          {error}
        </p>
      ) : loading ? (
        <div className="mt" role="status" aria-busy="true">
          <span className="sr-only">Loading transactions</span>
          <div style={{ display: "grid", gap: 14 }}>
            <Skeleton height={40} width="30%" />
            <Skeleton height={14} />
            <Skeleton height={14} width="80%" />
          </div>
        </div>
      ) : txs && txs.length === 0 ? (
        <div className="card mt">
          <p className="sub">
            No transactions found for this wallet. Once you submit a transaction (like posting a
            report or listing an asset), it will appear here.
          </p>
          <div className="spread" style={{ marginTop: 16 }}>
            <Link href="/report/" className="button secondary">
              Post a report
            </Link>
            <Link href="/list/" className="button secondary">
              List an asset
            </Link>
          </div>
        </div>
      ) : txs && txs.length > 0 ? (
        <>
          <div className="spread" style={{ marginBottom: 12 }}>
            <span className="sub">
              {txs.length} transaction{txs.length !== 1 ? "s" : ""}
            </span>
            <button
              type="button"
              className="secondary"
              onClick={handleRefresh}
              disabled={loading}
              aria-label="Refresh transaction history"
            >
              {loading ? "Refreshing..." : "Refresh"}
            </button>
          </div>

          <div className="table-wrap">
            <table aria-label="Transaction history">
              <thead>
                <tr>
                  <th scope="col">Time</th>
                  <th scope="col">Type</th>
                  <th scope="col">Status</th>
                  <th scope="col">Transaction</th>
                </tr>
              </thead>
              <tbody>
                {txs.map((tx) => (
                  <tr key={tx.hash}>
                    <td>
                      <time dateTime={tx.createdAt} title={new Date(tx.createdAt).toUTCString()}>
                        {formatTxTime(tx.createdAt)}
                      </time>
                    </td>
                    <td>
                      <span className="mono" style={{ fontSize: "0.85rem" }}>
                        {tx.type}
                      </span>
                    </td>
                    <td>
                      <span
                        className={`pill pill-${tx.status === "SUCCESS" ? "covered" : tx.status === "ERROR" ? "bad" : "unknown"}`}
                      >
                        {tx.status}
                      </span>
                    </td>
                    <td>
                      <a
                        className="mono"
                        href={explorer.tx(tx.hash)}
                        target="_blank"
                        rel={EXTERNAL_REL}
                        title={tx.hash}
                      >
                        {formatTxHash(tx.hash)}
                      </a>{" "}
                      <CopyButton value={tx.hash} label="transaction hash" variant="icon" />
                      <span className="sub">{tx._links.account.href}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <p className="sub mt">
            Transaction details are available on Stellar Expert. The list shows the 50 most recent
            transactions.
          </p>
        </>
      ) : null}

      {address && (
        <section className="card mt" aria-labelledby="wallet-info-heading">
          <h2 id="wallet-info-heading" className="sr-only">
            Connected wallet
          </h2>
          <div className="spread">
            <div>
              <div className="eyebrow">Connected wallet</div>
              <p className="mono" style={{ wordBreak: "break-all" }}>
                {address} <CopyButton value={address} label="wallet address" variant="icon" />
              </p>
            </div>
            <div className="row">
              <button
                type="button"
                className="secondary"
                onClick={handleConnect}
                disabled={connecting}
                aria-label="Disconnect and connect another wallet"
              >
                {connecting ? "Connecting..." : "Connect another wallet"}
              </button>
            </div>
          </div>
        </section>
      )}
    </>
  );
}
