import { describe, expect, it } from "vitest";
import type { ModuleInterface } from "@creit.tech/stellar-wallets-kit/types";
import { config } from "../lib/config";
import {
  WalletError,
  resolveWalletNetworkPassphrase,
  walletNetworkPassphrase,
} from "../lib/wallet";

const OTHER_PASSPHRASE = "Public Global Stellar Network ; September 2015";

describe("resolveWalletNetworkPassphrase", () => {
  it("uses the detected passphrase when the wallet is on the configured deployment", () => {
    expect(
      resolveWalletNetworkPassphrase(
        { network: "TESTNET", networkPassphrase: config.network.networkPassphrase },
        "Freighter",
      ),
    ).toBe(config.network.networkPassphrase);
  });

  it("rejects a wallet on another network when this build has no deployment there", () => {
    expect(() =>
      resolveWalletNetworkPassphrase(
        { network: "PUBLIC", networkPassphrase: OTHER_PASSPHRASE },
        "Freighter",
      ),
    ).toThrow(/no deployment is configured for the wallet's selected network/i);
  });

  it("rejects a passphrase mismatch even when the network label is the same", () => {
    expect(() =>
      resolveWalletNetworkPassphrase(
        { network: config.networkName, networkPassphrase: OTHER_PASSPHRASE },
        "xBull",
      ),
    ).toThrow(/network passphrase differs from this build/i);
  });

  it("keeps an explicitly configured deployment's passphrase authoritative", () => {
    const customPassphrase = "Private Stellar Network";
    expect(
      resolveWalletNetworkPassphrase(
        { network: "PRIVATE", networkPassphrase: customPassphrase },
        "Freighter",
        customPassphrase,
        "private",
      ),
    ).toBe(customPassphrase);
    expect(() =>
      resolveWalletNetworkPassphrase(
        { network: "PUBLIC", networkPassphrase: OTHER_PASSPHRASE },
        "Freighter",
        customPassphrase,
        "private",
      ),
    ).toThrow(/configured for private/i);
  });

  it("falls back to the configured build passphrase when a wallet does not expose getNetwork", async () => {
    const unavailable = {
      code: -3,
      message: 'xBull does not support the "getNetwork" function',
    };
    const walletModule = {
      getNetwork: async () => {
        throw unavailable;
      },
    } as unknown as ModuleInterface;

    await expect(walletNetworkPassphrase(walletModule, "xBull")).resolves.toBe(
      config.network.networkPassphrase,
    );
  });

  it("falls back when getNetwork returns no passphrase, but rejects a reported mismatch", () => {
    expect(resolveWalletNetworkPassphrase({ network: config.networkName }, "Albedo")).toBe(
      config.network.networkPassphrase,
    );
    expect(() => resolveWalletNetworkPassphrase({ network: "PUBLIC" }, "Albedo")).toThrow(
      /configured for testnet/i,
    );
    expect(() =>
      resolveWalletNetworkPassphrase(
        { network: "PUBLIC", networkPassphrase: OTHER_PASSPHRASE },
        "Freighter",
      ),
    ).toThrow(/no deployment is configured for the wallet's selected network/i);
  });

  it("does not treat unrelated network lookup failures as unsupported detection", async () => {
    const walletModule = {
      getNetwork: async () => {
        throw new Error("Wallet is temporarily unavailable");
      },
    } as unknown as ModuleInterface;

    await expect(walletNetworkPassphrase(walletModule, "Freighter")).rejects.toThrow(
      /temporarily unavailable/i,
    );
  });
});

describe("WalletError", () => {
  it("is an Error with a readable name", () => {
    const error = new WalletError("No wallet was connected.");
    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe("WalletError");
    expect(error.message).toBe("No wallet was connected.");
  });
});
