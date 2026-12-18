import {bindings,defineConfig,exports} from 'cf/config';
import process from 'node:process';
import * as entrypoint from './src/index.ts' with {type:'cf-worker'};
export default defineConfig({worker:{name:'flowplan-cf-d1-preview',compatibilityDate:'2026-12-18',compatibilityFlags:['nodejs_compat','new_module_registry'],entrypoint,workersDev:true,env:{DB:bindings.d1({id:'8c752094-9ce9-49ba-a10b-5b0ebb515115'}),UPLOADS:bindings.r2({name:'flowplan-cf-trial'}),CONTROL_TOKEN:bindings.secret(),SOURCE:bindings.text(process.env.FLOWPLAN_NATIVE_SOURCE||'unbuilt'),TRANSACTIONS:bindings.durableObject({worker:'flowplan-cf-d1-preview',exportName:'TransactionProbe'})},exports:{TransactionProbe:exports.durableObject({storage:'sqlite'})}}});
