# Changelog

All notable changes to `@plimsoll/sdk` are documented here. This project
follows [Semantic Versioning](https://semver.org/spec/v2.0.0.html) and the
format of [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

### Added

- Simulation mode: `PlimsollContracts.simulate(xdrOrOperation, opts?)`,
  `simulatePrepared(xdr)` and `simulateOperation(op, opts?)` dry-run a
  transaction through Soroban RPC without signing or broadcasting it. The
  result carries `ok`, the decoded native `result`, `error`, `minResourceFee`,
  `auth` and `events`. Available on every `ContractClient`, including
  `CoveredVaultClient`.
- Offline cache: `OfflineCoverageCache` stores successful `coverage` reads in
  IndexedDB and serves the last-known reading with `fromCache: true` when the
  live read fails. Includes `IndexedDbStore`, `MemoryStore` and the `OfflineStore`
  interface for custom storage.
- Pagination: `collectPages(fetchPage, { maxPages? })` walks any cursor-paginated
  query with cursor-regression and page-cap guards; `collectReporterReports`
  wraps reporter history paging; `IndexerClient.reporterReportsAll(address, query?, opts?)`
  and its `allReporterReports` alias fetch every page of a reporter's history.
- Request deduplication: `RequestDeduplicator` merges concurrent identical
  asynchronous calls. `IndexerClient` GET requests, `PlimsollContracts` /
  `CoveredVaultClient` contract reads and `RpcCache` misses now share one
  in-flight request per identical query.
- `IndexerClient.reconcileStatus(sac?)` reads `GET /v1/reconcile`, the last run
  of the indexer's state reconciler, optionally for one asset. A `404` from an
  indexer without the endpoint resolves to `null` rather than throwing.
- `subscribeCoverageEvents` takes an `onStateChange` callback and reports
  `"connecting"`, `"live"` and `"paused"`, so a caller can say that live
  updates are paused and clear that when the stream returns. A connection that
  opens now resets the reconnect back-off.
- `IndexerClient.streamReports(asset, options)` and the standalone
  `streamReports(indexerBase, asset, options)`: an async iterable over the
  indexer's SSE report stream that closes its `EventSource` when the loop exits.
- `IndexerClient.getReportBySeq(asset, seq)`: one historical report by sequence
  number, `null` when the seq is unknown.
- `PlimsollContracts.getAssetMetadata(sac)` returns `{ code, issuer, displayName }`
  from the coverage ledger's `asset_metadata` view, falling back to the
  Stellar Asset Contract's `name()` on a ledger deployed without it.
- `AssetMeta` type and the `decodeAssetMeta`, `parseSacName` and
  `isMissingFunctionError` helpers.
- `IndexerClient.reporterReports(address, query?)` for
  `GET /v1/reporters/{address}/reports`, with `before`/`nextBefore` paging and
  an `asset` filter.

## [0.1.0] - 2026-11-24

### Added

- Initial release of `@plimsoll/sdk`.
- `PlimsollContracts` for reading the coverage ledger and reporter registry
  through Soroban RPC simulation, plus prepared (unsigned) write transactions.
- `IndexerClient` for the Plimsoll indexer API.
- Formatting helpers (`formatUnits`, `bpsToPercent`) and hash verification
  (`matchesHash`, `parseBreakdown`).
- `TESTNET` network configuration for the v0.1 testnet deployment.

[0.1.0]: https://github.com/plimsoll-protocol/plimsoll-app/releases/tag/sdk-v0.1.0