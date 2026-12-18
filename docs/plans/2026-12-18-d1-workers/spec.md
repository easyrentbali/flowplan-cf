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
