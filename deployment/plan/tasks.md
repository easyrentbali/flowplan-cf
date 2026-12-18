# Tasks: Flowplan Cloudflare comparison

## Phase1: Inventory
- [x] T001 [US3] Verify running SQLite/local uploads and account WorkersPaid/Containers/R2 using task evidence.
- [x] T002 [US3] Inspect database entitlement and measure bounded trial cost in `deployment/README.md`.

## Phase2: Existing hostname
- [x] T003 [US1] Implement guarded DNS/TLS/SSO/canonical transition in `deployment/hostnames.py`.
- [x] T004 [US1] Authenticate plan-test and verify retained source/data/AI/upload controls.

## Phase3: Cloudflare hosting
- [x] T005 [US2] Prepare isolated SQL,R2 and owned secrets;verify storage contracts in Cloudflare deployment.
- [x] T006 [US2] Implement singleton image router,startup readiness,deadline gate+alarm and persistent keys.
- [x] T007 [US2] Deploy bounded plan-cf trial and verify native login,write/upload+container recreation and denied access.

## Phase4: Delivery
- [x] T008 [US3] Record included vs incremental billable rates,trial expiry and persistent-host approval gate.
- [x] T009 Publish exact source/checks,bindings/evidence and bounded handoff.

## Dependencies
T001→T002;T003→T004 independent of T005;T005→T006→T007;T004+T007→T008→T009. Shared-folder writes and provider mutations serialized;no agent delegation.
