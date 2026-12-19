import { bindings, defineConfig, defineWorker, exports } from "cf/config";
import process from 'node:process';

export default defineConfig({
  worker: defineWorker({
    name: "flowplan-cf-native-app",
    entrypoint: './deployment/app-worker.ts',
    workersDev: true,
    domains: ["plan-cf.intra.easyrentbali.com"],
    observability: {enabled:true,redactQueryString:true,logs:{enabled:true,headSamplingRate:0.01,invocationLogs:true},traces:{enabled:true,headSamplingRate:0.01}},
    compatibilityDate: "2026-12-18",
    compatibilityFlags: ["nodejs_compat", "new_module_registry"],
    assets: {
      htmlHandling: "none",
      notFoundHandling: "none",
      runWorkerFirst: ["/*", "!/_next/static/*", "!/*/_next/static/*"],
    },
    env: {
      ASSETS: bindings.assets(),
      DB: bindings.d1({id:"8c752094-9ce9-49ba-a10b-5b0ebb515115"}),
      UPLOADS: bindings.r2({name:"flowplan-cf-trial"}),
      APPLICATION: bindings.durableObject({worker:'flowplan-cf-native-app',exportName:'NativeFlowplan'}),
      APP_ENV_JSON: bindings.secret(),
      CONTROL_TOKEN: bindings.secret(),
      SOURCE: bindings.text(process.env.FLOWPLAN_NATIVE_SOURCE || 'unbuilt'),
    },
    exports: { NativeFlowplan: exports.durableObject({storage:'sqlite'}) },
  }),
});
