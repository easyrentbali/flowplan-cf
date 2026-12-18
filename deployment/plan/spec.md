# Feature Specification: Flowplan Cloudflare comparison host

**Feature Branch**: admiring-walrus
**Created**: 2026-12-18
**Status**: in progress
**Input**: Host Flowplan on Cloudflare at plan-cf, move existing Zeabur canonical hostname to plan-test, confirm SQLite/R2 and current-plan costs.

## User Scenarios & Testing

### US1: Preserve the existing instance (P1)
An internal user opens plan-test.intra.easyrentbali.com and signs in through the same native Authentik policy; the current workspace,permissions,AI and original uploads survive. Recovery login remains available.

### US2: Compare Cloudflare hosting (P1)
An internal user opens plan-cf.intra.easyrentbali.com and tests an independently hosted Flowplan. Durable data survives container recreation. Real source may be imported only from a consistent copy with source untouched and no synchronized-writes claim.

### US3: Understand costs (P1)
The user sees current subscription entitlement,included usage,trial cap and realistic recurring charges before persistent paid operation.

## Requirements
- FR-01 / FP-17: DNS,TLS,canonical APP_URL and exact Authentik callbacks match plan-test;preserve data,local recovery and existing policy.
- FR-02 / FP-18: Cloudflare executes the maintained app image at plan-cf with independent durable database and R2 files. A proxy to Zeabur does not qualify as Cloudflare app hosting.
- FR-03 / FP-18: Container ephemeral disk must not be authoritative for SQL,files or keys. Verify restart readback,uploaded bytes and private-page/anonymous denial.
- FR-04 / FP-19: Inspect actual Cloudflare plan;activate no extra subscription. A bounded trial may use at most$2 incremental estimate;ongoing operation above$2 requires explicit cost approval.
- FR-05: Keep current source and provider identities;no unrelated DNS,Auth app,DB or worker mutation.
- FR-06: Record image/source/version,binding readback,hosted tests,cleanup,cost gate and rollback.

## Success Criteria
- SC-01: Both requested hostnames serve their intended runtimes with authenticated login.
- SC-02: Cloudflare synthetic write/upload survive a recreated container;read denial preserved.
- SC-03: No authority remains on ephemeral container disk;no data loss on sleep/crash is claimed without proof.
- SC-04: Account entitlement and billable limits are evidenced;trial cannot silently become unbounded recurring spend.

## Assumptions and edge cases
Current Zeabur stays SQLite. Cloudflare comparison may use a dedicated PostgreSQL database via Flowplan's native driver;R2 replaces S3 storage only on the new runtime. Separate host cookies need fresh sign-in;explicit linking semantics retained. Old hostname is temporarily retained for recovery/source links until newhost acceptance. Container sleep pauses app background jobs;bounded trial has no unattended scheduler guarantee. No mobile scope.
