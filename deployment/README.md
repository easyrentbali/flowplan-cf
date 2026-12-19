# Flowplan on Cloudflare

The application runs at **https://plan-cf.intra.easyrentbali.com** using Workers, a native SQLite Durable Object transaction workspace, D1 committed storage and private R2 originals. There is no Container or PostgreSQL dependency in this runtime and no trial expiration. The separate retained Zeabur instance is https://plan-test.intra.easyrentbali.com; the copies do not synchronize.

Source lives in the separate public repository https://github.com/easyrentbali/flowplan-cf. The existing Flowplan fork and its Kubernetes volume are preserved. `cloudflare.config.ts` owns the permanent Cloudflare hostname; the retired container configuration owns no domain. All sixteen GitHub Actions entry points require manual dispatch.

## Persistence and recovery

One instance-scoped SQLite Durable Object preserves the app's callback transactions, triggers, nested rollback and read-after-write behavior. Owned change-tracking triggers collect final row images. Before acknowledging a write, the app verifies an immutable R2 journal and atomically commits its rows, epoch guard and operation receipt to D1. A locally rolled-back but remotely committed operation recovers from that journal without rerunning application callbacks. With this single writer, recovery runs on activation and after an uncertain operation; each write still checks the canonical epoch. The native connection is reused so schema metadata is not rebuilt per read. Linked-view polling shares pending reads and pauses in hidden tabs. The native deployment enables the existing record-windowing feature above 100 records, so opening a database does not transfer every record body; view queries retain normal filtering, sorting, totals and permission checks. This serializes the instance and does not claim global multi-writer scaling.

The migration independently verified all 364 application tables and 13,696 source rows by canonical content hash before acceptance writes. Available originals remain in private R2; authenticated original responses stream with range support and page permissions. Independent source snapshots and encryption-key custody remain outside Git. Keep them; this repository is not a data backup.

## Deployment

Set `FLOWPLAN_EXISTING_OPERATIONS` to the maintained existing Flowplan operations directory. `python3 deployment/deploy-native.py --apply` builds a clean committed source and deploys only the existing account, D1, R2 and native Worker. Without `--apply`, deployment is a dry run. It loads the approved home `.env` through the data-only loader and private stable app secrets from existing custody, sets the canonical host and corresponding source URL, and never prints credentials. No new subscription, container, database or DNS record is created. Code updates use the supported immediate Durable Object policy so active old objects cannot serve manifests against new Worker assets. Open streams reconnect; persisted storage is retained and the app reconciles its canonical journal on activation.

`promote-native.py` was used to move only the owned custom domain. It reconciles the exact operation, checks authenticated preview evidence and compares unrelated domain mappings. The current app configuration maintains this assignment on future manual deployments. The historical `deploy.py` rejects container startup.

## Acceptance

`tests/native_application_hosted.py` checks exact source, recovery login, source workspace reads, synthetic page/file persistence and English Luna output using a named authenticated browser. `tests/sso_session.py` and `tests/sso_boundaries.py` exercise native Authentik authorization-code login, editor/admin separation and private page/file denial. `tests/native_ui_hosted.py` carries the existing 26 document/record/inline/side-peek cases, including named Board setup and reload. `tests/native.e2e.ts` exposes that hosted suite to TesterArmy; its configuration attaches to an explicitly owned CDP browser and never starts a local server. Each owning wrapper closes and verifies its browser descendants.

The source and current evidence are recorded in `plan/` and `evidence/d1/`. Public `/__native/status` reports non-secret runtime/source identity. Import, checksum and error diagnostic endpoints require the private control token. Public failures do not expose stack traces.

## Costs and limits

The account already has Workers Paid at $5/month. No new subscription or container compute is introduced. Workers, Durable Object SQLite, D1, R2 and AI requests remain metered against account-wide shared allowances; this is not a guarantee of zero overage. The old container is disabled, with zero active instances verified. Retained historical PostgreSQL recovery data was not deleted.

This qualifies the hosted core workflows listed above, not every optional upstream integration. Node process workers/startup schedulers and native binary/file-processing integrations have not received Workers acceptance. Personal AI providers remain disabled because the Node DNS-pinning transport is unavailable; the configured instance Luna provider uses native fetch with redirects blocked, cancellation, deadlines and bounded error text. Node CPU spans are omitted rather than reporting invented CPU usage; Cloudflare logs/traces are sampled at 1% with URL query redaction. Native row-image transactions admit at most 190 changed rows and 8 MiB of journal data. Original missing-source exclusions remain: 121 EasyRent attachment originals require the original export; no Notion parity claim is made.

Historical container-trial evidence remains in the session handoff for provenance; its deadline does not govern the native application.
