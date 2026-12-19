# Port tasks

- [x] D1-T01: Pin current Payload and Mailflare source; run current vinext compatibility check.
- [x] D1-T02: Make workflow entry points manual and verify preserved jobs/inputs.
- [x] D1-T03: Implement/test native D1 statements, BLOB normalization, batch atomicity, guarded receipt operations and uncertain-result reconciliation.
- [x] D1-T04: Verify isolated hosted D1 contract and schema/import feasibility (oversized receipt remains a direct-import blocker).
- [ ] D1-T05: Port callback transaction users and synchronous database entry points without changing data/permission behavior.
- [ ] D1-T06: Build Workers app and replace filesystem/background execution boundaries.
- [ ] D1-T07: Fresh-data migration, exact-source hosted acceptance and zero-container cutover.
- [ ] D1-T08: Publish current costs, source/provenance and cleanup.

- [x] D1-T03a: Oversized-state preparation, hash verification, version guards and same-batch pointer rollback; local SQL-backed and HTTP regressions.
- [x] D1-T04a: Host the typed state adapter, preserve the original oversized registry and verify its exact bytes.

- [x] D1-T05a: Syntax inventory of240transaction candidates and159runtime imports across1730server/app source files, each pending semantic review. This is not a complete port inventory.

## Phase14 tasks
- [ ] P14-01: Capture bounded read-only matched baseline and rendered navigation timing.
- [ ] P14-02: Implement and test context-safe streaming, concurrent initialization and HTTP admission.
- [ ] P14-03: Implement and test transactional SQLite outbox, ordered replica drain, failure/restart receipt recovery and bounded alarms.
- [ ] P14-04: Analyze read paths and front-end payload/rendering from measured evidence; fix demonstrated independent defects.
- [ ] P14-05: Typecheck/build, source-pinned deployment, hosted replica restart/concurrency/UI/SSO/AI acceptance, benchmark and cleanup.
- [ ] P14-06: Publish owned changes, recovery instructions, final tracker and immutable receipts.
