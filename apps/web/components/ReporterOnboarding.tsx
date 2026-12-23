"use client";

import Link from "next/link";
import { useEffect, useRef, type ReactNode } from "react";
import { Tier, tierLabel } from "@plimsoll/sdk";
import { explorer } from "@/lib/config";
import { WIZARD_STEPS, stepState, type OnboardingStep } from "@/lib/onboarding";
import { CopyButton } from "./ui";

export interface ReporterOnboardingProps {
  step: OnboardingStep;
  address: string | null;
  connecting: boolean;
  tier: Tier | null | undefined;
  busyMsg: string | null;
  errorMsg: string | null;
  tx: { hash: string; tier: Tier } | null;
  children?: ReactNode;
  onConnect: () => void;
  onSwitchWallet: () => void;
  onSelectStep: (step: OnboardingStep) => void;
  onNext: () => void;
  onBack: () => void;
  onDismiss: () => void;
  onFinish: () => void;
  onRestart: () => void;
}

export function ReporterOnboarding({
  step,
  address,
  connecting,
  tier,
  busyMsg,
  errorMsg,
  tx,
  children,
  onConnect,
  onSwitchWallet,
  onSelectStep,
  onNext,
  onBack,
  onDismiss,
  onFinish,
  onRestart,
}: ReporterOnboardingProps) {
  const heading = useRef<HTMLHeadingElement>(null);
  const mounted = useRef(false);

  useEffect(() => {
    if (!mounted.current) {
      mounted.current = true;
      return;
    }
    heading.current?.focus();
  }, [step]);

  const current = WIZARD_STEPS.find((item) => item.id === step);

  return (
    <section className="card wizard mt" aria-labelledby="onboarding-title">
      <div className="wizard-head">
        <div>
          <div className="eyebrow">Step-by-step guide</div>
          <h2 id="onboarding-title">Reporter onboarding</h2>
        </div>
        <button type="button" className="secondary" onClick={onDismiss}>
          Skip guide
        </button>
      </div>

      <ol className="wizard-steps" aria-label="Onboarding progress">
        {WIZARD_STEPS.map((item) => {
          const state = stepState(item.id, step);
          return (
            <li key={item.id} className={`wizard-step wizard-step-${state}`}>
              <button
                type="button"
                disabled={state === "upcoming"}
                aria-current={state === "current" ? "step" : undefined}
                onClick={() => onSelectStep(item.id)}
              >
                <span className="wizard-num" aria-hidden="true">
                  {state === "completed" ? "✓" : item.id}
                </span>
                <span>{item.label}</span>
                <span className="sr-only"> — {state}</span>
              </button>
            </li>
          );
        })}
      </ol>

      <span className="sr-only" role="status" aria-live="polite">
        Step {step} of {WIZARD_STEPS.length}: {current?.label}
      </span>

      <div className="wizard-panel" aria-busy={connecting || busyMsg !== null ? "true" : undefined}>
        {step === 1 ? (
          <>
            <h3 id="onboarding-step-title" ref={heading} tabIndex={-1}>
              1. Connect your wallet
            </h3>
            <p className="sub">
              Choose a Stellar wallet to sign your reserve report. Plimsoll never sees your keys;
              every transaction is approved in the wallet.
            </p>
            {address ? (
              <p className="notice notice-ok">
                Connected as <code className="break">{address}</code>{" "}
                <CopyButton value={address} label="connected address" />
              </p>
            ) : null}
            {busyMsg ? <p className="notice notice-info">{busyMsg}</p> : null}
            {errorMsg ? (
              <p className="notice notice-bad" role="alert">
                {errorMsg}
              </p>
            ) : null}
            <div className="wizard-actions">
              {address ? (
                <>
                  <button type="button" onClick={onNext} disabled={connecting}>
                    Continue
                  </button>
                  <button
                    type="button"
                    className="secondary"
                    onClick={onSwitchWallet}
                    disabled={connecting}
                  >
                    Use a different wallet
                  </button>
                </>
              ) : (
                <button type="button" onClick={onConnect} disabled={connecting}>
                  {connecting ? "Opening wallet…" : "Connect wallet"}
                </button>
              )}
            </div>
          </>
        ) : null}

        {step === 2 ? (
          <>
            <h3 id="onboarding-step-title" ref={heading} tabIndex={-1}>
              2. Check your role
            </h3>
            <p className="sub">
              Connected as <code className="break">{address}</code>. Your account decides the weight
              of your first report.
            </p>
            {tier === undefined ? (
              <p className="notice notice-info" aria-busy="true">
                Checking your role on the registry…
              </p>
            ) : tier === null ? (
              <>
                <p className="notice notice-warn" role="alert">
                  This account is not the asset&apos;s issuer and is not registered as an auditor or
                  transcriber, so the contract will refuse its reports.{" "}
                  <Link href="/about/">How reporter tiers work</Link>, or connect another wallet.
                </p>
                <p className="sub">
                  You can still continue to the form to see what a report requires, or skip the
                  guide entirely.
                </p>
              </>
            ) : (
              <p className="notice notice-ok">
                Your first report will post as <strong>{tierLabel(tier)}</strong>.{" "}
                {tier === Tier.IssuerSigned
                  ? "You control the asset's issuer account."
                  : tier === Tier.AuditorSigned
                    ? "The reporter registry lists you as an auditor."
                    : "The reporter registry lists you as a transcriber."}
              </p>
            )}
            {errorMsg ? (
              <p className="notice notice-bad" role="alert">
                {errorMsg}
              </p>
            ) : null}
            <div className="wizard-actions">
              <button type="button" className="secondary" onClick={onBack}>
                Back
              </button>
              <button type="button" onClick={onNext} disabled={tier === undefined || connecting}>
                Continue to first post
              </button>
              <button type="button" className="secondary" onClick={onSwitchWallet}>
                Use a different wallet
              </button>
            </div>
          </>
        ) : null}

        {step === 3 ? (
          <>
            <h3 id="onboarding-step-title" ref={heading} tabIndex={-1}>
              3. Create your first post
            </h3>
            <p className="sub">
              Fill in the form below and approve the signature in your wallet. This is the same
              report form used outside the guide.
            </p>
            <ol className="wizard-checklist">
              <li>Choose the asset and enter its reserves held in whole units.</li>
              <li>Set the UTC date the figure describes.</li>
              <li>
                Link the source document and upload it or hash it from its URL to get its SHA-256.
              </li>
            </ol>
            {children}
            <div className="wizard-actions">
              <button type="button" className="secondary" onClick={onBack}>
                Back
              </button>
              <span className="sub">
                Use <strong>Sign and post</strong> above to finish the guide.
              </span>
            </div>
          </>
        ) : null}

        {step === 4 ? (
          <>
            <h3 id="onboarding-step-title" ref={heading} tabIndex={-1}>
              4. Done — your first report is posted
            </h3>
            {tx ? (
              <p className="notice notice-ok">
                Posted as {tierLabel(tx.tier)}.{" "}
                <a href={explorer.tx(tx.hash)} target="_blank" rel="noreferrer">
                  View transaction
                </a>
                . <CopyButton value={tx.hash} label="transaction hash" /> The dashboard updates once
                the indexer picks up the event.
              </p>
            ) : null}
            <div className="wizard-actions">
              <button type="button" onClick={onFinish}>
                Finish
              </button>
              <button type="button" className="secondary" onClick={onRestart}>
                Post another report
              </button>
            </div>
          </>
        ) : null}
      </div>
    </section>
  );
}
