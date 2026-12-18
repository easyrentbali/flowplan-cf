# Native Workers storage contract

This is an isolated Workers+D1+R2 integration target, not the Flowplan application. It never starts a container. The public /status endpoint states applicationReady:false. POST /verify requires a separate private bearer token and operates only synthetic probe rows and a content-addressed synthetic R2 object. Schema is applied explicitly from migrations before deployment, never created in the request path.

The D1 client reserves each operation in a durable pending row before business writes. One D1 batch holds all business statements, expected-change guards and its completed receipt. Failed or uncertain operations stay pending and cannot be replayed automatically, including from another isolate. Completed identical requests return the receipt; changed payloads using an old ID are rejected. This is an explicit atomic-plan API. It does not implement the application’s interactive callback transactions or nested savepoints.

Run focused tests from the repository root with node --import tsx --test tests/db-d1.test.ts. Build with cf build from this folder using the lockfile-compatible tooling. Hosted contract validation covers D1 atomicity/idempotency/BLOBs and private R2 values larger than D1’s row limit. Full application transaction, runtime, authentication and user-flow parity remain separate requirements.

Dependencies may be reused locally through the ignored node_modules symlink to the existing deployment/worker installation. npm ci supports independent restoration from package-lock.json. Private keys, endpoint bearer token, database snapshots and API responses remain outside the repository.
