/**
 * State and persistence for the reporter onboarding wizard on /report/.
 *
 * Keeping the transitions here lets the page drive the wizard from its existing
 * wallet and post-report handlers without a second copy of that logic.
 */

export type OnboardingStep = 1 | 2 | 3 | 4;
export type StepState = "completed" | "current" | "upcoming";
export type OnboardingChoice = "dismissed" | "done";

export interface WizardStepDefinition {
  id: OnboardingStep;
  label: string;
}

export const WIZARD_STEPS: readonly WizardStepDefinition[] = [
  { id: 1, label: "Connect wallet" },
  { id: 2, label: "Check your role" },
  { id: 3, label: "Create first post" },
  { id: 4, label: "Done" },
];

export const ONBOARDING_STORAGE_KEY = "plimsoll:reporter-onboarding";

/** An already-connected caller starts past the connect step. */
export function initialStep(address: string | null): OnboardingStep {
  return address ? 2 : 1;
}

export function stepState(step: OnboardingStep, current: OnboardingStep): StepState {
  if (step < current) return "completed";
  if (step === current) return "current";
  return "upcoming";
}

/** Called after a successful connectWallet(). */
export function stepAfterConnect(current: OnboardingStep): OnboardingStep {
  return current <= 1 ? 2 : current;
}

/** Called after a successful post_reserve submission. */
export function stepAfterPost(): OnboardingStep {
  return 4;
}

/** A disconnect during signing sends the user back to the connect step. */
export function stepOnDisconnect(): OnboardingStep {
  return 1;
}

export function isDisconnectMessage(message: string): boolean {
  return /connect a wallet before signing|wallet.*disconnect|disconnect.*wallet/i.test(message);
}

type ChoiceStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

function browserStorage(): ChoiceStorage | null {
  if (typeof window === "undefined") return null;
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

/** Null means the wizard has not been dismissed or finished yet. */
export function readOnboardingChoice(storage?: ChoiceStorage | null): OnboardingChoice | null {
  const target = storage === undefined ? browserStorage() : storage;
  if (!target) return null;
  try {
    const value = target.getItem(ONBOARDING_STORAGE_KEY);
    return value === "dismissed" || value === "done" ? value : null;
  } catch {
    return null;
  }
}

export function writeOnboardingChoice(
  choice: OnboardingChoice | null,
  storage?: ChoiceStorage | null,
): void {
  const target = storage === undefined ? browserStorage() : storage;
  if (!target) return;
  try {
    if (choice) target.setItem(ONBOARDING_STORAGE_KEY, choice);
    else target.removeItem(ONBOARDING_STORAGE_KEY);
  } catch {
    return;
  }
}
