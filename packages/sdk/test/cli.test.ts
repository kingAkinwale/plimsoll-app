import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import {
  CliUsageError,
  formatCliError,
  networkConfig,
  parseArgs,
  parseAsOf,
  parseTier,
  resolveAsset,
  runCli,
  type CliContracts,
  type CliIO,
} from "../src/cli";
import { ContractCallError } from "../src/contract";
import { TESTNET } from "../src/networks";
import {
  Role,
  Tier,
  type AssetMeta,
  type Coverage,
  type NetworkConfig,
  type ReporterInfo,
} from "../src/types";
import { sha256Hex } from "../src/verify";

const PUSD = TESTNET.assets.PUSD!.sac;
const ISSUER = TESTNET.assets.PUSD!.issuer;
const NOW = 1_800_000_000;

const META: AssetMeta = { code: "PUSD", issuer: ISSUER, displayName: "PUSD" };

const COVERAGE: Coverage = {
  bps: 10_200,
  supply: 10_000_000_000_000n,
  reserves: 10_200_000_000_000n,
  tier: Tier.IssuerSigned,
  supplyLedger: 5_034_657,
  supplyTimestamp: NOW - 7_200,
  reportAsOf: NOW - 3_600,
};

const REPORTER_INFO: ReporterInfo = {
  role: Role.Auditor,
  name: "Acme Audit LLP",
  addedAt: NOW - 86_400,
};

function makeContracts(overrides: Partial<CliContracts> = {}): CliContracts {
  return {
    coverage: vi.fn(async () => null),
    getAssetMetadata: vi.fn(async () => META),
    getReporter: vi.fn(async () => null),
    preparePostReserve: vi.fn(async () => "AAAA_PREPARED"),
    submit: vi.fn(async () => "ab".repeat(32)),
    ...overrides,
  };
}

function capture(overrides: Partial<CliIO> = {}) {
  const out: string[] = [];
  const err: string[] = [];
  const io: Partial<CliIO> = {
    out: (line) => out.push(line),
    err: (line) => err.push(line),
    readFile: () => new Uint8Array(),
    readStdin: async () => "",
    now: () => NOW,
    env: {},
    ...overrides,
  };
  return {
    io,
    out,
    err,
    stdout: () => out.join("\n"),
    stderr: () => err.join("\n"),
  };
}

describe("parseTier", () => {
  it("accepts tier names, indexer names and numbers", () => {
    expect(parseTier("transcribed")).toBe(Tier.Transcribed);
    expect(parseTier("1")).toBe(Tier.Transcribed);
    expect(parseTier("issuer-signed")).toBe(Tier.IssuerSigned);
    expect(parseTier("issuer_signed")).toBe(Tier.IssuerSigned);
    expect(parseTier("Issuer Signed")).toBe(Tier.IssuerSigned);
    expect(parseTier("2")).toBe(Tier.IssuerSigned);
    expect(parseTier("auditor-signed")).toBe(Tier.AuditorSigned);
    expect(parseTier("auditor_signed")).toBe(Tier.AuditorSigned);
    expect(parseTier("3")).toBe(Tier.AuditorSigned);
  });

  it("rejects unknown tiers", () => {
    expect(() => parseTier("gold")).toThrow(CliUsageError);
  });
});

describe("parseAsOf", () => {
  it("parses Unix seconds and ISO dates", () => {
    expect(parseAsOf("0")).toBe(0);
    expect(parseAsOf("1791158400")).toBe(1_791_158_400);
    expect(parseAsOf("2026-10-05")).toBe(Date.UTC(2026, 9, 5) / 1000);
    expect(parseAsOf("2026-10-05T12:30:00Z")).toBe(Date.UTC(2026, 9, 5, 12, 30, 0) / 1000);
    expect(parseAsOf("2026-10-05 12:30:00")).toBe(Date.UTC(2026, 9, 5, 12, 30, 0) / 1000);
  });

  it("rejects other text", () => {
    for (const bad of ["", "yesterday", "-1", "1.5", "2026-13-40"]) {
      expect(() => parseAsOf(bad), bad).toThrow(CliUsageError);
    }
  });
});

