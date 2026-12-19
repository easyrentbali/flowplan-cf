import type {E2EConfig} from 'e2e';
import {web} from '@e2e-dev/web';
const endpoint=new URL(process.env.FLOWPLAN_CDP!);
if(endpoint.protocol!=='http:'||endpoint.hostname!=='127.0.0.1'||!endpoint.port)throw Error('Use the owned runner browser CDP endpoint');
export default {tests:['native.e2e.ts'],output:'.e2e/flowplan-native',workers:1,retries:0,cache:'off',timeout:600000,targets:[{name:'flowplan-native',engine:web({connect:{cdpEndpoint:()=>endpoint.origin}}),app:{url:'https://plan-cf.intra.easyrentbali.com',environment:'production'}}]}satisfies E2EConfig;
