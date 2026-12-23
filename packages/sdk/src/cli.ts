#!/usr/bin/env node
import { StrKey } from "@stellar/stellar-sdk";
import { readFileSync, realpathSync } from "node:fs";
import process, { argv, env, stderr, stdin, stdout } from "node:process";
import { fileURLToPath } from "node:url";
import { ContractCallError, PlimsollContracts, type PrepareOptions } from "./contract";
import { validateDocUri } from "./doc-uri";
import { describeError } from "./errors";
import {
  bpsToPercent,
  coverageStatus,
  formatUnits,
  parseUnits,
  roleLabel,
  tierLabel,
} from "./format";
import { TESTNET } from "./networks";
import {
  Tier,
  type AssetMeta,
  type Coverage,
  type NetworkConfig,
  type ReporterInfo,
} from "./types";
import { sha256Hex } from "./verify";

/** Invalid command-line usage. `runCli` returns exit code 2 for it. */
export class CliUsageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CliUsageError";
  }
}

/** The parts of the network configuration a command may override. */
export interface NetworkOverrides {
  rpcUrl: string | undefined;
  networkPassphrase: string | undefined;
  coverageLedgerId: string | undefined;
  reporterRegistryId: string | undefined;
}

/** The contract client the CLI needs. Tests inject a fake implementation. */
export interface CliContracts {
  coverage(sac: string, minTier: Tier): Promise<Coverage | null>;
  getAssetMetadata(sac: string): Promise<AssetMeta>;
  getReporter(address: string): Promise<ReporterInfo | null>;
  preparePostReserve(
    args: {
      reporter: string;
      sac: string;
      amount: bigint;
      asOf: number;
      docHash: string;
      docUri: string;
    },
    opts?: PrepareOptions,
  ): Promise<string>;
  submit(signedXdr: string): Promise<string>;
}

/** Output and input hooks, so command tests stay offline. */
export interface CliIO {
  out(text: string): void;
  err(text: string): void;
  readFile(path: string): Uint8Array;
  readStdin(): Promise<string>;
  /** Current Unix time in seconds. */
  now(): number;
  env: Record<string, string | undefined>;
}

export interface CliDeps {
  io?: Partial<CliIO>;
  createContracts?: (config: NetworkConfig) => CliContracts;
}

interface BaseCommand {
  json: boolean;
  network: NetworkOverrides;
}

export type CliCommand =
  | { command: "help"; topic?: string }
  | { command: "version" }
  | ({ command: "coverage"; asset: string; tier: Tier } & BaseCommand)
  | ({ command: "reporter"; address: string } & BaseCommand)
  | ({
      command: "report";
      reporter: string;
      asset: string;
      amount: bigint;
      asOf: number | undefined;
      docHash: string | undefined;
      docFile: string | undefined;
      docUri: string;
    } & BaseCommand)
  | ({ command: "submit"; xdr: string | undefined; file: string | undefined } & BaseCommand);

const COMMANDS = ["coverage", "reporter", "report", "submit"] as const;
type CommandName = (typeof COMMANDS)[number];

const NETWORK_FLAGS = [
  "--rpc-url",
  "--passphrase",
  "--coverage-ledger",
  "--reporter-registry",
] as const;

const VALUE_FLAGS = new Set<string>([
  ...NETWORK_FLAGS,
  "--tier",
  "--reporter",
  "--asset",
  "--amount",
  "--as-of",
  "--doc",
  "--doc-hash",
  "--doc-uri",
  "--file",
]);

const BOOLEAN_FLAGS = new Set<string>(["--json", "--help", "--version"]);

interface RawArgs {
  positionals: string[];
  values: Map<string, string>;
  booleans: Set<string>;
}

