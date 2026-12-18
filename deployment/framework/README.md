# Native framework build tooling

Pinned Vinext/Vite/Cloudflare tools for the Workers port. This folder's dependencies and lockfile support an independent tool installation. The root package also declares the required packages and its lockfile is maintained for clean installations.

The selected local checkout reuses approved application dependencies through ignored package symlinks. No dependency tree or private environment was copied, and the original app checkout is not an installation target. Extra framework dependencies live here.

Vite selects FLOWPLAN_RUNTIME=workers before Vinext loads the existing Next config. That omits Node standalone output for Workers; ordinary Next builds retain it. The cpu-features alias uses ssh2's existing portable fallback, because native CPU acceleration discovery is optional and cannot load a native .node addon on Workers. No SFTP runtime acceptance is claimed by that build fix.

fflate0.7.5 is a targeted override for the unzipSync denial-of-service advisory in satori's transitive dependency. It stays on the original0.7line. The framework and root lockfile audits reported zero current advisories after this change.

Build with npm run build:vinext or cf build from the root. Do not start a local development or preview server in this workspace. The full application is not yet connected to the native D1 adapter, so a successful build is not deployment acceptance.
