# EasyRent Flowplan changes

## 0.15.0-cf.7 — 2026-12-30

- Skip unchanged descendant space assignments during a parent move; retain actual cross-space updates and existing permission/protection checks.

## 0.15.0-cf.6 — 2026-12-30

- Refresh native record previews in batches of80, counting both dirty-marker deletions and preview writes under the existing190-row journal bound.

## 0.15.0-cf.5 — 2026-12-30

- Bound native backlink refresh batches by dirty-source, removed-link and inserted-link row images so page reads after a bulk import remain within the existing journal admission.

## 0.15.0-cf.4 — 2026-12-30

- Keep native schema additions within the transaction journal bound when new stored fields have no existing values. Preserve full reindexing for changed access/search rules, removals, computed properties and value restoration.

## 0.15.0-cf.1 — 2026-12-19

- Use current-page metadata for editor commands when a newly created page is not yet present in the sidebar snapshot.

- Remove whole-request serialization and stream HTML/RSC with context-safe cleanup.
- Commit saves to durable native SQLite with an atomic bounded outbox; asynchronously replicate to D1/R2 using ordered operation receipts and restart alarms. D1 is now an eventually consistent replica.

- Apply immediate Durable Object code updates and enable record windows above 100 rows to keep page assets aligned and bound database payloads.
- Coalesce linked-view refreshes so slow answers can render; recover the single-writer D1 journal once per activation/error and reuse native SQL metadata caches.
- Deduplicate row tracking independently of an outer SQL UPSERT conflict policy; upgrade only owned infrastructure triggers transactionally.
- Stream instance AI requests through native fetch with cancellation and deadlines; keep personal providers disabled until DNS pinning is available.
- Keep Node-only process CPU instrumentation out of native AI/request spans; use Cloudflare telemetry for CPU usage.
- Parse and serialize server documents with the existing DOM implementation and script execution disabled, without requiring a Node VM on Workers.
- Copy framework request streams by URL and explicit metadata across the native Workers boundary; preserve body limits and idempotency hashing.
- Retain handled server errors in protected native diagnostics without exposing stacks in public responses.
- Keep platform-owned SQLite metadata outside application foreign-key/cache introspection.
- Initialize background-job boot identity on first use, within the Workers request lifecycle.
- Defer journal archive schema references until validation to avoid a server dependency initialization cycle.
- Preserve source module initialization across generated chunks so shared schemas load before the login render.
- Native Workers runtime with a SQLite transaction workspace, atomic D1 row-image commits and receipt-based recovery.
- Private R2 original-file streaming and conditional durable uploads; preserve existing authentication and page ownership checks.
- Explicit full-data native migration and replacement of process startup duties with platform events. Hosted core application acceptance passed; optional Node integrations remain unqualified.

## 0.15.0-erb.3 — 2026-12-18

- Pass Ask AI's parsed request locale explicitly through lazy server handlers and reinforce the UI language for names, IDs and other neutral fragments.
- Expose the non-secret fallback locale in the Ask response headers for hosted diagnostics.

## 0.15.0-erb.2 — 2026-12-18

- Ask AI follows explicit language requests, then the latest question, then the interface language. Retrieved text and earlier German answers do not select the response language.

## 0.15.0-erb.1 — 2026-12-18

- Named inline database creation in documents and record bodies, native parent ownership and safe Undo.
- Shared remembered width across mounted/nested side peeks; no modal backdrop blur.
- Native inline errors translated to English; runtime peek token and generated catalogues covered by the upstream guards.
- Explicit OpenAI Responses transport with streaming, cancellation, usage and private error handling; existing Chat Completions remains the default.
- Production build/source provenance and separate native importer image; infrastructure maintained in easyrentbali/x-dashboard-1-test.

AGPL-3.0-only; retains upstream history and licensing.
