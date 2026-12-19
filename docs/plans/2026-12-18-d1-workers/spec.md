# Flowplan Workers, D1 and R2 port

User authorization: replace the Cloudflare container/PostgreSQL implementation with native Workers, D1 and R2 in easyrentbali/flowplan-cf. Research current Cloudflare, Payload and Mailflare source. Existing Zeabur plan-test retains SQLite and its data.

## Requirements
- D1-01: Execute Flowplan in Workers with no container or PostgreSQL dependency.
- D1-02: Preserve login, authorization, content editing, atomicity, nested rollback and concurrency. Never implement transaction callbacks as sequential autocommit writes.
- D1-03: Preserve original files and oversized durable values through private R2 with atomic metadata and referential checks. Existing snapshot contains a 4,968,046-byte value exceeding D1 row limits.
- D1-04: Migrate only into an isolated owned D1 target; verify schema, hashes and denied access before cutover. Preserve recovery and source instances.
- D1-05: Remove time-limited admission only on the verified native runtime within existing paid allowances; no assertion of unlimited free usage.
- D1-06: All repository workflow entry points require manual dispatch; reusable helpers may be called by a manually started workflow.

## Acceptance
Exact-source hosted full application build plus recovery/native SSO, edit/readback, large files, private/anonymous denial, rollback/concurrency and isolate restart. Primitive D1 checks do not establish full app acceptance.

## Phase 14: Root loading fixes (2026-12-19)
User requests all discussed root fixes. Implementation decision: native DO SQLite already provides durable replicated storage, so acknowledge saves after its atomic commit and mirror to D1/R2 from a durable local outbox. This changes D1 from synchronous commit authority to an eventually consistent replica; preserve all existing data/bindings and retain old journals. No new paid service or container. Do not call this a direct D1-native app.
- PERF-01: Record matching read-only CF/Zeabur page navigation, request wait/response and editor readiness; distinguish warm navigation from full reload and API-only samples.
- PERF-02: Unrelated slow HTTP/provider activity must not monopolize a global application request queue. SQL writes retain isolation and nested rollback.
- PERF-03: HTML and RSC bodies stream under the request SQL context; finalization runs once on end, error or cancellation.
- PERF-04: User writes atomically persist application changes, monotonic epoch and chunked outbox before acknowledgement. No external provider call is required for that commit. No callback replay.
- PERF-05: D1 replay uses ordered persistent operation identities, retries uncertain outcomes through receipts, and acknowledges/deletes the local outbox only after remote durability. Alarms resume after restart with bounded work/backoff. Admission bounds prevent unbounded outbox growth.
- PERF-06: Never recover stale D1 state over newer acknowledged native SQLite data. Initial transition reconciles the former synchronous head before marking SQLite authoritative. Downgrade requires drained replication and equal epochs.
- PERF-07: Verify denied access, page/file persistence, English AI, row edits, and existing 26 hosted UI cases on exact deployed source. Report residual browser/large-document costs rather than inventing universal speed guarantees.
