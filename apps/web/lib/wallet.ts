"use client";

import type { ModuleInterface } from "@creit.tech/stellar-wallets-kit/types";
import { config } from "./config";

/**
 * Wallet access for the static app.
 *
 * Everything goes through Stellar Wallets Kit so Freighter, xBull, Albedo,
 * Lobstr and Hana behave the same way. The public surface stays exactly what
 * the pages already use: `connectWallet()` returns an address and `signXdr()`
 * returns a signed envelope.
 */

export class WalletError extends Error {
  override name = "WalletError";
}

type Kit = typeof import("@creit.tech/stellar-wallets-kit/sdk").StellarWalletsKit;

interface WalletOption {
  id: string;
  name: string;
  hint: string;
  installUrl: string;
  module: ModuleInterface;
  available: boolean;
}

interface Connection {
  address: string;
  name: string;
  module: ModuleInterface;
}

let kit: Kit | null = null;
let kitPromise: Promise<{ kit: Kit; options: WalletOption[] }> | null = null;
let connection: Connection | null = null;
let connecting: Promise<string> | null = null;

/**
 * The wallets Plimsoll offers. Freighter is exposed by the kit under its new
 * Varial module; the ID is stable, so it is read from the module itself.
 */
async function loadKit(): Promise<{ kit: Kit; options: WalletOption[] }> {
  const [sdk, varial, xbull, albedo, lobstr, hana, ledgerResult] = await Promise.all([
    import("@creit.tech/stellar-wallets-kit/sdk"),
    import("@creit.tech/stellar-wallets-kit/modules/varial"),
    import("@creit.tech/stellar-wallets-kit/modules/xbull"),
    import("@creit.tech/stellar-wallets-kit/modules/albedo"),
    import("@creit.tech/stellar-wallets-kit/modules/lobstr"),
    import("@creit.tech/stellar-wallets-kit/modules/hana"),
    // Ledger transport is optional — hardware wallet support. Some browsers or
    // environments may not support it (no WebUSB/WebHID); we catch and continue.
    import("@creit.tech/stellar-wallets-kit/modules/ledger").catch(() => null),
  ]);

  const definitions: Array<{
    name: string;
    hint: string;
    installUrl: string;
    module: ModuleInterface;
  }> = [
    {
      name: "Freighter",
      hint: "Browser extension",
      installUrl: "https://www.freighter.app/",
      module: new varial.VarialModule() as ModuleInterface,
    },
    {
      name: "xBull",
      hint: "Extension or web wallet",
      installUrl: "https://xbull.app/",
      module: new xbull.xBullModule() as ModuleInterface,
    },
    {
      name: "Albedo",
      hint: "Web wallet, no install",
      installUrl: "https://albedo.link/",
      module: new albedo.AlbedoModule() as ModuleInterface,
    },
    {
      name: "Lobstr",
      hint: "Browser extension",
      installUrl: "https://lobstr.co/",
      module: new lobstr.LobstrModule() as ModuleInterface,
    },
    {
      name: "Hana",
      hint: "Browser extension",
      installUrl: "https://hanawallet.io/",
      module: new hana.HanaModule() as ModuleInterface,
    },
  ];

  if (ledgerResult) {
    try {
      const LedgerModule = (ledgerResult as { LedgerModule: new () => ModuleInterface })
        .LedgerModule;
      definitions.push({
        name: "Ledger",
        hint: "Hardware wallet via USB/HID",
        installUrl: "https://www.ledger.com/",
        module: new LedgerModule(),
      });
    } catch {
      // Transport not available in this browser/OS — skip silently.
    }
  }

  const options = await Promise.all(
    definitions.map(async (definition) => ({
      ...definition,
      id: definition.module.productId,
      available: await definition.module.isAvailable().catch(() => false),
    })),
  );

  sdk.StellarWalletsKit.init({ modules: options.map((option) => option.module) });
  kit = sdk.StellarWalletsKit;
  return { kit, options };
}

function ensureKit(): Promise<{ kit: Kit; options: WalletOption[] }> {
  if (!kitPromise) {
    kitPromise = loadKit().catch((error: unknown) => {
      kitPromise = null;
      throw error;
    });
  }
  return kitPromise;
}

export function connectedWalletAddress(): string | null {
  return connection?.address ?? null;
}

/** Ask the user which wallet to use, then connect it. */
export function connectWallet(chooseAnother = false): Promise<string> {
  if (!connecting) {
    connecting = connectOnce(chooseAnother).finally(() => {
      connecting = null;
    });
  }
  return connecting;
}

