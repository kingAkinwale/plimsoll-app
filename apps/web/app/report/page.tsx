"use client";

import dynamic from "next/dynamic";
import {
  ContractCallError,
  LedgerError,
  describeError,
  parseContractErrorCode,
} from "@plimsoll/sdk";

// The signing path pulls in @stellar/stellar-sdk and the wallet kit. Load it
// only once the form mounts, so the page shell is in the first bundle and
// paints immediately.
const ReportForm = dynamic(() => import("./ReportForm"), {
  ssr: false,
  loading: () => <FormSkeleton />,
});

export default function ReportPage() {
  return (
    <>
      <div className="eyebrow">For issuers, auditors and transcribers</div>
      <h1>Post a reserve report</h1>
      <p className="sub" style={{ maxWidth: 680 }}>
        Your account decides the weight of the report. The asset&apos;s issuer account posts at the
        Issuer-signed tier. Registered auditors post at Auditor-signed, registered transcribers at
        Transcribed. Anyone else is refused by the contract.
      </p>
      <ReportForm />
    </>
  );
}

function FormSkeleton() {
  return (
    <div
      className="mt"
      aria-busy="true"
      aria-label="Loading the report form"
      style={{ maxWidth: 680 }}
    >
      <div className="card" style={{ display: "grid", gap: 12 }}>
        <Bar height={24} width="40%" />
        <Bar height={14} width="70%" />
      </div>
      <div className="mt" style={{ display: "grid", gap: 16 }}>
        {[0, 1, 2, 3].map((i) => (
          <div key={i} style={{ display: "grid", gap: 6 }}>
            <Bar height={14} width="22%" />
            <Bar height={42} />
          </div>
        ))}
      </div>
    </div>
  );
}

export const ERRORS: Record<number, string> = {
  [LedgerError.NotAStellarAsset]: "That address is not a Stellar Asset Contract.",
  [LedgerError.AlreadyListed]: "This asset is already listed.",
  [LedgerError.AssetNotListed]: "This asset is not listed on the coverage ledger.",
  [LedgerError.NotSupplyPoster]: "This account is not a registered supply poster.",
  [LedgerError.NotReporter]:
    "This account is not the issuer and is not a registered auditor or transcriber.",
  [LedgerError.InvalidAmount]: "Reserves cannot be negative.",
  [LedgerError.FutureLedger]: "The supply ledger is in the future.",
  [LedgerError.StaleLedger]: "The supply ledger is not newer than the stored one.",
  [LedgerError.FutureTimestamp]: "The as-of date is in the future.",
  [LedgerError.StaleReport]:
    "There is already a report at this tier with the same or a later as-of date.",
  [LedgerError.InvalidUri]: "The document URL is empty or longer than 256 characters.",
  [LedgerError.ImplausibleAmount]:
    "The amount is outside 0.01% to 10,000% of the current supply and is likely a unit mistake (entering whole units instead of smallest units, or vice versa).",
  [LedgerError.TooManyReporters]:
    "This asset already has the maximum of 4 active reporters at this tier.",
};

export function friendly(e: unknown, fallback: string): string {
  const code = e instanceof ContractCallError ? e.code : parseContractErrorCode(fallback);
  return (
    (code !== undefined && ERRORS[code]) ||
    (code !== undefined && describeError(code, "ledger")) ||
    fallback
  );
}

function Bar({ height, width = "100%" }: { height: number; width?: string }) {
  return <div className="skeleton" style={{ height, width }} aria-hidden="true" />;
}