describe("resolveAsset", () => {
  it("maps a known code to its testnet SAC, ignoring case", () => {
    expect(resolveAsset("PUSD")).toEqual({ sac: PUSD, code: "PUSD" });
    expect(resolveAsset("pusd")).toEqual({ sac: PUSD, code: "PUSD" });
  });

  it("passes a valid contract address through", () => {
    expect(resolveAsset(PUSD)).toEqual({ sac: PUSD, code: null });
  });

  it("rejects an unknown code or bad address", () => {
    expect(() => resolveAsset("NOPE")).toThrow(CliUsageError);
    expect(() => resolveAsset("GABC")).toThrow(CliUsageError);
  });
});

describe("networkConfig", () => {
  const empty = {
    rpcUrl: undefined,
    networkPassphrase: undefined,
    coverageLedgerId: undefined,
    reporterRegistryId: undefined,
  };

  it("defaults to the testnet deployment", () => {
    expect(networkConfig(empty, {})).toEqual({
      rpcUrl: TESTNET.rpcUrl,
      networkPassphrase: TESTNET.networkPassphrase,
      coverageLedgerId: TESTNET.coverageLedgerId,
      reporterRegistryId: TESTNET.reporterRegistryId,
    });
  });

  it("lets flags win over environment variables, which win over defaults", () => {
    const config = networkConfig(
      { ...empty, rpcUrl: "http://flag.example" },
      {
        PLIMSOLL_RPC_URL: "http://env.example",
        PLIMSOLL_NETWORK_PASSPHRASE: "Env Passphrase",
        PLIMSOLL_COVERAGE_LEDGER_ID: "CENVLEDGER",
        PLIMSOLL_REPORTER_REGISTRY_ID: "CENVREGISTRY",
      },
    );
    expect(config).toEqual({
      rpcUrl: "http://flag.example",
      networkPassphrase: "Env Passphrase",
      coverageLedgerId: "CENVLEDGER",
      reporterRegistryId: "CENVREGISTRY",
    });
  });
});