function readRaw(argv: string[]): RawArgs {
  const positionals: string[] = [];
  const values = new Map<string, string>();
  const booleans = new Set<string>();
  let literal = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === undefined) continue;
    if (literal) {
      positionals.push(arg);
      continue;
    }
    if (arg === "--") {
      literal = true;
      continue;
    }
    if (!arg.startsWith("-") || arg === "-") {
      positionals.push(arg);
      continue;
    }

    let name = arg;
    let inline: string | undefined;
    if (arg.startsWith("--")) {
      const eq = arg.indexOf("=");
      if (eq !== -1) {
        name = arg.slice(0, eq);
        inline = arg.slice(eq + 1);
      }
    }
    if (name === "-h") name = "--help";
    if (name === "-v") name = "--version";

    if (BOOLEAN_FLAGS.has(name)) {
      if (inline !== undefined) {
        throw new CliUsageError(`Option ${name} does not take a value.`);
      }
      booleans.add(name);
      continue;
    }
    if (VALUE_FLAGS.has(name)) {
      let value: string;
      if (inline !== undefined) {
        value = inline;
      } else {
        const next = argv[i + 1];
        if (next === undefined) {
          throw new CliUsageError(`Option ${name} needs a value.`);
        }
        value = next;
        i++;
      }
      values.set(name, value);
      continue;
    }
    throw new CliUsageError(`Unknown option ${name}.`);
  }

  return { positionals, values, booleans };
}

function checkFlags(raw: RawArgs, allowed: readonly string[]): void {
  for (const name of raw.values.keys()) {
    if (!allowed.includes(name)) {
      throw new CliUsageError(`Option ${name} is not valid for this command.`);
    }
  }
}

function readNetwork(values: Map<string, string>): NetworkOverrides {
  return {
    rpcUrl: values.get("--rpc-url"),
    networkPassphrase: values.get("--passphrase"),
    coverageLedgerId: values.get("--coverage-ledger"),
    reporterRegistryId: values.get("--reporter-registry"),
  };
}

function required(values: Map<string, string>, name: string): string {
  const value = values.get(name);
  if (value === undefined || value === "") {
    throw new CliUsageError(`Missing required option ${name}.`);
  }
  return value;
}

/** Resolves the configured network, applying overrides and then environment variables. */
export function networkConfig(
  overrides: NetworkOverrides,
  environment: Record<string, string | undefined> = env,
): NetworkConfig {
  return {
    rpcUrl: overrides.rpcUrl ?? environment.PLIMSOLL_RPC_URL ?? TESTNET.rpcUrl,
    networkPassphrase:
      overrides.networkPassphrase ??
      environment.PLIMSOLL_NETWORK_PASSPHRASE ??
      TESTNET.networkPassphrase,
    coverageLedgerId:
      overrides.coverageLedgerId ??
      environment.PLIMSOLL_COVERAGE_LEDGER_ID ??
      TESTNET.coverageLedgerId,
    reporterRegistryId:
      overrides.reporterRegistryId ??
      environment.PLIMSOLL_REPORTER_REGISTRY_ID ??
      TESTNET.reporterRegistryId,
  };
}

/** Parses a tier name or number. */
export function parseTier(value: string): Tier {
  const key = value
    .trim()
    .toLowerCase()
    .replace(/[\s_-]/g, "");
  switch (key) {
    case "1":
    case "transcribed":
      return Tier.Transcribed;
    case "2":
    case "issuersigned":
      return Tier.IssuerSigned;
    case "3":
    case "auditorsigned":
      return Tier.AuditorSigned;
    default:
      throw new CliUsageError(
        `Unknown tier "${value}". Use transcribed, issuer-signed or auditor-signed.`,
      );
  }
}

/** Parses a Unix timestamp in seconds or an ISO 8601 date. */
export function parseAsOf(value: string): number {
  const clean = value.trim();
  if (/^\d+$/.test(clean)) {
    const seconds = Number(clean);
    if (Number.isSafeInteger(seconds)) return seconds;
  }
  const iso = /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/;
  if (iso.test(clean)) {
    const ms = Date.parse(clean.replace(" ", "T"));
    if (Number.isFinite(ms)) {
      const seconds = Math.floor(ms / 1000);
      if (seconds >= 0) return seconds;
    }
  }
  throw new CliUsageError(
    `Invalid --as-of "${value}". Use Unix seconds or an ISO 8601 date, e.g. 2026-10-05.`,
  );
}

