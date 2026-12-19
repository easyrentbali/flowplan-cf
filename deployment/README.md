# Flowplan on Cloudflare

The application runs at **https://plan-cf.intra.easyrentbali.com** using Workers, a native SQLite Durable Object transaction workspace, a D1 replica and private R2 originals. There is no Container or PostgreSQL dependency in this runtime and no trial expiration. The separate retained Zeabur instance is https://plan-test.intra.easyrentbali.com; the copies do not synchronize.

Source lives in the separate public repository https://github.com/easyrentbali/flowplan-cf. The existing Flowplan fork and its Kubernetes volume are preserved. `cloudflare.config.ts` owns the permanent Cloudflare hostname; the retired container configuration owns no domain. All sixteen GitHub Actions entry points require manual dispatch.

## Persistence and recovery

The existing SQLite Durable Object is now the authoritative database. A save atomically commits application rows, a monotonic epoch, a chunked local outbox journal and a durable replication alarm. It acknowledges after native durable storage commits; D1/R2 journal networking is outside that path. Files still await their original R2 publication.

An alarm drains immutable journals in epoch order to private R2 and D1. R2 validates the upload checksum; uncertain conditional retries verify existing bytes. D1 row images, epoch guard and operation receipt commit in one atomic batch. An explicitly resumed pending outbox receipt claims the identical operation inside the batch, so duplicate/late execution cannot apply business mutations twice. Only then does a native local transaction delete that outbox entry and advance the replica acknowledgement. Failure retains the outbox and reschedules a bounded alarm; a restart reads the same durable operation identity without replaying application callbacks. Native writes admit at most 190 changed rows / 8 MiB each, with a 256-journal / 64 MiB backlog bound. A full backlog rejects further saves atomically until replication recovers.

D1 is an **eventually consistent replica**, not the source for interactive reads. The one-time authority transition reconciles the previous synchronous head before marking native SQLite authoritative. Once that marker exists, an older D1 epoch never overwrites newer acknowledged local data. `/__native/status` reports local/replicated epochs and backlog counts; private `/__native/flush` admits a bounded manual drain. Private POST `/__native/restart` restarts only the in-memory object after storage sync; it preserves all SQLite/outbox data. Protected diagnostics include a current SQLite PITR bookmark. Restore/downgrade requires drained replication and matching epochs. Never deploy an old synchronous runtime against a lagging D1 mirror. Retain native SQLite recovery and original snapshots; D1 alone may omit recent acknowledged writes until catch-up.

Requests share initialization, not a global HTTP queue. SQL mutations remain serialized and isolated by the native transaction coordinator. HTML/RSC and other responses stream under their originating request context with once-only cleanup and the existing 16 MiB render bound. Slow external-provider and replication waits do not own the instance's HTTP handler queue. Existing record windows start above 100 rows; linked polling is coalesced and hidden tabs skip work.

The migration independently verified all 364 application tables and 13,696 source rows before acceptance writes. Original files and independent source snapshots remain preserved.

## Deployment

Set `FLOWPLAN_EXISTING_OPERATIONS` to the maintained existing Flowplan operations directory. `python3 deployment/deploy-native.py --apply` builds a clean committed source and deploys only the existing account, D1, R2 and native Worker. Without `--apply`, deployment is a dry run. It loads the approved home `.env` through the data-only loader and private stable app secrets from existing custody, sets the canonical host and corresponding source URL, and never prints credentials. No new subscription, container, database or DNS record is created. Code updates use the supported immediate Durable Object policy so active old objects cannot serve manifests against new Worker assets. Open streams reconnect; persisted storage is retained and the app resumes its durable outbox on activation/alarm.

`promote-native.py` was used to move only the owned custom domain. It reconciles the exact operation, checks authenticated preview evidence and compares unrelated domain mappings. The current app configuration maintains this assignment on future manual deployments. The historical `deploy.py` rejects container startup.

## Acceptance

`tests/native_application_hosted.py` checks exact source, recovery login, source workspace reads, synthetic page/file persistence and English Luna output using a named authenticated browser. `tests/sso_session.py` and `tests/sso_boundaries.py` exercise native Authentik authorization-code login, editor/admin separation and private page/file denial. `tests/native_ui_hosted.py` carries the existing 26 document/record/inline/side-peek cases, including named Board setup and reload. `tests/native.e2e.ts` exposes that hosted suite to TesterArmy; its configuration attaches to an explicitly owned CDP browser and never starts a local server. Each owning wrapper closes and verifies its browser descendants.

The source and current evidence are recorded in `plan/` and `evidence/d1/`. Public `/__native/status` reports non-secret runtime/source identity. Import, checksum and error diagnostic endpoints require the private control token. Public failures do not expose stack traces.

## Costs and limits

The account already has Workers Paid at $5/month. No new subscription or container compute is introduced. Workers, Durable Object SQLite, D1, R2 and AI requests remain metered against account-wide shared allowances; this is not a guarantee of zero overage. The old container is disabled, with zero active instances verified. Retained historical PostgreSQL recovery data was not deleted.

This qualifies the hosted core workflows listed above, not every optional upstream integration. Node process workers/startup schedulers and native binary/file-processing integrations have not received Workers acceptance. Personal AI providers remain disabled because the Node DNS-pinning transport is unavailable; the configured instance Luna provider uses native fetch with redirects blocked, cancellation, deadlines and bounded error text. Node CPU spans are omitted rather than reporting invented CPU usage; Cloudflare logs/traces are sampled at 1% with URL query redaction. Native row-image transactions admit at most 190 changed rows and 8 MiB of journal data. Original missing-source exclusions remain: 121 EasyRent attachment originals require the original export; no Notion parity claim is made.

Historical container-trial evidence remains in the session handoff for provenance; its deadline does not govern the native application.
