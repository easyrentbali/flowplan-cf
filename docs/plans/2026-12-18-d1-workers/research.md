# Source-pinned Workers research — December 18, 2026

## Current Cloudflare framework direction
Cloudflare announced Vinext 1.0 on September 28, 2026: https://blog.cloudflare.com/vinext-nextjs-on-vite/. The current npm versions inspected are vinext1.4.9 and @vinext/cloudflare1.5.1. Flowplan's vinext1.4.9 scanner reports all six Next import groups supported, 7/9 config options supported, and partial images/turbopack/ViewTransition. This is a framework scan, not a successful Worker runtime or application acceptance.

The September9 module-registry update expands Node compatibility: https://blog.cloudflare.com/workers-module-registry-nodejs/. An importable Node module is not necessarily implemented. Current workerd src/node/sqlite.ts explicitly declares DatabaseSync/StatementSync unimplemented and throws on construction. VFS support is useful for temporary files; it does not provide a persistent local SQLite file.

## Payload official D1 adapter
Cloudflare blog: https://blog.cloudflare.com/payload-cms-workers/ (September30,2025). Payload source inspected at085c6c5093de8f73947d7d652091e056a41aefc1, packages/db-d1-sqlite/src/{index,connect,execute}.ts. It connects drizzle-orm/d1 to a binding and optionally withSession('first-primary'); execute maps result rows/metadata to the libSQL shape. The default transaction entry uses defaultBeginTransaction(); Payload's SQLite docs say transactions are disabled by default. That is an implementation model for bindings/results, not proof that Flowplan's interactive rollback contract can be discarded. See https://payloadcms.com/docs/database/sqlite.

## Mailflare
Mailflare source45e894a02cb54d44fc8d1b5b3d2e968e6161bf89: https://github.com/hieunc229/mailflare. src/db/index.ts routes to a registered D1/Drizzle connector; src/db/d1-compat.ts is the reverse compatibility layer for external SQL engines. Its vite.config.ts uses vinext with the Cloudflare Vite plugin; worker.ts wires database/storage, D1 sessions/bookmark cookies, email/queue/scheduled events and a realtime Durable Object. These are useful platform boundaries; the compatibility wrapper is not a drop-in D1 driver for node:sqlite. No Mailflare code has been copied into Flowplan.

## D1 contract
Current docs: https://developers.cloudflare.com/d1/worker-api/d1-database/ and https://developers.cloudflare.com/d1/sql-api/sql-statements/. D1 manages atomic batch transactions and rejects BEGIN/COMMIT/SAVEPOINT SQL. Sessions provide sequential consistency, not interactive transaction rollback. Use bounded plans, conditional writes, constraint guards and durable operation receipts.

D1 limits: https://developers.cloudflare.com/d1/platform/limits/. The source snapshot has376tables, no table over100columns, but instance_state.value has4968046bytes (>2MB). Port large values to private R2 with a hash/length reference; never truncate. The source contains249textual transaction(...) call sites and12serverfiles importing node:sqlite; these are discovery counts, not complete semantic coverage.

## Decision and remaining work
The user selected Workers+D1+R2 with no containers/PostgreSQL. Implement a native D1 client and atomic command plans; do not wire an incomplete interactive transaction shim into the app. Preserve original frontend/data/auth. The separate test endpoint validates platform primitives only; no full Flowplan acceptance claim follows. Existing plan-test is the available app while plan-cf container admission is retired.

## Follow-up source inventory and preserved operational state
The syntax inventory at `native-boundaries.json` replaces the earlier249textual matches for this bounded scan:240transaction candidates across1730lib/app files,159static Node runtime imports. It tracks imported aliases, nested callback calls and unresolved receivers without certifying scope/reachability. Components, dynamic imports, helper side effects and other packages remain excluded/pending. TypeScript7no longer exposes the older compiler AST API through its main package; the scanner uses the app's already-installed Babel parser instead. Five inventory regressions pass.
The oversized4968046byteNotion registry has now been copied from the read-only current snapshot into private R2 with a matching guarded D1 reference and completed operation receipt. Exact independent readback passed and source bytes are unchanged. This preserves the migration input; inline readers and all application tables are still unconverted.