/** A SAC address or a known testnet asset code, resolved to a SAC address. */
export interface ResolvedAsset {
  sac: string;
  code: string | null;
}

export function resolveAsset(
  input: string,
  assets: Record<string, { code: string; sac: string }> = TESTNET.assets,
): ResolvedAsset {
  const clean = input.trim();
  const known = assets[clean.toUpperCase()];
  if (known) return { sac: known.sac, code: known.code };
  if (StrKey.isValidContract(clean)) return { sac: clean, code: null };
  const names = Object.keys(assets).join(", ");
  throw new CliUsageError(
    `"${input}" is not a Stellar Asset Contract address or a known asset code (${names}).`,
  );
}

/** Parses argv into a typed command. Throws `CliUsageError` on bad usage. */
export function parseArgs(argv: string[]): CliCommand {
  const raw = readRaw(argv);

  if (raw.booleans.has("--version")) {
    if (raw.positionals.length > 0) {
      throw new CliUsageError("--version does not take a command.");
    }
    return { command: "version" };
  }

  const first = raw.positionals[0];
  if (first === undefined) return { command: "help" };

  if (first === "help") {
    const topic = raw.positionals[1];
    if (raw.positionals.length > 2) {
      throw new CliUsageError("help takes at most one command name.");
    }
    if (topic !== undefined && !(COMMANDS as readonly string[]).includes(topic)) {
      throw new CliUsageError(`Unknown command "${topic}".`);
    }
    return topic === undefined ? { command: "help" } : { command: "help", topic };
  }

  if (first === "version") {
    if (raw.positionals.length > 1) {
      throw new CliUsageError("version takes no arguments.");
    }
    return { command: "version" };
  }

  if (!(COMMANDS as readonly string[]).includes(first)) {
    throw new CliUsageError(`Unknown command "${first}".`);
  }
  const name = first as CommandName;

  if (raw.booleans.has("--help")) return { command: "help", topic: name };

  const rest = raw.positionals.slice(1);
  const json = raw.booleans.has("--json");
  const network = readNetwork(raw.values);

  switch (name) {
    case "coverage": {
      checkFlags(raw, [...NETWORK_FLAGS, "--tier"]);
      if (rest.length !== 1) {
        throw new CliUsageError(
          "coverage needs one asset: a SAC address or a known code such as PUSD.",
        );
      }
      const asset = rest[0];
      if (asset === undefined) throw new CliUsageError("coverage needs an asset.");
      const tierRaw = raw.values.get("--tier");
      const tier = tierRaw === undefined ? Tier.Transcribed : parseTier(tierRaw);
      return { command: "coverage", asset, tier, json, network };
    }
    case "reporter": {
      checkFlags(raw, [...NETWORK_FLAGS]);
      if (rest.length !== 1) {
        throw new CliUsageError("reporter needs one Stellar address (G...).");
      }
      const address = rest[0];
      if (address === undefined) throw new CliUsageError("reporter needs an address.");
      if (!StrKey.isValidEd25519PublicKey(address)) {
        throw new CliUsageError(`"${address}" is not a valid Stellar public key (G...).`);
      }
      return { command: "reporter", address, json, network };
    }
    case "report": {
      checkFlags(raw, [
        ...NETWORK_FLAGS,
        "--reporter",
        "--asset",
        "--amount",
        "--as-of",
        "--doc",
        "--doc-hash",
        "--doc-uri",
      ]);
      if (rest.length !== 0) {
        throw new CliUsageError("report takes options only; run 'plimsoll help report'.");
      }
      const reporter = required(raw.values, "--reporter");
      if (!StrKey.isValidEd25519PublicKey(reporter)) {
        throw new CliUsageError(`"${reporter}" is not a valid Stellar public key (G...).`);
      }
      const asset = required(raw.values, "--asset");
      const amountText = required(raw.values, "--amount");
      let amount: bigint;
      try {
        amount = parseUnits(amountText);
      } catch (err) {
        throw new CliUsageError(
          `Invalid --amount "${amountText}": ${err instanceof Error ? err.message : String(err)}`,
        );
      }
      const docUriRaw = required(raw.values, "--doc-uri");
      const uri = validateDocUri(docUriRaw);
      if (!uri.valid) {
        throw new CliUsageError(`Invalid --doc-uri: ${uri.message}`);
      }
      const docFile = raw.values.get("--doc");
      const docHashRaw = raw.values.get("--doc-hash");
      if ((docFile === undefined) === (docHashRaw === undefined)) {
        throw new CliUsageError("Give exactly one of --doc <file> or --doc-hash <64-hex>.");
      }
      if (docFile !== undefined && docFile.trim() === "") {
        throw new CliUsageError("--doc needs a file path.");
      }
      let docHash: string | undefined;
      if (docHashRaw !== undefined) {
        if (!/^[0-9a-fA-F]{64}$/.test(docHashRaw)) {
          throw new CliUsageError("--doc-hash must be 64 hexadecimal characters.");
        }
        docHash = docHashRaw.toLowerCase();
      }
      const asOfRaw = raw.values.get("--as-of");
      const asOf = asOfRaw === undefined ? undefined : parseAsOf(asOfRaw);
      return {
        command: "report",
        reporter,
        asset,
        amount,
        asOf,
        docHash,
        docFile,
        docUri: uri.uri,
        json,
        network,
      };
    }
    case "submit": {
      checkFlags(raw, [...NETWORK_FLAGS, "--file"]);
      if (rest.length > 1) {
        throw new CliUsageError(
          "submit takes one signed transaction XDR, --file <path>, or - for stdin.",
        );
      }
      const xdr = rest[0];
      const file = raw.values.get("--file");
      if (xdr !== undefined && file !== undefined) {
        throw new CliUsageError("Give either a signed transaction XDR or --file, not both.");
      }
      if (xdr === undefined && file === undefined) {
        throw new CliUsageError("submit needs a signed transaction XDR, --file <path>, or -.");
      }
      return { command: "submit", xdr, file, json, network };
    }
  }
}