describe("parseArgs", () => {
  it("returns help when no command is given", () => {
    expect(parseArgs([])).toEqual({ command: "help" });
    expect(parseArgs(["--help"])).toEqual({ command: "help" });
    expect(parseArgs(["help", "coverage"])).toEqual({ command: "help", topic: "coverage" });
    expect(parseArgs(["coverage", "--help"])).toEqual({ command: "help", topic: "coverage" });
  });

  it("parses coverage with defaults and options", () => {
    expect(parseArgs(["coverage", "PUSD"])).toMatchObject({
      command: "coverage",
      asset: "PUSD",
      tier: Tier.Transcribed,
      json: false,
    });
    expect(parseArgs(["coverage", "--tier=3", "PUSD", "--json"])).toMatchObject({
      command: "coverage",
      asset: "PUSD",
      tier: Tier.AuditorSigned,
      json: true,
    });
  });

  it("parses reporter and validates the address", () => {
    expect(parseArgs(["reporter", ISSUER])).toMatchObject({
      command: "reporter",
      address: ISSUER,
    });
    expect(() => parseArgs(["reporter", "not-an-address"])).toThrow(CliUsageError);
  });

  it("parses report options and defaults as-of to undefined", () => {
    const parsed = parseArgs([
      "report",
      "--reporter",
      ISSUER,
      "--asset",
      "PUSD",
      "--amount",
      "1,020,000.5",
      "--doc-hash",
      "AB".repeat(32),
      "--doc-uri",
      " https://example.com/r.pdf ",
    ]);
    expect(parsed).toMatchObject({
      command: "report",
      reporter: ISSUER,
      asset: "PUSD",
      amount: 10_200_005_000_000n,
      asOf: undefined,
      docHash: "ab".repeat(32),
      docFile: undefined,
      docUri: "https://example.com/r.pdf",
    });
  });

  it("parses report with a document file and as-of", () => {
    const parsed = parseArgs([
      "report",
      "--reporter",
      ISSUER,
      "--asset",
      PUSD,
      "--amount",
      "10",
      "--doc",
      "reserves.pdf",
      "--doc-uri",
      "ipfs://bafy",
      "--as-of",
      "2026-10-05",
    ]);
    expect(parsed).toMatchObject({
      command: "report",
      docFile: "reserves.pdf",
      docHash: undefined,
      asOf: Date.UTC(2026, 9, 5) / 1000,
    });
  });

  it("parses submit from an argument, file or stdin marker", () => {
    expect(parseArgs(["submit", "AAAA"])).toMatchObject({
      command: "submit",
      xdr: "AAAA",
      file: undefined,
    });
    expect(parseArgs(["submit", "--file", "signed.xdr"])).toMatchObject({
      command: "submit",
      xdr: undefined,
      file: "signed.xdr",
    });
    expect(parseArgs(["submit", "-"])).toMatchObject({ command: "submit", xdr: "-" });
  });

  it("rejects bad usage", () => {
    const bad: string[][] = [
      ["bogus"],
      ["help", "bogus"],
      ["version", "extra"],
      ["--version", "coverage"],
      ["coverage"],
      ["coverage", "PUSD", "extra"],
      ["coverage", "PUSD", "--tier", "gold"],
      ["coverage", "PUSD", "--tier"],
      ["coverage", "PUSD", "--json=yes"],
      ["coverage", "PUSD", "--doc", "x"],
      ["reporter"],
      ["reporter", ISSUER, "--tier", "2"],
      ["submit"],
      ["submit", "AAAA", "--file", "signed.xdr"],
      ["report"],
    ];
    for (const argv of bad) {
      expect(() => parseArgs(argv), argv.join(" ")).toThrow(CliUsageError);
    }
  });
});

