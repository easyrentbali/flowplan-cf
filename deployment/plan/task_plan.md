# Task Plan: Flowplan inline databases, deployment and full imports

## Goal
Deliver permanent native Cloudflare Flowplan with preserved imported content, inline database creation, SSO, AI and durable D1/R2 storage; retain the existing comparison instance and record optional-integration limits.

## Next Step
Performance root fixes and exact-source acceptance are complete. Preserve the asynchronous-replica recovery contract, measured latency limits and optional integration exclusions.

## Current Phase
Phase 14 — Document opening and durable write root fixes

## Phases

### Phase 1: Requirements & Discovery
- [x] Understand user intent
- [x] Identify constraints
- [x] Document in findings.md
- **Status:** complete

### Phase 2: Planning & Structure
- [x] Define approach
- [x] Create project structure
- **Status:** complete

### Phase 3: Implementation
- [x] Execute the plan
- [x] Write to files before executing
- **Status:** complete

### Phase 4: Testing & Verification
- [x] Verify requirements met
- [x] Document test results
- **Status:** complete

### Phase 5: Delivery
- [x] Review outputs
- [x] Publish scoped commits and final handoff
- **Status:** complete

## Decisions Made
| Decision | Rationale |
|----------|-----------|

## Errors Encountered
| Error | Resolution |
|-------|------------|

### Phase 6: Record inline creation and remembered side peek
- [x] Add native parentRowId inline creation in the record editor shown in the user screenshots
- [x] Reuse existing width preference/resize handle for overlay side peek and remove modal blur
- [x] Verify native record lifecycle, hosted record-side creation, pointer/keyboard resize and persistence; redeploy
- **Status:** complete

User correction: same-modal reopen passed but a second/nested pre-mounted modal kept stale local state. Replace local initial state with a subscribed shared device preference; re-test nested peek and cross-tab synchronization.

### Phase 7: Named creation and shared display picker
- [x] Reuse Add view cards for inline creation; database/display/view names validated server-side
- [x] Add useful status/date fields for the chosen display and preserve stable request identity
- [x] Verify cancellation, chosen Board/table rendering, nested width sharing, reload and existing Add view flow
- **Status:** complete

### Phase 8: Production source, AI and deployment preparation
- [x] Publish dedicated fork with native changes and explicit Responses support
- [x] Prepare retained Kubernetes volume, named project, HTTPS and Authentik
- **Status:** complete

### Phase 9: Repeatable complete imports
- [x] Stable source identities, all available attachments, edit-safe refresh/replay/resume and independent checks
- **Status:** complete

### Phase 10: Production migration and acceptance
- [x] Rehearse current snapshot/keys, native final freeze/copy, authenticated SSO/AI/UI acceptance and restored backup
- [x] Publish scoped source, orchestration and handoff with exact runtime IDs
- **Status:** in_progress

Remaining acceptance gate: signed-in Zeabur dashboard visibility requires the owner passkey. Kubernetes project/display/service names and deployed app/data/SSO/AI/recovery checks passed. No authentication bypass or owner enrollment was attempted.

### Phase 11: Ask AI response language correction
- [x] Bind the response language to the current request/question and interface fallback, independent of source/history language
- [x] Verify prompt construction and hosted synthetic English/Indonesian/German/mixed-language cases
- [x] Publish fork and infrastructure receipts with exact runtime provenance
- **Status:** complete

### Phase 12: Cloudflare comparison hosting and explicit hostnames
- [x] Verify current SQLite/storage,Cloudflare entitlement and real cost bounds
- [x] Prepare scoped architecture/spec,backup and hostname/auth transition for plan-test and plan-cf
- [x] Apply and verify authorized routing and hosted runtimes within the cost budget
- [x] Publish exact-source evidence,costs,recovery and any gates
- **Status:** complete

### Phase 13: Port Flowplan to Workers, D1 and R2
- [x] Research current Cloudflare/Vinext and Payload/Mailflare adapters against pinned source
- [x] Implement D1 migration, atomic write and Workers runtime boundaries
- [x] Verify exact-source no-container build, hosted core workflows and recorded integration exclusions
- [x] Publish source, costs and ongoing operation evidence
- **Status:** complete

Core native acceptance is complete; optional upstream integrations are not claimed as full parity. Phase10 retains the unrelated historical owner-passkey dashboard gate.

### Phase 14: Document opening and durable write root fixes
- [x] Measure full document navigation and API timings on CF and retained Zeabur using matching read-only source content
- [x] Remove coarse request serialization; stream HTML/RSC under a retained request context
- [x] Make native persistent SQLite the immediate authority with a transactional durable outbox to D1/R2; preserve restart/retry/rollback semantics
- [x] Deploy exact source; compare read/render/write behavior, verify replication after restart and all core hosted workflows
- [x] Publish measured results, recovery boundaries and immutable source receipts
- **Status:** complete
