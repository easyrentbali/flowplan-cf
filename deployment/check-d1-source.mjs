// Offline, read-only source admission. Emits schema/size facts, never row data.
import {DatabaseSync} from 'node:sqlite';
import {createReadStream,writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {parseArgs} from 'node:util';
const {values}=parseArgs({options:{snapshot:{type:'string'},output:{type:'string'}}});
if(!values.snapshot||!values.output)throw Error('Explicit --snapshot and --output are required');
const hash=createHash('sha256');for await(const chunk of createReadStream(values.snapshot))hash.update(chunk);
const d=new DatabaseSync(values.snapshot,{readOnly:true});
const quote=x=>'"'+x.replaceAll('"','""')+'"';
const schema=d.prepare("SELECT name,sql FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all();
const tables=[];
for(const table of schema){
 const columns=d.prepare('PRAGMA table_info('+quote(table.name)+')').all();
 // SQLite's dynamic types can hold text in a nominal INTEGER column.
 const variable=columns;
 const sums=columns.map(c=>'CASE WHEN '+quote(c.name)+' IS NULL THEN 0 WHEN typeof('+quote(c.name)+") IN ('text','blob') THEN length(CAST("+quote(c.name)+' AS BLOB)) ELSE 8 END');
 const sizes=variable.length?d.prepare('SELECT '+variable.map(c=>'max(length(CAST('+quote(c.name)+' AS BLOB))) AS '+quote(c.name)).join(',')+' FROM '+quote(table.name)).get():{};
 const maxRow=columns.length?d.prepare('SELECT max('+sums.join('+')+') AS bytes FROM '+quote(table.name)).get().bytes:0;
 tables.push({table:table.name,columns:columns.length,virtual:/^CREATE VIRTUAL TABLE/i.test(table.sql||''),schemaBytes:Buffer.byteLength(table.sql||''),estimatedMaximumRowBytes:Number(maxRow||0),oversizedCells:variable.filter(c=>Number(sizes[c.name]||0)>1_900_000).map(c=>({column:c.name,bytes:Number(sizes[c.name])}))});
}
const integrity=d.prepare('PRAGMA quick_check').all();d.close();
const blockers=tables.flatMap(t=>[
 ...(t.columns>100?[{table:t.table,kind:'columns',actual:t.columns,limit:100}]:[]),
 ...(t.schemaBytes>100_000?[{table:t.table,kind:'statementBytes',actual:t.schemaBytes,limit:100_000}]:[]),
 ...(t.estimatedMaximumRowBytes>1_900_000?[{table:t.table,kind:'estimatedRowBytes',actual:t.estimatedMaximumRowBytes,limit:1_900_000}]:[]),
 ...t.oversizedCells.map(c=>({table:t.table,kind:'cellBytes',column:c.column,actual:c.bytes,limit:1_900_000})),
]);
const result={snapshotSHA256:hash.digest('hex'),readOnly:true,customerValuesIncluded:false,integrity:integrity.every(r=>Object.values(r)[0]==='ok'),schemaTables:tables.length,tables,blockers,readyForDirectImport:blockers.length===0,notes:['Row size is a conservative payload estimate; hosted D1 import must independently verify actual limits.','This does not check query dialects, triggers, application transaction behavior or runtime parity.','Oversized contents must retain their exact bytes in private R2 with verified metadata; never truncate.']};
writeFileSync(values.output,JSON.stringify(result,null,2)+'\n');
console.log(JSON.stringify({tables:tables.length,blockers:blockers.length,readyForDirectImport:result.readyForDirectImport}));
process.exitCode=!result.integrity?1:blockers.length?2:0;
