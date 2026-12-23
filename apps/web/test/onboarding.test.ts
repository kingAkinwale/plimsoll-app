import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Tier } from "@plimsoll/sdk";
import { describe, expect, it, vi } from "vitest";
import { ReporterOnboarding, type ReporterOnboardingProps } from "../components/ReporterOnboarding";
import {
  ONBOARDING_STORAGE_KEY,
  initialStep,
  isDisconnectMessage,
  readOnboardingChoice,
  stepAfterConnect,
  stepAfterPost,
  stepOnDisconnect,
  stepState,
  writeOnboardingChoice,
  type OnboardingStep,
} from "../lib/onboarding";

const ADDRESS = "GA7QYNF7SOWQ3GLR2BGMZEHXAVIRZA4KVWLTJJFC7MGXUA74P7UJVSGZ";
const HASH = "d1f4a1c7b3e9a5d2f8c6b0e4a7d9f1c3b5e7a9d2f4c6b8e0a1d3f5c7b9e2d4a6";

function renderWizard(step: OnboardingStep, overrides: Partial<ReporterOnboardingProps> = {}) {
  const props: ReporterOnboardingProps = {
    step,
    address: null,
    connecting: false,
    tier: undefined,
    busyMsg: null,
    errorMsg: null,
    tx: null,
    onConnect: vi.fn(),
    onSwitchWallet: vi.fn(),
    onSelectStep: vi.fn(),
    onNext: vi.fn(),
    onBack: vi.fn(),
    onDismiss: vi.fn(),
    onFinish: vi.fn(),
    onRestart: vi.fn(),
    ...overrides,
  };
  return renderToStaticMarkup(createElement(ReporterOnboarding, props));
}

function memoryStorage(initial: Record<string, string> = {}) {
  const values = new Map(Object.entries(initial));
  return {
    getItem: vi.fn((key: string) => values.get(key) ?? null),
    setItem: vi.fn((key: string, value: string) => {
      values.set(key, value);
    }),
    removeItem: vi.fn((key: string) => {
      values.delete(key);
    }),
  };
}

describe("onboarding state", () => {
  it("starts at connect for a new wallet and skips it when already connected", () => {
    expect(initialStep(null)).toBe(1);
    expect(initialStep(ADDRESS)).toBe(2);
    expect(stepAfterConnect(1)).toBe(2);
    expect(stepAfterConnect(2)).toBe(2);
    expect(stepAfterPost()).toBe(4);
  });

  it("reports accurate current, completed and upcoming steps", () => {
    expect(stepState(1, 2)).toBe("completed");
    expect(stepState(2, 2)).toBe("current");
    expect(stepState(3, 2)).toBe("upcoming");
    expect(stepState(4, 4)).toBe("current");
    expect(stepState(3, 4)).toBe("completed");
  });

  it("sends a mid-flow disconnect back to the connect step", () => {
    expect(stepOnDisconnect()).toBe(1);
    expect(isDisconnectMessage("Connect a wallet before signing.")).toBe(true);
    expect(isDisconnectMessage("Signing was cancelled.")).toBe(false);
  });

  it("persists dismissal, completion and resume", () => {
    const storage = memoryStorage();
    expect(readOnboardingChoice(storage)).toBeNull();
    writeOnboardingChoice("dismissed", storage);
    expect(readOnboardingChoice(storage)).toBe("dismissed");
    writeOnboardingChoice("done", storage);
    expect(readOnboardingChoice(storage)).toBe("done");
    writeOnboardingChoice(null, storage);
    expect(readOnboardingChoice(storage)).toBeNull();
    expect(storage.removeItem).toHaveBeenCalledWith(ONBOARDING_STORAGE_KEY);
  });

  it("ignores unknown or inaccessible storage values", () => {
    expect(readOnboardingChoice(memoryStorage({ [ONBOARDING_STORAGE_KEY]: "other" }))).toBeNull();
    const broken = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
      removeItem: () => {
        throw new Error("blocked");
      },
    };
    expect(readOnboardingChoice(broken)).toBeNull();
    expect(() => writeOnboardingChoice("dismissed", broken)).not.toThrow();
  });
});