function commonHelp(): string {
  return [
    "plimsoll — Plimsoll coverage CLI",
    "",
    "Usage:",
    "  plimsoll coverage <asset> [--tier <tier>] [--json]",
    "  plimsoll reporter <address> [--json]",
    "  plimsoll report --reporter <G...> --asset <asset> --amount <units>",
    "      (--doc <file> | --doc-hash <hex>) --doc-uri <uri>",
    "      [--as-of <time>] [--json]",
    "  plimsoll submit <xdr | -> [--json]",
    "  plimsoll submit --file <path> [--json]",
    "  plimsoll help [command]",
    "  plimsoll version",
    "",
    "Commands:",
    "  coverage   Query the coverage ledger for an asset's reserve ratio.",
    "  reporter   Check whether an address is a registered reporter, and its role.",
    "  report     Prepare an unsigned post_reserve transaction for an asset.",
    "  submit     Submit a signed transaction and print its hash.",
    "",
    "Asset: a Stellar Asset Contract address (C...), or PUSD, USDC or QUSD on",
    "the testnet deployment.",
    "Tiers: transcribed (default), issuer-signed, auditor-signed.",
    "",
    "Network options (also read from the environment):",
    "  --rpc-url <url>             PLIMSOLL_RPC_URL",
    "  --passphrase <text>         PLIMSOLL_NETWORK_PASSPHRASE",
    "  --coverage-ledger <id>      PLIMSOLL_COVERAGE_LEDGER_ID",
    "  --reporter-registry <id>    PLIMSOLL_REPORTER_REGISTRY_ID",
    "",
    "Other options:",
    "  --json                      Print machine-readable JSON.",
    "  -h, --help                  Show help.",
    "  -v, --version               Show the CLI version.",
    "",
    "Exit codes: 0 success, 1 command failed, 2 invalid usage.",
    "",
    "The CLI never asks for a secret key. `report` prints an unsigned transaction;",
    "sign it with your wallet or Stellar CLI, then pass the signed XDR to `submit`.",
  ].join("\n");
}

