import{test}from'node:test';
import assert from'node:assert/strict';
import{DatabaseSync}from'node:sqlite';
import{mkdtempSync,readFileSync,rmSync}from'node:fs';
import{tmpdir}from'node:os';
import{join}from'node:path';
import{spawnSync}from'node:child_process';
const script=new URL('../check-d1-source.mjs',import.meta.url);
function check(setup,expected,verify){
 const dir=mkdtempSync(join(tmpdir(),'flowplan-d1-admission-'));
 try{
  const source=join(dir,'snapshot.sqlite'),output=join(dir,'report.json');
  const db=new DatabaseSync(source);setup(db);db.close();
  const before=readFileSync(source);const run=spawnSync(process.execPath,[script.pathname,'--snapshot',source,'--output',output],{encoding:'utf8'});
  assert.equal(run.status,expected,run.stderr);assert.deepEqual(readFileSync(source),before,'Read-only admission changed source bytes');
  const report=JSON.parse(readFileSync(output,'utf8'));assert.equal(report.customerValuesIncluded,false);verify(report);
 }finally{rmSync(dir,{recursive:true,force:true})}
}
test('valid SQLite data passes offline D1 admission without exporting its values',()=>check(db=>{
 db.exec('CREATE TABLE records(id TEXT PRIMARY KEY,value TEXT)');db.prepare('INSERT INTO records VALUES(?,?)').run('private-id','DO_NOT_EXPORT');
},0,report=>{assert.equal(report.readyForDirectImport,true);assert.equal(report.integrity,true);assert.ok(!JSON.stringify(report).includes('DO_NOT_EXPORT'));assert.ok(!JSON.stringify(report).includes('private-id'))}));
test('dynamic-type oversized values block import and retain only schema/size facts',()=>check(db=>{
 db.exec('CREATE TABLE records(id TEXT PRIMARY KEY,value INTEGER)');db.prepare('INSERT INTO records VALUES(?,?)').run('private-id','x'.repeat(1_900_001));
},2,report=>{assert.equal(report.readyForDirectImport,false);assert.ok(report.blockers.some(b=>b.kind==='cellBytes'&&b.column==='value'));assert.ok(report.blockers.some(b=>b.kind==='estimatedRowBytes'))}));
test('wide tables block D1 admission and quoted identifiers remain safe',()=>check(db=>{
 db.exec('CREATE TABLE "safe""name"('+Array.from({length:101},(_,i)=>'c'+i+' TEXT').join(',')+')');
},2,report=>{assert.ok(report.blockers.some(b=>b.kind==='columns'&&b.actual===101));assert.equal(report.tables[0].table,'safe"name')}));
