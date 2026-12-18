import { bindings, defineConfig, defineContainer, exports } from 'cf/config';
import process from 'node:process';
import * as entrypoint from './src/index.ts' with { type:'cf-worker' };
const reference=process.env.FLOWPLAN_CF_IMAGE;
if(!reference?.startsWith('registry.cloudflare.com/0369cdefda56cab0966bfe7cccb10bdd/flowplan-cf'))throw Error('Use the reviewed account-scoped image reference');
const app=defineContainer({name:'flowplan-cf-trial',schedulingPolicy:'durable-object',images:{base:{reference}}});
export default defineConfig({worker:{name:'flowplan-cf-trial',compatibilityDate:'2026-12-18',entrypoint,workersDev:false,domains:['plan-cf.intra.easyrentbali.com'],env:{FLOWPLAN:bindings.durableObject({worker:'flowplan-cf-trial',exportName:'Flowplan'}),CONTAINER_ENV_JSON:bindings.secret(),CONTROL_TOKEN:bindings.secret(),TRIAL_DEADLINE:bindings.text(process.env.FLOWPLAN_CF_DEADLINE||'0'),CONTAINERS_DISABLED:bindings.text(process.env.FLOWPLAN_CF_CONTAINERS_DISABLED||'false'),DEPLOYMENT_SOURCE:bindings.text(process.env.FLOWPLAN_CF_SOURCE||'unbuilt')},exports:{Flowplan:exports.durableObject({storage:'sqlite',container:app})}},containers:[app]});