describe("ReporterOnboarding", () => {
  it("renders the connect step with clear progression and a skip control", () => {
    const html = renderWizard(1);
    expect(html).toContain("Reporter onboarding");
    expect(html).toContain("Step 1 of 4: Connect wallet");
    expect(html).toContain('aria-current="step"');
    expect(html).toContain("Connect your wallet");
    expect(html).toContain(">Connect wallet</button>");
    expect(html).toContain(">Skip guide</button>");
    expect(html).toContain('disabled=""');
    expect(html).not.toContain("Sign and post");
  });

  it("steps from wallet connect through role check, first post and confirmation", () => {
    const connectStep = 1;
    const roleStep = stepAfterConnect(connectStep);
    expect(roleStep).toBe(2);

    const roleHtml = renderWizard(roleStep, { address: ADDRESS, tier: Tier.AuditorSigned });
    expect(roleHtml).toContain("2. Check your role");
    expect(roleHtml).toContain("completed");
    expect(roleHtml).toContain("Auditor-signed");
    expect(roleHtml).toContain(ADDRESS);
    expect(roleHtml).toContain("Continue to first post");

    const postHtml = renderWizard(3, {
      address: ADDRESS,
      tier: Tier.AuditorSigned,
      children: createElement("button", { type: "submit" }, "Sign and post"),
    });
    expect(postHtml).toContain("3. Create your first post");
    expect(postHtml).toContain("wizard-checklist");
    expect(postHtml).toContain("Sign and post");

    const doneStep = stepAfterPost();
    const doneHtml = renderWizard(doneStep, {
      address: ADDRESS,
      tier: Tier.AuditorSigned,
      tx: { hash: HASH, tier: Tier.AuditorSigned },
    });
    expect(doneStep).toBe(4);
    expect(doneHtml).toContain("4. Done — your first report is posted");
    expect(doneHtml).toContain(`/tx/${HASH}`);
    expect(doneHtml).toContain(">Finish</button>");
    expect(doneHtml).toContain(">Post another report</button>");
  });

  it("allows continuing when the role is unknown or not registered", () => {
    const checking = renderWizard(2, { address: ADDRESS, tier: undefined });
    expect(checking).toContain("Checking your role on the registry");
    expect(checking).toContain('aria-busy="true"');
    expect(checking).toContain('disabled=""');

    const denied = renderWizard(2, { address: ADDRESS, tier: null });
    expect(denied).toContain("will refuse its reports");
    expect(denied).toContain("How reporter tiers work");
    expect(denied).toContain('<button type="button">Continue to first post</button>');
  });

  it("shows loading, error and reconnect states cleanly", () => {
    const connecting = renderWizard(1, { connecting: true });
    expect(connecting).toContain("Opening wallet…");
    expect(connecting).toContain('aria-busy="true"');
    expect(connecting).toContain('disabled=""');

    const errored = renderWizard(1, {
      errorMsg: "Could not connect to Freighter.",
      busyMsg: "Simulating…",
    });
    expect(errored).toContain('role="alert"');
    expect(errored).toContain("Could not connect to Freighter.");
    expect(errored).toContain("Simulating…");

    const disconnected = renderWizard(stepOnDisconnect(), {
      errorMsg: "Connect a wallet before signing.",
    });
    expect(disconnected).toContain("Connect a wallet before signing.");
    expect(disconnected).toContain(">Connect wallet</button>");
  });

  it("lets an already-connected user start on the role step", () => {
    const html = renderWizard(initialStep(ADDRESS), {
      address: ADDRESS,
      tier: Tier.IssuerSigned,
    });
    expect(html).toContain('aria-current="step"');
    expect(html).toContain("2. Check your role");
    expect(html).toContain("Issuer-signed");
    expect(html).toContain(">Use a different wallet</button>");
  });
});