describe("runCli coverage", () => {
  it("prints a readable summary from a covered reading", async () => {
    const contracts = makeContracts({
      coverage: vi.fn(async () => COVERAGE),
      getAssetMetadata: vi.fn(async () => META),
    });
    const cap = capture();
    const code = await runCli(["coverage", "PUSD"], {
      io: cap.io,
      createContracts: () => contracts,
    });

    expect(code).toBe(0);
    expect(contracts.coverage).toHaveBeenCalledWith(PUSD, Tier.Transcribed);
    expect(cap.stdout()).toContain("PUSD (C");
    expect(cap.stdout()).toContain("Coverage: 102.00%");
    expect(cap.stdout()).toContain("Status: covered");
    expect(cap.stdout()).toContain("Tier: Issuer-signed");
    expect(cap.stdout()).toContain("Reserves: 1,020,000");
    expect(cap.stdout()).toContain("Supply: 1,000,000");
    expect(cap.stdout()).toContain(`Report as of: ${new Date((NOW - 3_600) * 1000).toISOString()}`);
  });

  it("honours --tier and --json", async () => {
    const coverage = vi.fn(async () => COVERAGE);
    const contracts = makeContracts({ coverage });
    const cap = capture();
    const code = await runCli(["coverage", PUSD, "--tier", "issuer-signed", "--json"], {
      io: cap.io,
      createContracts: () => contracts,
    });

    expect(code).toBe(0);
    expect(coverage).toHaveBeenCalledWith(PUSD, Tier.IssuerSigned);
    const parsed = JSON.parse(cap.stdout()) as Record<string, unknown>;
    expect(parsed).toMatchObject({
      asset: PUSD,
      code: "PUSD",
      name: "PUSD",
      issuer: ISSUER,
      coverage: {
        bps: 10_200,
        percent: "102.00%",
        status: "covered",
        tier: Tier.IssuerSigned,
        tierLabel: "Issuer-signed",
        reserves: "10200000000000",
        supply: "10000000000000",
        supplyLedger: 5_034_657,
        supplyTimestamp: NOW - 7_200,
        reportAsOf: NOW - 3_600,
      },
    });
  });

  it("reports no reading when the ledger returns null", async () => {
    const contracts = makeContracts({ coverage: vi.fn(async () => null) });
    const human = capture();
    expect(
      await runCli(["coverage", "PUSD"], { io: human.io, createContracts: () => contracts }),
    ).toBe(0);
    expect(human.stdout()).toContain("Coverage: no reading");
    expect(human.stdout()).toContain("Status: unknown");

    const machine = capture();
    expect(
      await runCli(["coverage", "PUSD", "--json"], {
        io: machine.io,
        createContracts: () => contracts,
      }),
    ).toBe(0);
    expect(JSON.parse(machine.stdout())).toMatchObject({ coverage: null });
  });

  it("still prints the reading when metadata cannot be read", async () => {
    const contracts = makeContracts({
      coverage: vi.fn(async () => COVERAGE),
      getAssetMetadata: vi.fn(async () => {
        throw new Error("metadata unavailable");
      }),
    });
    const cap = capture();
    expect(
      await runCli(["coverage", "PUSD"], { io: cap.io, createContracts: () => contracts }),
    ).toBe(0);
    expect(cap.stdout()).toContain("PUSD (");
    expect(cap.stdout()).toContain("Coverage: 102.00%");
  });

  it("explains a contract error and exits 1", async () => {
    const contracts = makeContracts({
      coverage: vi.fn(async () => {
        throw new ContractCallError("coverage", "HostError: Error(Contract, #3)");
      }),
    });
    const cap = capture();
    const code = await runCli(["coverage", PUSD], {
      io: cap.io,
      createContracts: () => contracts,
    });
    expect(code).toBe(1);
    expect(cap.stderr()).toContain("not listed on the coverage ledger");
  });

  it("returns exit code 2 for bad usage", async () => {
    const cap = capture();
    const code = await runCli(["coverage", "NOPE"], {
      io: cap.io,
      createContracts: () => makeContracts(),
    });
    expect(code).toBe(2);
    expect(cap.stderr()).toContain("error:");
    expect(cap.stderr()).toContain("plimsoll help");
  });

  it("passes network flags and environment variables to the client factory", async () => {
    let seen: NetworkConfig | undefined;
    const contracts = makeContracts({ coverage: vi.fn(async () => COVERAGE) });
    const cap = capture({ env: { PLIMSOLL_REPORTER_REGISTRY_ID: "CREG" } });
    await runCli(
      [
        "coverage",
        PUSD,
        "--rpc-url",
        "http://rpc.example",
        "--passphrase",
        "Pass",
        "--coverage-ledger",
        "CLEDGER",
      ],
      {
        io: cap.io,
        createContracts: (config) => {
          seen = config;
          return contracts;
        },
      },
    );
    expect(seen).toEqual({
      rpcUrl: "http://rpc.example",
      networkPassphrase: "Pass",
      coverageLedgerId: "CLEDGER",
      reporterRegistryId: "CREG",
    });
  });
});

