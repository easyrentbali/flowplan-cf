import{test}from'node:test';
import assert from'node:assert/strict';
import{mkdtempSync,writeFileSync,existsSync,rmSync}from'node:fs';
import{tmpdir}from'node:os';
import{join}from'node:path';
import{spawnSync}from'node:child_process';

test('legacy container deployment is rejected before credentials or budget mutation',()=>{
 const dir=mkdtempSync(join(tmpdir(),'flowplan-retired-deploy-'));
 try{
  writeFileSync(join(dir,'ops.py'),`from pathlib import Path
STATE=Path(__file__).parent
def read_env(*args,**kwargs): raise AssertionError('Credentials were read')
def private_json(*args,**kwargs): raise AssertionError('Budget was mutated')
`);
  const env={...process.env,FLOWPLAN_EXISTING_OPERATIONS:dir};delete env.FLOWPLAN_CF_CONTAINERS_DISABLED;
  const run=spawnSync('python3',[new URL('../deploy.py',import.meta.url).pathname,'--apply'],{env,encoding:'utf8'});
  assert.notEqual(run.status,0);
  assert.match(run.stderr,/Container hosting is retired/);
  assert.doesNotMatch(run.stderr,/Credentials were read|Budget was mutated/);
  assert.equal(existsSync(join(dir,'cf-trial-budget.private.json')),false);
 }finally{rmSync(dir,{recursive:true,force:true})}
});
