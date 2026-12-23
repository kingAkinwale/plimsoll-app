"use client";

import { useEffect, useRef, useState } from "react";
import {
  ContractCallError,
  Role,
  Tier,
  describeError,
  formatUnits,
  sha256Hex,
  shortAddress,
  tierLabel,
} from "@plimsoll/sdk";
import { ReporterOnboarding } from "@/components/ReporterOnboarding";
import { CopyButton } from "@/components/ui";
import { explorer } from "@/lib/config";
import { contracts, loadAssets, type AssetView } from "@/lib/data";
import {
  initialStep,
  isDisconnectMessage,
  readOnboardingChoice,
  stepAfterConnect,
  stepAfterPost,
  stepOnDisconnect,
  writeOnboardingChoice,
  type OnboardingChoice,
  type OnboardingStep,
} from "@/lib/onboarding";
import { checkAmount } from "@/lib/report-preview";
import {
  WalletError,
  connectedAddress,
  connectWallet,
  disconnectWallet,
  signXdr,
} from "@/lib/wallet";

type Status =
  | { kind: "idle" }
  | { kind: "busy"; msg: string }
  | { kind: "ok"; hash: string; tier: Tier }
  | { kind: "err"; msg: string };

export default function ReportPage() {
  const [assets, setAssets] = useState<AssetView[]>([]);
  const [address, setAddress] = useState<string | null>(null);
  const [sac, setSac] = useState("");
  const [amount, setAmount] = useState("");
  const [asOf, setAsOf] = useState(new Date().toISOString().slice(0, 10));
  const [docUri, setDocUri] = useState("");
  const [docHash, setDocHash] = useState("");
  const [tier, setTier] = useState<Tier | null | undefined>(undefined);
  const [status, setStatus] = useState<Status>({ kind: "idle" });
  const [choice, setChoice] = useState<OnboardingChoice | null>(null);
  const [step, setStep] = useState<OnboardingStep>(1);
  const [connecting, setConnecting] = useState(false);
  const [connectError, setConnectError] = useState<string | null>(null);
  const [tx, setTx] = useState<{ hash: string; tier: Tier } | null>(null);
  const mainHeading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) return;
      const connected = connectedAddress();
      setAddress(connected);
      setChoice(readOnboardingChoice());
      setStep(initialStep(connected));
    });
    loadAssets()
      .then((list) => {
        if (cancelled) return;
        setAssets(list);
        if (list[0]) setSac(list[0].sac);
      })
      .catch(() => {
        if (!cancelled) setAssets([]);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Which tier will this address's report get?
  useEffect(() => {
    if (!address || !sac) return;
    const asset = assets.find((a) => a.sac === sac);
    if (asset?.issuer === address) {
      setTier(Tier.IssuerSigned);
      return;
    }
    setTier(undefined);
    contracts
      .getReporter(address)
      .then((info) => {
        if (info?.role === Role.Auditor) setTier(Tier.AuditorSigned);
        else if (info?.role === Role.Transcriber) setTier(Tier.Transcribed);
        else setTier(null);
      })
      .catch(() => setTier(null));
  }, [address, sac, assets]);

  const connect = async () => {
    if (connecting) return;
    setConnecting(true);
    setConnectError(null);
    try {
      const connected = await connectWallet();
      setAddress(connected);
      setStatus({ kind: "idle" });
      setStep((previous) => stepAfterConnect(previous));
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      setConnectError(msg);
      setStatus({ kind: "err", msg });
    } finally {
      setConnecting(false);
    }
  };

  const switchWallet = () => {
    disconnectWallet();
    setAddress(null);
    setTier(undefined);
    setConnectError(null);
    setStatus({ kind: "idle" });
    setStep(stepOnDisconnect());
  };

  const focusMainHeading = () => {
    queueMicrotask(() => mainHeading.current?.focus());
  };

  const dismissGuide = () => {
    writeOnboardingChoice("dismissed");
    setChoice("dismissed");
    focusMainHeading();
  };

  const finishGuide = () => {
    writeOnboardingChoice("done");
    setChoice("done");
    focusMainHeading();
  };

  const showGuide = () => {
    writeOnboardingChoice(null);
    setChoice(null);
    setStep(initialStep(address));
    setConnectError(null);
    queueMicrotask(() => document.getElementById("onboarding-step-title")?.focus());
  };

  const hashFile = async (file: File | undefined) => {
    if (!file) return;
    setDocHash(await sha256Hex(await file.arrayBuffer()));
  };

  const hashUrl = async () => {
    try {
      const res = await fetch(docUri);
      if (!res.ok) throw new Error(`status ${res.status}`);
      setDocHash(await sha256Hex(await res.arrayBuffer()));
    } catch (e) {
      setStatus({
        kind: "err",
        msg: `Could not download the document to hash it (${e instanceof Error ? e.message : e}). Upload the file instead.`,
      });
    }
  };

  const selected = assets.find((a) => a.sac === sac);
  const amountCheck = checkAmount(amount, selected?.supply?.amount, selected?.code);
  const preview = amountCheck.kind === "valid" ? amountCheck.preview : null;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!address || !tier || amountCheck.kind !== "valid" || preview?.warning) return;
    try {
      const units = amountCheck.units;
      const asOfSecs = Math.floor(new Date(`${asOf}T00:00:00Z`).getTime() / 1000);
      setStatus({ kind: "busy", msg: "Simulating…" });
      const xdr = await contracts.preparePostReserve({
        reporter: address,
        sac,
        amount: units,
        asOf: asOfSecs,
        docHash,
        docUri,
      });
      setStatus({ kind: "busy", msg: "Waiting for your signature…" });
      const signed = await signXdr(xdr, address);
      setStatus({ kind: "busy", msg: "Submitting…" });
      const hash = await contracts.submit(signed);
      setStatus({ kind: "ok", hash, tier });
      setTx({ hash, tier });
      setStep(stepAfterPost());
    } catch (err) {
      const msg = err instanceof WalletError || err instanceof Error ? err.message : String(err);
      const text = friendly(err, msg);
      setStatus({ kind: "err", msg: text });
      if (isDisconnectMessage(msg) && choice !== null) {
        disconnectWallet();
        setAddress(null);
        setTier(undefined);
        setConnectError(text);
        setStep(stepOnDisconnect());
      }
    }
  };

  const ready =
    address &&
    tier &&
    sac &&
    amountCheck.kind === "valid" &&
    !preview?.warning &&
    docUri &&
    /^[0-9a-f]{64}$/.test(docHash) &&
    status.kind !== "busy";

  const walletCard = (
    <div className="card mt" style={{ maxWidth: 680 }}>
      {address ? (
        <div className="spread">
          <span>
            Connected as <code className="break">{address}</code>{" "}
            <CopyButton value={address} label="connected address" />
          </span>
          <span>
            {tier === undefined ? (
              "Checking role…"
            ) : tier === null ? (
              <span className="pill pill-under">Not allowed to report</span>
            ) : (
              <span className="pill pill-tier">Will post as {tierLabel(tier)}</span>
            )}
          </span>
        </div>
      ) : (
        <button type="button" onClick={connect} disabled={connecting}>
          {connecting ? "Opening wallet…" : "Connect wallet"}
        </button>
      )}
    </div>
  );

  const reportForm = (
    <form className="stack mt" onSubmit={submit}>
      <label>
        Asset
        <select value={sac} onChange={(e) => setSac(e.target.value)} required>
          {assets.map((a) => (
            <option key={a.sac} value={a.sac}>
              {a.code} — {a.issuer.slice(0, 6)}…{a.issuer.slice(-4)}
            </option>
          ))}
        </select>
      </label>
      <div className="sub" style={{ marginTop: -4 }}>
        Asset contract <span className="mono">{shortAddress(sac, 6)}</span>{" "}
        <CopyButton value={sac} label="asset contract id" disabled={!sac} />
      </div>
      <label>
        Reserves held
        <span className="hint">In units of the asset, up to 7 decimals. Example: 1,020,000</span>
        <input
          inputMode="decimal"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          placeholder="1,020,000"
          required
          aria-invalid={amountCheck.kind === "invalid"}
          aria-describedby={amountCheck.kind === "invalid" ? "amount-error" : undefined}
        />
        {amountCheck.kind === "invalid" ? (
          <span className="field-error" id="amount-error" role="alert">
            {amountCheck.message}
          </span>
        ) : null}
      </label>
      <div
        aria-live="polite"
        style={{
          display: "grid",
          gap: 8,
          // Sit the preview just under the amount input, but keep the normal
          // field gap while there is nothing to show.
          marginTop: amountCheck.kind === "valid" ? -8 : undefined,
        }}
      >
        {amountCheck.kind === "valid" ? (
          amountCheck.preview ? (
            <>
              <p className="sub" id="amount-preview" style={{ margin: 0 }}>
                This reads as <strong>{amountCheck.preview.percent}</strong> of the current supply
                of{" "}
                {selected?.supply
                  ? `${formatUnits(selected.supply.amount)} ${selected.code}`
                  : "the asset"}
                .
              </p>
              {amountCheck.preview.warning ? (
                <p className="notice notice-warn" style={{ margin: 0 }}>
                  {amountCheck.preview.warning}
                </p>
              ) : null}
            </>
          ) : (
            <p className="notice notice-info" style={{ margin: 0 }}>
              {noSupplyNote(selected)}
            </p>
          )
        ) : null}
      </div>
      <label>
        As of (UTC date)
        <span className="hint">
          The date the reserve figure describes. Cannot be in the future.
        </span>
        <input type="date" value={asOf} onChange={(e) => setAsOf(e.target.value)} required />
      </label>
      <label>
        Source document URL
        <span className="hint">
          A stable link to the attestation or statement (PDF, page, file).
        </span>
        <input
          type="url"
          value={docUri}
          onChange={(e) => setDocUri(e.target.value)}
          placeholder="https://…"
          required
          maxLength={256}
        />
      </label>
      <div>
        <label>
          Document SHA-256
          <span className="hint">
            Upload the file or fetch it from the URL; the hash is computed in your browser.
          </span>
          <input
            className="mono"
            value={docHash}
            onChange={(e) => setDocHash(e.target.value.trim().toLowerCase())}
            placeholder="64 hex characters"
            required
          />
        </label>
        <div className="sub" style={{ marginTop: 6 }}>
          {docHash ? (
            <>
              Current hash <span className="mono">{shortAddress(docHash, 8)}</span>{" "}
            </>
          ) : (
            <>No hash yet. </>
          )}
          <CopyButton value={docHash} label="document hash" disabled={!docHash} />
        </div>
        <div className="row" style={{ marginTop: 8 }}>
          <input
            type="file"
            aria-label="Upload document to hash"
            onChange={(e) => hashFile(e.target.files?.[0])}
            style={{ maxWidth: 320 }}
          />
          <button type="button" className="secondary" onClick={hashUrl} disabled={!docUri}>
            Hash from URL
          </button>
        </div>
      </div>
      <div>
        <button type="submit" disabled={!ready}>
          Sign and post
        </button>
      </div>
    </form>
  );

  const statusBlock = (
    <div aria-live="polite" className="mt" style={{ maxWidth: 680 }}>
      {status.kind === "busy" ? <p className="notice notice-info">{status.msg}</p> : null}
      {status.kind === "err" ? (
        <p className="notice notice-bad" role="alert">
          {status.msg}
        </p>
      ) : null}
      {status.kind === "ok" ? (
        <p className="notice notice-ok">
          Posted as {tierLabel(status.tier)}.{" "}
          <a href={explorer.tx(status.hash)} target="_blank" rel="noreferrer">
            View transaction
          </a>
          . <CopyButton value={status.hash} label="transaction hash" /> The dashboard updates once
          the indexer picks up the event.
        </p>
      ) : null}
    </div>
  );

  return (
    <>
      <div className="eyebrow">For issuers, auditors and transcribers</div>
      <h1 ref={mainHeading} tabIndex={-1}>
        Post a reserve report
      </h1>
      <p className="sub" style={{ maxWidth: 680 }}>
        Your account decides the weight of the report. The asset&apos;s issuer account posts at the
        Issuer-signed tier. Registered auditors post at Auditor-signed, registered transcribers at
        Transcribed. Anyone else is refused by the contract.
      </p>

      {choice === null ? (
        <ReporterOnboarding
          step={step}
          address={address}
          connecting={connecting}
          tier={tier}
          busyMsg={status.kind === "busy" ? status.msg : null}
          errorMsg={connectError}
          tx={tx}
          onConnect={connect}
          onSwitchWallet={switchWallet}
          onSelectStep={(target) => {
            if (target <= step) setStep(target);
          }}
          onNext={() => setStep(step === 1 ? 2 : 3)}
          onBack={() => setStep(step === 2 ? 1 : 3)}
          onDismiss={dismissGuide}
          onFinish={finishGuide}
          onRestart={() => setStep(3)}
        >
          {step >= 3 ? (
            <>
              {walletCard}
              {reportForm}
              {statusBlock}
            </>
          ) : null}
        </ReporterOnboarding>
      ) : (
        <>
          <div className="card wizard-bar mt spread">
            <span className="sub">New to posting reports? Follow the step-by-step guide.</span>
            <button type="button" className="secondary" onClick={showGuide}>
              Show guide
            </button>
          </div>
          {walletCard}
          {reportForm}
          {statusBlock}
        </>
      )}
    </>
  );
}

/**
 * Why there is no ratio to preview: the form divides by the latest supply
 * snapshot, and neither a missing snapshot nor an empty one can be divided by.
 */
function noSupplyNote(asset: AssetView | undefined): string {
  if (!asset) return "No asset selected yet, so there is no supply to compare against.";
  if (asset.supply) {
    return `${asset.code}'s latest supply snapshot is zero, so there is no ratio to preview. With nothing circulating, reserves have nothing to cover.`;
  }
  return `No supply snapshot for ${asset.code} yet, so there is no ratio to preview. The supply poster records one for each listed asset; the preview appears once it lands.`;
}

function friendly(e: unknown, fallback: string): string {
  const code = e instanceof ContractCallError ? e.code : undefined;
  return (code !== undefined && describeError(code, "ledger")) || fallback;
}