function topicHelp(topic: string): string {
  switch (topic) {
    case "coverage":
      return [
        "Usage: plimsoll coverage <asset> [--tier <tier>] [--json]",
        "",
        "Reads the coverage ledger and prints the ratio, status, tier, reserves",
        "and supply. <asset> is a SAC address or PUSD, USDC or QUSD on testnet.",
        "--tier picks the minimum report tier: transcribed (default),",
        "issuer-signed or auditor-signed.",
      ].join("\n");
    case "reporter":
      return [
        "Usage: plimsoll reporter <address> [--json]",
        "",
        "Reads the reporter registry. Prints the reporter's name, role and",
        "registration time, or says the address is not registered (exit 1).",
      ].join("\n");
    case "report":
      return [
        "Usage:",
        "  plimsoll report --reporter <G...> --asset <asset> --amount <units>",
        "      (--doc <file> | --doc-hash <hex>) --doc-uri <uri>",
        "      [--as-of <time>] [--json]",
        "",
        "Builds a post_reserve transaction and prints the unsigned XDR. It never",
        "reads a secret key.",
        "  --amount is in whole asset units and is converted to 7 decimals.",
        "  --doc hashes a local file; --doc-hash takes a 64-hex sha256 instead.",
        "  --doc-uri must be https:// or ipfs:// and at most 256 bytes.",
        "  --as-of is Unix seconds or an ISO date; the default is now.",
      ].join("\n");
    case "submit":
      return [
        "Usage:",
        "  plimsoll submit <xdr | -> [--json]",
        "  plimsoll submit --file <path> [--json]",
        "",
        "Submits a signed transaction to Soroban RPC, waits for it to land and",
        "prints the transaction hash. Use - to read the XDR from stdin.",
      ].join("\n");
    default:
      return commonHelp();
  }
}

function isoTime(seconds: number): string {
  return new Date(seconds * 1000).toISOString();
}

function knownCode(sac: string): string | undefined {
  return Object.values(TESTNET.assets).find((asset) => asset.sac === sac)?.code;
}

async function readStdinText(): Promise<string> {
  const chunks: Uint8Array[] = [];
  for await (const chunk of stdin) {
    if (typeof chunk === "string") chunks.push(new TextEncoder().encode(chunk));
    else chunks.push(new Uint8Array(chunk));
  }
  const size = chunks.reduce((total, chunk) => total + chunk.length, 0);
  const merged = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.length;
  }
  return new TextDecoder().decode(merged);
}

const defaultIO: CliIO = {
  out: (text) => {
    stdout.write(`${text}\n`);
  },
  err: (text) => {
    stderr.write(`${text}\n`);
  },
  readFile: (path) => readFileSync(path),
  readStdin: readStdinText,
  now: () => Math.floor(Date.now() / 1000),
  env,
};

function makeIO(partial: Partial<CliIO> | undefined): CliIO {
  return partial ? { ...defaultIO, ...partial } : defaultIO;
}

function contractsFor(network: NetworkOverrides, io: CliIO, deps: CliDeps): CliContracts {
  const config = networkConfig(network, io.env);
  const create = deps.createContracts ?? ((c: NetworkConfig) => new PlimsollContracts(c));
  return create(config);
}

function cliVersion(): string {
  try {
    const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as {
      version?: unknown;
    };
    return typeof pkg.version === "string" ? pkg.version : "0.0.0";
  } catch {
    return "0.0.0";
  }
}

/** Formats an error for the terminal, adding a contract error's default message. */
export function formatCliError(err: unknown): string {
  if (err instanceof ContractCallError) {
    if (err.code !== undefined) {
      const contract = err.method === "get_reporter" ? "registry" : "ledger";
      const described = describeError(err.code, contract);
      if (described && !err.message.includes(described)) {
        return `${err.message} — ${described}`;
      }
    }
    return err.message;
  }
  return err instanceof Error ? err.message : String(err);
}

