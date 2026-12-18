# Native port design

Use current Vinext with cf configuration, native D1 binding and private R2. Preserve existing frontend and commands. Native SQLite DatabaseSync in workerd is currently an importable stub whose constructor throws; VFS compatibility alone does not supply the database. Payload and Mailflare use explicit Drizzle D1 adapters, not transparent local-file SQLite replacement.

Introduce a framework-independent D1 adapter with parameter and result normalization, first-primary sessions, real atomic batches, optimistic version guards, operation receipts and no uncertain-write retry. Keep the existing callback transaction contract rejected until command paths are ported with equivalent semantics. Do not wire a partial adapter into the production app. Replace native filesystem/file processing, process workers and scheduled duties with Workers/R2/background bindings and keep remaining gaps visible.

Before live data import, inventory D1 limits (100 columns/parameters, 2MB row, SQL statement limit), FTS/triggers and oversized values. The existing source snapshot and CF R2 originals remain independent recovery inputs; preserve newly accepted CF writes until a fresh admitted copy is reconciled.

A single D1 batch holds guarded preconditions, business writes and a durable operation receipt. If a result is uncertain, query that receipt before another admission. Never rerun transaction callbacks or weaken rollback to get a build green.

Cost: reuse existing Workers Paid. D1 and R2 include shared allowances and metered overages; removing Containers eliminates those compute charges, not all possible charges. No paid subscription or new containers are admitted.
