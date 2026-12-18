# Native port design

Use current Vinext with cf configuration, native D1 binding and private R2. Preserve existing frontend and commands. Native SQLite DatabaseSync in workerd is currently an importable stub whose constructor throws; VFS compatibility alone does not supply the database. Payload and Mailflare use explicit Drizzle D1 adapters, not transparent local-file SQLite replacement.

Introduce a framework-independent D1 adapter with parameter and result normalization, first-primary sessions, real atomic batches, optimistic version guards, operation receipts and no uncertain-write retry. Keep the existing callback transaction contract rejected until command paths are ported with equivalent semantics. Do not wire a partial adapter into the production app. Replace native filesystem/file processing, process workers and scheduled duties with Workers/R2/background bindings and keep remaining gaps visible.

Before live data import, inventory D1 limits (100 columns/parameters, 2MB row, SQL statement limit), FTS/triggers and oversized values. The existing source snapshot and CF R2 originals remain independent recovery inputs; preserve newly accepted CF writes until a fresh admitted copy is reconciled.

A single D1 batch holds guarded preconditions, business writes and a durable operation receipt. If a result is uncertain, query that receipt before another admission. Never rerun transaction callbacks or weaken rollback to get a build green.

Cost: reuse existing Workers Paid. D1 and R2 include shared allowances and metered overages; removing Containers eliminates those compute charges, not all possible charges. No paid subscription or new containers are admitted.

## Oversized operational-state boundary
The new `lib/db-driver/d1-large-state.ts` prepares a private immutable R2 object, verifies its actual SHA256 and byte count, then returns a version-guarded statement for `_flowplan_cf_large_state`. Include that statement in the same atomic plan as related business mutations. SQL references never precede a verified object; failed transactions retain unreferenced objects for recovery. No object deletion is admitted by this helper. Existing `instance_state` values are not silently replaced by marker strings; sync readers still need an explicit logical-state port before full data cutover. Operational values are bounded to8MiB; this helper must not buffer large user attachments.
The control-token-only native maintenance endpoint supports readback and explicit operation/version writes. It is not a user permission boundary and is not exposed through the working Flowplan application. The source snapshot remains authoritative for the unfinished port.