describe("runCli reporter", () => {
  it("prints a registered reporter and its role", async () => {
    const contracts = makeContracts({ getReporter: vi.fn(async () => REPORTER_INFO) });
    const cap = capture();
    const code = await runCli(["reporter", ISSUER], {
      io: cap.io,
      createContracts: () => contracts,
    });
    expect(code).toBe(0);
    expect(contracts.getReporter).toHaveBeenCalledWith(ISSUER);
    expect(cap.stdout()).toContain("Name: Acme Audit LLP");
    expect(cap.stdout()).toContain("Role: Auditor");
    expect(cap.stdout()).toContain(
      `Registered: ${new Date(REPORTER_INFO.addedAt * 1000).toISOString()}`,
    );
  });

  it("prints JSON for a registered reporter", async () => {
    const contracts = makeContracts({ getReporter: vi.fn(async () => REPORTER_INFO) });
    const cap = capture();
    const code = await runCli(["reporter", ISSUER, "--json"], {
      io: cap.io,
      createContracts: () => contracts,
    });
    expect(code).toBe(0);
    expect(JSON.parse(cap.stdout())).toEqual({
      address: ISSUER,
      registered: true,
      name: "Acme Audit LLP",
      role: Role.Auditor,
      roleLabel: "Auditor",
      addedAt: REPORTER_INFO.addedAt,
      addedAtIso: new Date(REPORTER_INFO.addedAt * 1000).toISOString(),
    });
  });

  it("says when the address is not registered and exits 1", async () => {
    const contracts = makeContracts({ getReporter: vi.fn(async () => null) });
    const human = capture();
    expect(
      await runCli(["reporter", ISSUER], { io: human.io, createContracts: () => contracts }),
    ).toBe(1);
    expect(human.stdout()).toContain("is not a registered reporter");
    expect(human.stdout()).toContain("Issuers can still post reports");

    const machine = capture();
    expect(
      await runCli(["reporter", ISSUER, "--json"], {
        io: machine.io,
        createContracts: () => contracts,
      }),
    ).toBe(1);
    expect(JSON.parse(machine.stdout())).toEqual({ address: ISSUER, registered: false });
  });

  it("uses the registry error message for a registry contract error", async () => {
    const contracts = makeContracts({
      getReporter: vi.fn(async () => {
        throw new ContractCallError("get_reporter", "HostError: Error(Contract, #1)");
      }),
    });
    const cap = capture();
    expect(
      await runCli(["reporter", ISSUER], { io: cap.io, createContracts: () => contracts }),
    ).toBe(1);
    expect(cap.stderr()).toContain("not a registered reporter");
  });
});

