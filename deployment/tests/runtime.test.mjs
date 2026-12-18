import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const worker=readFileSync(new URL('../worker/src/index.ts',import.meta.url),'utf8');
test('expired trials cannot start a new container and retain external data',()=>{
 assert.ok(worker.indexOf('Date.now()>=Number(this.env.TRIAL_DEADLINE)')<worker.indexOf('this.starting??='));
 assert.match(worker,/storage.setAlarm\(Number\(this.env.TRIAL_DEADLINE\)\)/);
 assert.match(worker,/async alarm\(\).*TRIAL_DEADLINE.*this.stop\(\)/);
});
test('one stable singleton and authenticated recreation control',()=>{
 assert.match(worker,/getByName\('flowplan-cf-singleton'\)/);
 assert.match(worker,/Authorization.*CONTROL_TOKEN.*Unauthorized/);
 assert.match(worker,/c.start\(\{image:c.images.base,instance:'standard-1'/);
});
test('startup requires external SQL,objects and stable secrets',()=>{
 const startup=readFileSync(new URL('../container/start.mjs',import.meta.url),'utf8');
 assert.match(startup,/DATABASE_URL.*startsWith\('postgres'\)/);
 assert.match(startup,/S3_BUCKET.*FLOWPLAN_SECRETS_KEY/);
 assert.match(startup,/--bind','127.0.0.1'/);
});