async function connectOnce(chooseAnother: boolean): Promise<string> {
  if (typeof window === "undefined" || typeof document === "undefined") {
    throw new WalletError("Wallets can only be connected in a browser.");
  }

  const { kit: wallets, options } = await ensureKit();

  if (connection && !chooseAnother) {
    try {
      await walletNetworkPassphrase(connection.module, connection.name);
    } catch (error) {
      await wallets.disconnect().catch(() => undefined);
      connection = null;
      throw error;
    }
    return connection.address;
  }

  const choice = await pickWallet(options);
  if (!choice) throw new WalletError("No wallet was connected.");

  if (connection) {
    await wallets.disconnect();
    connection = null;
  }

  try {
    wallets.setWallet(choice.id);
    const { address } = await wallets.fetchAddress();
    await walletNetworkPassphrase(choice.module, choice.name);
    connection = { address, name: choice.name, module: choice.module };
    return address;
  } catch (error) {
    await wallets.disconnect().catch(() => undefined);
    throw toWalletError(error, `${choice.name} could not connect.`);
  }
}

export async function signXdr(xdr: string, address: string): Promise<string> {
  if (!kit || !connection) throw new WalletError("Connect a wallet before signing.");

  try {
    const networkPassphrase = await walletNetworkPassphrase(connection.module, connection.name);

    const result = await kit.signTransaction(xdr, {
      networkPassphrase,
      address,
    });
    if (!result?.signedTxXdr) throw new WalletError("Signing was cancelled.");
    return result.signedTxXdr;
  } catch (error) {
    throw toWalletError(error, "Signing was cancelled.");
  }
}

/**
 * The selected wallet network is the source of truth for signing. This static
 * build can only use the deployment configured at build time, so refuse a
 * different passphrase rather than silently targeting contracts that may not
 * exist there. A wallet that cannot report its selected network is rejected
 * rather than silently falling back to the configured deployment.
 */
export async function walletNetworkPassphrase(
  module: ModuleInterface,
  walletName: string,
): Promise<string> {
  if (typeof module.getNetwork !== "function") {
    return config.network.networkPassphrase;
  }

  let network: Awaited<ReturnType<ModuleInterface["getNetwork"]>>;
  try {
    network = await module.getNetwork();
  } catch (error) {
    if (isNetworkDetectionUnavailable(error)) return config.network.networkPassphrase;
    throw new WalletError(
      `${walletName} could not report its selected Stellar network.${messageOf(error) ? ` ${messageOf(error)}` : ""}`,
    );
  }
  return resolveWalletNetworkPassphrase(network, walletName);
}

