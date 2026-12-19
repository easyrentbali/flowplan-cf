import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {rolldown} from 'vite/rolldown';

test('shared schema enums initialize before consumers across a generated chunk cycle', async () => {
  const root=await mkdtemp(join(tmpdir(),'flowplan-module-order-'));
  try {
    await writeFile(join(root,'ranges.mjs'),'export const ranges=["any","today"];');
    await writeFile(join(root,'schema.mjs'),'import {ranges} from "./ranges.mjs";export const schema=Object.values(ranges);');
    await writeFile(join(root,'main.mjs'),'import "./ranges.mjs";import {schema} from "./schema.mjs";export const actual=schema;');
    for(const strictExecutionOrder of [true]) {
      const bundle=await rolldown({input:join(root,'main.mjs'),logLevel:'silent'});
      const dir=join(root,String(strictExecutionOrder));
      await bundle.write({dir,format:'esm',entryFileNames:'main.mjs',chunkFileNames:'[name].mjs',strictExecutionOrder,manualChunks:id=>id.endsWith('/schema.mjs')?'schema':'state'});
      await bundle.close();
      const load=()=>import(pathToFileURL(join(dir,'main.mjs')).href);
      if(strictExecutionOrder) assert.deepEqual((await load()).actual,['any','today']);

    }
  } finally {await rm(root,{recursive:true,force:true});}
});