describe("runCli report", () => {
  const bytes = new TextEncoder().encode("reserve report bytes");

  it("hashes a local document and prints the unsigned XDR", async () => {
    const prepare = vi.fn(async () => "AAAA_PREPARED");
    const contracts = makeContracts({ preparePostReserve: prepare });
    const cap = capture({
      readFile: (path) => {
        expect(path).toBe("reserves.pdf");
        return bytes;
      },
    });

    const code = await runCli(
      [
        "report",
        "--reporter",
        ISSUER,
        "--asset",
        "PUSD",
        "--amount",
        "1,020,000.5",
        "--doc",
        "reserves.pdf",
        "--doc-uri",
        "https://example.com/reserves.pdf",
        "--as-of",
        "2026-10-05",
      ],
      { io: cap.io, createContracts: () => contracts },
    );

    expect(code).toBe(0);
    expect(prepare).toHaveBeenCalledWith({
      reporter: ISSUER,
      sac: PUSD,
      amount: 10_200_005_000_000n,
      asOf: Date.UTC(2026, 9, 5) / 1000,
      docHash: await sha256Hex(bytes),
      docUri: "https://example.com/reserves.pdf",
    });
    expect(cap.stdout()).toContain("Asset: PUSD (C");
    expect(cap.stdout()).toContain("Amount: 1,020,000.5");
    expect(cap.stdout()).toContain(`Document hash: ${await sha256Hex(bytes)}`);
    expect(cap.stdout()).toContain("Unsigned transaction XDR:\nAAAA_PREPARED");
  });

  it("accepts an explicit doc hash and defaults as-of to now", async () => {
    const prepare = vi.fn(async () => "AAAA_PREPARED");
    const contracts = makeContracts({ preparePostReserve: prepare });
    const cap = capture();
    const hash = "CD".repeat(32);

    const code = await runCli(
      [
        "report",
        "--reporter",
        ISSUER,
        "--asset",
        PUSD,
        "--amount",
        "10",
        "--doc-hash",
        hash,
        "--doc-uri",
        "ipfs://bafy",
        "--json",
      ],
      { io: cap.io, createContracts: () => contracts },
    );

    expect(code).toBe(0);
    expect(prepare).toHaveBeenCalledWith({
      reporter: ISSUER,
      sac: PUSD,
      amount: 100_000_000n,
      asOf: NOW,
      docHash: hash.toLowerCase(),
      docUri: "ipfs://bafy",
    });
    expect(JSON.parse(cap.stdout())).toEqual({
      reporter: ISSUER,
      asset: PUSD,
      assetCode: "PUSD",
      amount: "100000000",
      asOf: NOW,
      docHash: hash.toLowerCase(),
      docUri: "ipfs://bafy",
      xdr: "AAAA_PREPARED",
    });
  });

  it("explains a contract error from prepare and exits 1", async () => {
    const contracts = makeContracts({
      preparePostReserve: vi.fn(async () => {
        throw new ContractCallError("prepare", "HostError: Error(Contract, #12)");
      }),
    });
    const cap = capture();
    const code = await runCli(
      [
        "report",
        "--reporter",
        ISSUER,
        "--asset",
        PUSD,
        "--amount",
        "10",
        "--doc-hash",
        "ab".repeat(32),
        "--doc-uri",
        "https://example.com/r.pdf",
      ],
      { io: cap.io, createContracts: () => contracts },
    );
    expect(code).toBe(1);
    expect(cap.stderr()).toContain("outside 0.01% to 10,000%");
  });

  it("rejects invalid report options with exit code 2", async () => {
    const bad: string[][] = [
      ["report", "--reporter", ISSUER, "--asset", "PUSD"],
      [
        "report",
        "--reporter",
        "bad",
        "--asset",
        "PUSD",
        "--amount",
        "1",
        "--doc-hash",
        "ab".repeat(32),
        "--doc-uri",
        "https://example.com/r.pdf",
      ],
      [
        "report",
        "--reporter",
        ISSUER,
        "--asset",
        "PUSD",
        "--amount",
        "abc",
        "--doc-hash",
        "ab".repeat(32),
        "--doc-uri",
        "https://example.com/r.pdf",
      ],
      [
        "report",
        "--reporter",
        ISSUER,
        "--asset",
        "PUSD",
        "--amount",
        "1",
        "--doc-hash",
        "xyz",
        "--doc-uri",
        "https://example.com/r.pdf",
      ],
      [
        "report",
        "--reporter",
        ISSUER,
        "--asset",
        "PUSD",
        "--amount",
        "1",
        "--doc-hash",
        "ab".repeat(32),
        "--doc-uri",
        "http://example.com/r.pdf",
      ],
      [
        "report",
        "--reporter",
        ISSUER,
        "--asset",
        "PUSD",
        "--amount",
        "1",
        "--doc",
        "a.pdf",
        "--doc-hash",
        "ab".repeat(32),
        "--doc-uri",
        "https://example.com/r.pdf",
      ],
      [
        "report",
        "--reporter",
        ISSUER,
        "--asset",
        "PUSD",
        "--amount",
        "1",
        "--doc-hash",
        "ab".repeat(32),
        "--doc-uri",
        "https://example.com/r.pdf",
        "--as-of",
        "yesterday",
      ],
    ];
    for (const argv of bad) {
      const cap = capture();
      const code = await runCli(argv, {
        io: cap.io,
        createContracts: () => makeContracts(),
      });
      expect(code, argv.join(" ")).toBe(2);
    }
  });

  it("does not accept a secret key option", async () => {
    const cap = capture();
    const code = await runCli(
      [
        "report",
        "--reporter",
        ISSUER,
        "--asset",
        "PUSD",
        "--amount",
        "1",
        "--doc-hash",
        "ab".repeat(32),
        "--doc-uri",
        "https://example.com/r.pdf",
        "--secret",
        "S...",
      ],
      { io: cap.io, createContracts: () => makeContracts() },
    );
    expect(code).toBe(2);
    expect(cap.stderr()).toContain("Unknown option --secret");
  });
});