async function runCoverage(
  cmd: Extract<CliCommand, { command: "coverage" }>,
  io: CliIO,
  deps: CliDeps,
): Promise<number> {
  const resolved = resolveAsset(cmd.asset);
  const sac = resolved.sac;
  const contracts = contractsFor(cmd.network, io, deps);
  const cov = await contracts.coverage(sac, cmd.tier);

  let meta: AssetMeta | undefined;
  try {
    meta = await contracts.getAssetMetadata(sac);
  } catch {
    meta = undefined;
  }
  const code = meta?.code ?? resolved.code ?? knownCode(sac) ?? null;
  const name = meta?.displayName ?? code ?? sac;
  const issuer = meta?.issuer ?? null;

  if (!cov) {
    if (cmd.json) {
      io.out(JSON.stringify({ asset: sac, code, name, issuer, coverage: null }, null, 2));
    } else {
      io.out(`${name} (${sac})`);
      io.out("Coverage: no reading");
      io.out("Status: unknown");
    }
    return 0;
  }

  const now = io.now();
  const status = coverageStatus(cov.bps, {
    report: now - cov.reportAsOf,
    supply: now - cov.supplyTimestamp,
  });
  const percent = bpsToPercent(cov.bps);

  if (cmd.json) {
    io.out(
      JSON.stringify(
        {
          asset: sac,
          code,
          name,
          issuer,
          coverage: {
            bps: cov.bps,
            percent,
            status,
            tier: cov.tier,
            tierLabel: tierLabel(cov.tier),
            reserves: cov.reserves.toString(),
            supply: cov.supply.toString(),
            supplyLedger: cov.supplyLedger,
            supplyTimestamp: cov.supplyTimestamp,
            reportAsOf: cov.reportAsOf,
          },
        },
        null,
        2,
      ),
    );
    return 0;
  }

  io.out(`${name} (${sac})`);
  io.out(`Coverage: ${percent ?? "nothing owed"}`);
  io.out(`Status: ${status}`);
  io.out(`Tier: ${tierLabel(cov.tier)}`);
  io.out(`Reserves: ${formatUnits(cov.reserves)}`);
  io.out(`Supply: ${formatUnits(cov.supply)}`);
  io.out(`Report as of: ${isoTime(cov.reportAsOf)}`);
  return 0;
}

async function runReporter(
  cmd: Extract<CliCommand, { command: "reporter" }>,
  io: CliIO,
  deps: CliDeps,
): Promise<number> {
  const contracts = contractsFor(cmd.network, io, deps);
  const info = await contracts.getReporter(cmd.address);

  if (!info) {
    if (cmd.json) {
      io.out(JSON.stringify({ address: cmd.address, registered: false }, null, 2));
    } else {
      io.out(`${cmd.address} is not a registered reporter.`);
      io.out("Issuers can still post reports for their own assets without registration.");
    }
    return 1;
  }

  if (cmd.json) {
    io.out(
      JSON.stringify(
        {
          address: cmd.address,
          registered: true,
          name: info.name,
          role: info.role,
          roleLabel: roleLabel(info.role),
          addedAt: info.addedAt,
          addedAtIso: isoTime(info.addedAt),
        },
        null,
        2,
      ),
    );
  } else {
    io.out(`Reporter: ${cmd.address}`);
    io.out(`Name: ${info.name}`);
    io.out(`Role: ${roleLabel(info.role)}`);
    io.out(`Registered: ${isoTime(info.addedAt)}`);
  }
  return 0;
}

