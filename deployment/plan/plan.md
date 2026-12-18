# Implementation Plan: Flowplan Cloudflare comparison

**Branch**: admiring-walrus | **Date**:2026-12-18 | **Spec**:[spec.md](spec.md)

## Summary
Preserve existing SQLite/PVC app and rename canonical host to plan-test. Host a separate maintained image in Cloudflare Containers at plan-cf. Use an isolated PostgreSQL target and R2,with durable secret/key custody and ephemeral local cache only. Start with synthetic data until storage/restart/auth checks pass. Reuse Cloudflare account0369cdefda56cab0966bfe7cccb10bdd;Workers Paid already$5/month. No extra subscription.

## Technical Context
Node26/Next16 maintained fork1cc5db6;Python operations;Cloudflare native DurableObject container API with durable_object scheduling. Current defaultContainer class path is deprecated per current docs. Use cf1.1.0 in task-owned tool directory;repository worker tooling remains unchanged. Postgres provider/account eligibility still under read-only inspection. R2 private S3API with exact bucket-scoped credentials;no public bucket. One singleton,standard-1 candidate4GiB/0.5CPU/8GB. Two-hour initial trial expiry at worker ingress and DO alarm terminates admitted container;default denied after expiry. Estimated upper compute$0.15 plus low scoped storage/requests;hold$2 budget. Persistent hosting requires approval above cap.

## Constitution Check
Actual cwd/branch preserved;plan2026-12-17-flowplan-trial owns ledger. No graph activation/local server/agents/global credentials. Explicit user authority covers requested DNS names and new hosted trial;cost policy is separate. Read-before-write snapshots/CAS and uncertain-operation receipts. Source IDs and native browser cleanup required.

## Project Structure
`infrastructure/deploy/flowplan-production/hostnames.py`:existing hostname transition.
`infrastructure/deploy/flowplan-cloudflare/`:worker/config/container runtime/deployment admission/tests.
`docs/plans/2026-12-18-flowplan-cloudflare/`:spec/design/tasks.
Existing task evidence under `.planning/2026-12-17-flowplan-trial/evidence/cloudflare/`. Private state under existing Flowplan state.

## Architecture alternatives
Workers/vinext is a broader port:node:sqlite,filesystem,workerthreads,process jobs. CFContainer preserves maintained runtime;Postgres+R2 externalize durable state. SQLite on ephemeral disk or R2FUSE lacks verified SQL durability and is rejected. A hosted proxy does not satisfy the requested app hosting. A separate paid PostgreSQL plan is not implicitly approved.

## Verification and rollout
Inventory and costs first;rename existing host through DNS/TLS+SSO callback thenAPP_URL+readback. Keep oldhost during acceptance. CFtrial remains isolated;make only bounded synthetic writes. Crash/recreate/readback before private import. Request ongoing-cost decision only with concrete package and cost table.
