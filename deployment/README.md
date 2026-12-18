# Flowplan Cloudflare deployment

**Current: the native Workers/D1/R2 port is incomplete.** There are no active Flowplan Cloudflare containers. Use https://plan-test.intra.easyrentbali.com for the working application; plan-cf currently displays a migration notice. The native storage prototype has no expiry and is explicitly not the full app.

This repository preserves the maintained Flowplan app history and adds Cloudflare hosting under `deployment/`. The existing app fork remains unchanged. Source base1cc5db6c08ff18940bdced5be5de9b732da18d66,app0.15.0-erb.3.

Cloudflare hostname: https://plan-cf.intra.easyrentbali.com. Existing Zeabur canonical host: https://plan-test.intra.easyrentbali.com. The old plan.intra hostname remains a recovery alias during acceptance.

## Historical container runtime and durability
A single Cloudflare native Durable Object controls one4GiB standard-1 Linux Container. Its local disk is disposable. PostgreSQL in a dedicated Neon project holds SQL;private R2 holds files. Flowplan cluster mode awaits object upload before confirming file writes. A loopback-only ephemeral Redis process supplies coordination;no authoritative business data depends on Redis. Stable encryption/push keys are supplied by Worker secrets from private custody. The image inherits the exact maintained app digest and adds Redis/startup orchestration only.

## Historical container trial budget
Account already subscribes to WorkersPaid at$5/month;no new subscription. Included Container25GiB-hours,375vCPU-minutes and200GB-hours are shared account allowances. They are not unlimited hosting. At standard-1(4GiB,0.5vCPU,8GBdisk),after allowance,continuous730hours costs about$26.28memory+$1.47disk plus activeCPU(up to$26.28),beforeWorkers/DO/SQL/R2. Estimate excludes current sharedallowance consumption. Two-hour trial uses a fixed expiration plusDOalarm;newrequests after expiry cannot start the container. Idle timeout5minutes. Database compute0.25CU,autosuspend5minutes;storage remains after stop. Trialtotal estimated below$2;permanentoperation requires separatecostapproval. R2bills totalaccountusage;10GBstandardfree tier is accountwide.

## Deployment controls
`worker/cloudflare.config.ts` uses cf1.1.0 and native durable_object scheduling. Never start a local server. Build/deploy use the approved account and exact image;secrets are uploaded from a private JSONfile outsideGit. CFworker permits onlyplan-cf;controlrecreate needs a separatebearertoken. Each inference,resourcecreation or uncertainmutation retains an ownedreceipt before replay.

`hostnames.py` operates only the existing Flowplan ownedDNS/issuer/cert/ingress and provider7,using `FLOWPLAN_EXISTING_OPERATIONS` to load the recorded deploymentguard. It createsplan-testTLS/callback first,thenactivatesAPP_URL afterReady. The SQLite/PVC is unchanged. `login.py` supports an explicit `FLOWPLAN_BASE_URL` for acceptance.

## Acceptance required
Verifypublicsource,authenticatedOIDC/recovery,knownsourcecounts and permissiondenial;syntheticwrite and2MiBfilehash beforeandaftercontainerdestruction. Record actualexpiry,bindings,image/sourceids and independent sourcebackup. A raw HTTP200 or runningcontainer alone does not qualify. No automatic merge/write sync between ZeaburandCloudflare copies. Generated outputs,privateenv,credentials,browserprofiles anddatabackups stay outsideGit.

Current status: HTTPS and scoped hosted acceptance passed on Worker source 64ce9dd8cd8a85da1368d6aa0f859b05abd2565e. The fixed trial expires December 18, 2026 at 22:18:08 WITA (14:18:08 UTC). Permanent hosting is not approved. The independent PostgreSQL copy passed all-table row/count checksums. R2 contains all 1,206 referenced originals (691,667,714 bytes). The execution ledger and specification live in deployment/plan/. Deployment reads the existing account credentials from the private home .env using the validated data loader; no credentials are committed.


Hosted evidence: [acceptance](evidence/acceptance.json), [provenance](evidence/provenance.json), and [session handoff](../../docs/session-summaries/2026-12-18-flowplan-cloudflare.md). The CF copy is independent; changes do not sync with plan-test. After trial expiry, the Worker returns 503 and its alarm destroys the disposable container. PostgreSQL and R2 retain their data. To continue, agree a metered budget and deliberately replace the fixed deadline; the deployment helper refuses silently extending an expired receipt.


## Superseding native-port status — December 18, 2026
The user selected Workers+D1+R2 and no containers. Container startup is now disabled and provider readback shows zero active instances; plan-cf displays a migration notice, while plan-test remains available. The independent PostgreSQL/R2 copy is retained for recovery and fresh migration, not silently deleted. All16workflow entry points now require manual dispatch.

The protected native contract Worker is https://flowplan-cf-d1-preview.vonzbern.workers.dev/status. It has no container/deadline and explicitly reports applicationReady:false. Its D1 atomicity/idempotency/rollback/BLOB and oversized-value R2 checks passed. The full app now builds for Workers and passes typechecks/fast guards, but its interactive transactions and filesystem/background duties are not yet converted. Do not deploy the full app or remove data safeguards based solely on those builds. Current plan: docs/plans/2026-12-18-d1-workers/.

## Preserve oversized operational state
`large-state-migration.py` copies one explicitly named `instance_state` value from a read-only SQLite snapshot into verified immutable private R2 storage and a guarded D1 reference. It does not yet import the app tables or change existing inline state. The native maintenance endpoint is bearer-protected; full application permissions remain a separate port.

Run `plan --snapshot <private-snapshot> --key <explicit-key> --worker-source <deployed-full-SHA> --journal <private-file-outside-repo>`. Review the returned byte count and confirmation, then run `apply --journal <same-file> --confirm <confirmation>`. Use `readback --journal <same-file>` to reconcile; an uncertain operation never resends the PUT. Keep the journal, snapshot and independent recovery data. The tool refuses redirects, changed sources, occupied destination identities and mismatched Worker provenance.

Hosted regression: `tests/large_state_hosted.py --source <deployed-full-SHA> --run native-state-<unique-reviewed-run>` uses the existing private operations catalog and a named browser. It creates only synthetic state and always closes/verifies its owned browser descendants. Existing admitted run journals must be reviewed before another run.