describe("runCli submit", () => {
  it("submits a signed XDR argument and prints the hash", async () => {
    const submit = vi.fn(async () => "hash123");
    const contracts = makeContracts({ submit });
    const cap = capture();
    const code = await runCli(["submit", "  SIGNED_XDR  "], {
      io: cap.io,
      createContracts: () => contracts,
    });
    expect(code).toBe(0);
    expect(submit).toHaveBeenCalledWith("SIGNED_XDR");
    expect(cap.stdout()).toBe("Transaction hash: hash123");
  });

  it("reads a signed XDR from --file", async () => {
    const submit = vi.fn(async () => "hash123");
    const contracts = makeContracts({ submit });
    const cap = capture({
      readFile: (path) => {
        expect(path).toBe("signed.xdr");
        return new TextEncoder().encode("FILE_XDR\n");
      },
    });
    const code = await runCli(["submit", "--file", "signed.xdr", "--json"], {
      io: cap.io,
      createContracts: () => contracts,
    });
    expect(code).toBe(0);
    expect(submit).toHaveBeenCalledWith("FILE_XDR");
    expect(JSON.parse(cap.stdout())).toEqual({ hash: "hash123" });
  });

  it("reads a signed XDR from stdin with -", async () => {
    const submit = vi.fn(async () => "hash123");
    const contracts = makeContracts({ submit });
    const cap = capture({ readStdin: async () => "STDIN_XDR\n" });
    const code = await runCli(["submit", "-"], {
      io: cap.io,
      createContracts: () => contracts,
    });
    expect(code).toBe(0);
    expect(submit).toHaveBeenCalledWith("STDIN_XDR");
  });

  it("rejects an empty signed XDR with exit code 2", async () => {
    const cap = capture({ readStdin: async () => "  \n" });
    const code = await runCli(["submit", "-"], {
      io: cap.io,
      createContracts: () => makeContracts(),
    });
    expect(code).toBe(2);
    expect(cap.stderr()).toContain("empty");
  });

  it("returns exit code 1 when submission fails", async () => {
    const contracts = makeContracts({
      submit: vi.fn(async () => {
        throw new ContractCallError("submit", "transaction abcd FAILED");
      }),
    });
    const cap = capture();
    const code = await runCli(["submit", "SIGNED_XDR"], {
      io: cap.io,
      createContracts: () => contracts,
    });
    expect(code).toBe(1);
    expect(cap.stderr()).toContain("transaction abcd FAILED");
  });
});

describe("runCli help and version", () => {
  it("prints general and per-command help", async () => {
    const general = capture();
    expect(await runCli(["help"], { io: general.io })).toBe(0);
    expect(general.stdout()).toContain("plimsoll — Plimsoll coverage CLI");
    expect(general.stdout()).toContain("Exit codes: 0 success, 1 command failed, 2 invalid usage.");

    const topic = capture();
    expect(await runCli(["coverage", "--help"], { io: topic.io })).toBe(0);
    expect(topic.stdout()).toContain("Usage: plimsoll coverage");
    expect(topic.stdout()).not.toContain("plimsoll — Plimsoll coverage CLI");

    const report = capture();
    expect(await runCli(["help", "report"], { io: report.io })).toBe(0);
    expect(report.stdout()).toContain("--doc-uri");
  });

  it("prints the package version", async () => {
    const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as {
      version: string;
    };

    const command = capture();
    expect(await runCli(["version"], { io: command.io })).toBe(0);
    expect(command.stdout()).toBe(pkg.version);

    const flag = capture();
    expect(await runCli(["-v"], { io: flag.io })).toBe(0);
    expect(flag.stdout()).toBe(pkg.version);

    const long = capture();
    expect(await runCli(["--version"], { io: long.io })).toBe(0);
    expect(long.stdout()).toBe(pkg.version);
  });
});

describe("formatCliError", () => {
  it("adds the role-appropriate contract error message", () => {
    expect(
      formatCliError(new ContractCallError("get_reporter", "HostError: Error(Contract, #1)")),
    ).toContain("not a registered reporter");
    expect(
      formatCliError(new ContractCallError("coverage", "HostError: Error(Contract, #3)")),
    ).toContain("not listed");
    expect(formatCliError(new Error("boom"))).toBe("boom");
    expect(formatCliError("plain")).toBe("plain");
  });
});