function isNetworkDetectionUnavailable(error: unknown): boolean {
  if (!error || typeof error !== "object" || !("code" in error) || !("message" in error)) {
    return false;
  }
  const { code, message } = error as { code?: unknown; message?: unknown };
  return (
    code === -3 &&
    typeof message === "string" &&
    /does not support the ["']getNetwork["'] function/i.test(message)
  );
}

/**
 * Use a reported network when available, rejecting an explicit mismatch.
 * Without a reported passphrase, the configured build deployment is the
 * fallback; env-provided deployments remain authoritative.
 */
export function resolveWalletNetworkPassphrase(
  actual: { network?: string; networkPassphrase?: string },
  walletName: string,
  configuredPassphrase = config.network.networkPassphrase,
  configuredNetworkName = config.networkName,
): string {
  if (!actual.networkPassphrase) {
    const expected = configuredNetworkName || "the configured network";
    const found = actual.network?.trim();
    if (found && found.toLowerCase() !== expected.toLowerCase()) {
      throw new WalletError(
        `${walletName} reports ${found}, but this build's Plimsoll contracts are configured for ${expected}. No deployment is configured for the wallet's selected network.`,
      );
    }
    return configuredPassphrase;
  }
  if (actual.networkPassphrase === configuredPassphrase) return actual.networkPassphrase;

  const expected = configuredNetworkName || "the configured network";
  const found = actual.network?.trim();
  if (found && found.toLowerCase() === expected.toLowerCase()) {
    throw new WalletError(
      `${walletName} reports ${found}, but its network passphrase differs from this build. The configured Plimsoll deployment is on ${expected}; use a matching deployment build.`,
    );
  }
  throw new WalletError(
    `${walletName} is on ${found || "an unsupported network"}, but this build's Plimsoll contracts are configured for ${expected}. No deployment is configured for the wallet's selected network.`,
  );
}

function toWalletError(error: unknown, fallback: string): WalletError {
  if (error instanceof WalletError) return error;
  return new WalletError(messageOf(error) ?? fallback);
}

function messageOf(error: unknown): string | undefined {
  if (typeof error === "string" && error.trim()) return error;
  if (error && typeof error === "object" && "message" in error) {
    const message = (error as { message?: unknown }).message;
    if (typeof message === "string" && message.trim()) return message;
  }
  return undefined;
}

/**
 * A native modal <dialog>, so the browser supplies the focus trap, Escape
 * handling and focus restoration. Every wallet is a real button; unavailable
 * wallets are disabled and link to their install page instead.
 */
function pickWallet(options: WalletOption[]): Promise<WalletOption | null> {
  return new Promise((resolve) => {
    const returnFocus =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const dialog = document.createElement("dialog");
    dialog.className = "wallet-dialog";
    dialog.setAttribute("aria-labelledby", "wallet-dialog-title");
    dialog.setAttribute("aria-describedby", "wallet-dialog-note");

    const head = document.createElement("div");
    head.className = "wallet-dialog-head";

    const title = document.createElement("h2");
    title.id = "wallet-dialog-title";
    title.textContent = "Connect a wallet";

    const close = document.createElement("button");
    close.type = "button";
    close.className = "wallet-dialog-close";
    close.textContent = "Close";

    head.append(title, close);

    const body = document.createElement("div");
    body.className = "wallet-dialog-body";

    const note = document.createElement("p");
    note.id = "wallet-dialog-note";
    note.className = "sub";
    note.textContent = `Plimsoll signs on ${config.networkName}. Choose a wallet; you will approve the connection in it.`;

    const list = document.createElement("ul");
    list.className = "wallet-list";

    let firstEnabled: HTMLButtonElement | null = null;

    for (const option of options) {
      const row = document.createElement("li");
      row.className = "wallet-row";

      const button = document.createElement("button");
      button.type = "button";
      button.className = "wallet-option";
      button.disabled = !option.available;
      if (option.available && !firstEnabled) firstEnabled = button;
      button.addEventListener("click", () => finish(option));

      const badge = document.createElement("span");
      badge.className = "wallet-badge";
      badge.setAttribute("aria-hidden", "true");
      badge.textContent = option.name.slice(0, 2);

      const copy = document.createElement("span");
      copy.className = "wallet-copy";
      const name = document.createElement("span");
      name.className = "wallet-name";
      name.textContent = option.name;
      const hint = document.createElement("span");
      hint.className = "wallet-hint";
      hint.textContent = option.hint;
      copy.append(name, hint);

      const state = document.createElement("span");
      state.className = "wallet-state";
      state.textContent = option.available ? "Detected" : "Not installed";

      button.append(badge, copy, state);
      row.append(button);

      if (!option.available) {
        const install = document.createElement("a");
        install.className = "wallet-install";
        install.href = option.installUrl;
        install.target = "_blank";
        install.rel = "noreferrer";
        install.textContent = `Install ${option.name}`;
        row.append(install);
      }

      list.append(row);
    }

    body.append(note, list);

    const foot = document.createElement("p");
    foot.className = "sub wallet-dialog-foot";
    foot.textContent =
      "Freighter, xBull, Albedo, Lobstr, Hana and Ledger hardware wallets are supported. Plimsoll never sees your keys; you approve every signature in the wallet.";
    body.append(foot);

    dialog.append(head, body);

    let settled = false;

    function cleanup() {
      dialog.removeEventListener("cancel", onCancel);
      dialog.removeEventListener("click", onBackdrop);
      dialog.removeEventListener("close", onClose);
      document.documentElement.classList.remove("wallet-dialog-open");
      dialog.remove();
      returnFocus?.focus();
    }

    function finish(choice: WalletOption | null) {
      if (settled) return;
      settled = true;
      dialog.close();
      cleanup();
      resolve(choice);
    }

    function onCancel(event: Event) {
      event.preventDefault();
      finish(null);
    }

    function onBackdrop(event: MouseEvent) {
      if (event.target === dialog) finish(null);
    }

    function onClose() {
      finish(null);
    }

    close.addEventListener("click", () => finish(null));
    dialog.addEventListener("cancel", onCancel);
    dialog.addEventListener("click", onBackdrop);
    dialog.addEventListener("close", onClose);

    document.body.append(dialog);
    document.documentElement.classList.add("wallet-dialog-open");
    dialog.showModal();
    (firstEnabled ?? close).focus();
  });
}
