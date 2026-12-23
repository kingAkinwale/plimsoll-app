import { Account, Keypair, nativeToScVal, rpc, xdr } from "@stellar/stellar-sdk";
import { describe, expect, it, vi } from "vitest";
import { PlimsollContracts, TESTNET, Tier } from "../src/index";

const config = { ...TESTNET, rpcUrl: "http://127.0.0.1:9" };
const sac = TESTNET.assets.PUSD!.sac;

type Sim = rpc.Api.SimulateTransactionResponse;

const simSuccess = (retval?: xdr.ScVal): Sim =>
  ({
    _parsed: true,
    id: "1",
    latestLedger: 100,
    events: [],
    transactionData: {},
    minResourceFee: "1234",
    ...(retval ? { result: { auth: [], retval } } : {}),
  }) as unknown as Sim;

const simError = (error: string): Sim =>
  ({ _parsed: true, id: "1", latestLedger: 100, events: [], error }) as unknown as Sim;

describe("dry-run simulation mode", () => {
  it("simulates a prepared transaction without broadcasting", async () => {
    const client = new PlimsollContracts(config);
    const source = Keypair.random().publicKey();
    vi.spyOn(client.server, "getAccount").mockResolvedValue(new Account(source, "1"));
    vi.spyOn(client.server, "prepareTransaction").mockImplementation(async (tx) => tx as never);
    const prepared = await client.prepareListAsset(source, sac);

    vi.spyOn(client.server, "simulateTransaction").mockResolvedValue(
      simSuccess(nativeToScVal(true)),
    );
    const send = vi.spyOn(client.server, "sendTransaction");

    const result = await client.simulate(prepared);
    expect(result).toMatchObject({
      ok: true,
      result: true,
      error: undefined,
      minResourceFee: "1234",
    });
    expect(send).not.toHaveBeenCalled();
  });

  it("returns the contract error without throwing", async () => {
    const client = new PlimsollContracts(config);
    const source = Keypair.random().publicKey();
    vi.spyOn(client.server, "getAccount").mockResolvedValue(new Account(source, "1"));
    vi.spyOn(client.server, "prepareTransaction").mockImplementation(async (tx) => tx as never);
    const prepared = await client.prepareListAsset(source, sac);

    vi.spyOn(client.server, "simulateTransaction").mockResolvedValue(
      simError("HostError: Error(Contract, #2)"),
    );
    const send = vi.spyOn(client.server, "sendTransaction");

    const result = await client.simulatePrepared(prepared);
    expect(result.ok).toBe(false);
    expect(result.error).toContain("Error(Contract, #2)");
    expect(result.result).toBeNull();
    expect(send).not.toHaveBeenCalled();
  });

  it("simulates a bare operation with a caller source without broadcasting", async () => {
    const client = new PlimsollContracts(config);
    const source = Keypair.random().publicKey();
    const getAccount = vi
      .spyOn(client.server, "getAccount")
      .mockResolvedValue(new Account(source, "7"));
    const sim = vi
      .spyOn(client.server, "simulateTransaction")
      .mockResolvedValue(simSuccess(nativeToScVal(42)));
    const send = vi.spyOn(client.server, "sendTransaction");

    const op = client.ledger.call("is_covered", nativeToScVal(sac, { type: "address" }));
    const result = await client.simulateOperation(op, { source });
    expect(result.ok).toBe(true);
    expect(result.result).toBe(42n);
    expect(getAccount).toHaveBeenCalledWith(source);
    expect(sim).toHaveBeenCalledOnce();
    expect(send).not.toHaveBeenCalled();
  });

  it("simulates a bare operation without a source using a throwaway account", async () => {
    const client = new PlimsollContracts(config);
    const getAccount = vi.spyOn(client.server, "getAccount");
    vi.spyOn(client.server, "simulateTransaction").mockResolvedValue(simSuccess());
    const op = client.ledger.call("ledger_admin");
    const result = await client.simulate(op);
    expect(result.ok).toBe(true);
    expect(result.result).toBeNull();
    expect(getAccount).not.toHaveBeenCalled();
  });

  it("reports an RPC exception as a failed simulation", async () => {
    const client = new PlimsollContracts(config);
    vi.spyOn(client.server, "simulateTransaction").mockRejectedValue(new Error("RPC down"));
    const op = client.ledger.call("ledger_admin");
    const result = await client.simulate(op);
    expect(result.ok).toBe(false);
    expect(result.error).toBe("RPC down");
    expect(result.minResourceFee).toBe("0");
  });

  it("also works on CoveredVaultClient through the shared contract client", async () => {
    const { CoveredVaultClient } = await import("../src/index");
    const vault = new CoveredVaultClient(config, TESTNET.coveredVaultId);
    vi.spyOn(vault.server, "getAccount").mockResolvedValue(
      new Account(Keypair.random().publicKey(), "1"),
    );
    vi.spyOn(vault.server, "prepareTransaction").mockImplementation(async (tx) => tx as never);
    const source = Keypair.random().publicKey();
    const prepared = await vault.prepareDeposit(source, 5n);
    vi.spyOn(vault.server, "simulateTransaction").mockResolvedValue(simSuccess());
    await expect(vault.simulate(prepared)).resolves.toMatchObject({ ok: true });
  });
});

// Reference Tier so the import is used in strict builds.
void Tier;