async function runReport(
  cmd: Extract<CliCommand, { command: "report" }>,
  io: CliIO,
  deps: CliDeps,
): Promise<number> {
  const resolved = resolveAsset(cmd.asset);
  const sac = resolved.sac;

  let docHash = cmd.docHash;
  if (docHash === undefined) {
    const docFile = cmd.docFile;
    if (docFile === undefined) {
      throw new CliUsageError("Give exactly one of --doc <file> or --doc-hash <64-hex>.");
    }
    docHash = await sha256Hex(io.readFile(docFile));
  }

  const asOf = cmd.asOf ?? io.now();
  const contracts = contractsFor(cmd.network, io, deps);
  const xdr = await contracts.preparePostReserve({
    reporter: cmd.reporter,
    sac,
    amount: cmd.amount,
    asOf,
    docHash,
    docUri: cmd.docUri,
  });
  const code = resolved.code ?? knownCode(sac) ?? null;
  const label = code ? `${code} (${sac})` : sac;

  if (cmd.json) {
    io.out(
      JSON.stringify(
        {
          reporter: cmd.reporter,
          asset: sac,
          assetCode: code,
          amount: cmd.amount.toString(),
          asOf,
          docHash,
          docUri: cmd.docUri,
          xdr,
        },
        null,
        2,
      ),
    );
  } else {
    io.out(`Reporter: ${cmd.reporter}`);
    io.out(`Asset: ${label}`);
    io.out(`Amount: ${formatUnits(cmd.amount)} (${cmd.amount.toString()} smallest units)`);
    io.out(`As of: ${isoTime(asOf)}`);
    io.out(`Document hash: ${docHash}`);
    io.out(`Document URI: ${cmd.docUri}`);
    io.out("Unsigned transaction XDR:");
    io.out(xdr);
  }
  return 0;
}

async function runSubmit(
  cmd: Extract<CliCommand, { command: "submit" }>,
  io: CliIO,
  deps: CliDeps,
): Promise<number> {
  let signedXdr: string;
  if (cmd.xdr !== undefined && cmd.xdr !== "-") {
    signedXdr = cmd.xdr.trim();
  } else if (cmd.xdr === "-" || cmd.file === "-") {
    signedXdr = (await io.readStdin()).trim();
  } else if (cmd.file !== undefined) {
    signedXdr = new TextDecoder().decode(io.readFile(cmd.file)).trim();
  } else {
    throw new CliUsageError("submit needs a signed transaction XDR, --file <path>, or -.");
  }
  if (signedXdr.length === 0) {
    throw new CliUsageError("The signed transaction XDR is empty.");
  }

  const contracts = contractsFor(cmd.network, io, deps);
  const hash = await contracts.submit(signedXdr);
  if (cmd.json) io.out(JSON.stringify({ hash }, null, 2));
  else io.out(`Transaction hash: ${hash}`);
  return 0;
}

/**
 * Runs one CLI command and returns the exit code: 0 success, 1 command
 * failure, 2 invalid usage. Output goes through `io`, so tests need no
 * network or process streams.
 */
export async function runCli(argv: string[], deps: CliDeps = {}): Promise<number> {
  const io = makeIO(deps.io);
  try {
    const parsed = parseArgs(argv);
    switch (parsed.command) {
      case "help":
        io.out(parsed.topic ? topicHelp(parsed.topic) : commonHelp());
        return 0;
      case "version":
        io.out(cliVersion());
        return 0;
      case "coverage":
        return await runCoverage(parsed, io, deps);
      case "reporter":
        return await runReporter(parsed, io, deps);
      case "report":
        return await runReport(parsed, io, deps);
      case "submit":
        return await runSubmit(parsed, io, deps);
    }
  } catch (err) {
    if (err instanceof CliUsageError) {
      io.err(`error: ${err.message}`);
      io.err("Run 'plimsoll help' for usage.");
      return 2;
    }
    io.err(`error: ${formatCliError(err)}`);
    return 1;
  }
}

function isMainModule(): boolean {
  const entry = argv[1];
  if (!entry) return false;
  try {
    return realpathSync(entry) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isMainModule()) {
  void runCli(argv.slice(2)).then(
    (code) => {
      process.exitCode = code;
    },
    (err: unknown) => {
      stderr.write(`error: ${formatCliError(err)}\n`);
      process.exitCode = 1;
    },
  );
}
