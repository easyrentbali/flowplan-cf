import {test} from '@e2e-dev/web';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

test('native Flowplan: document/record inline lifecycle, named setup and remembered nested side peek',async()=>{
  const source=process.env.FLOWPLAN_EXPECTED_SOURCE;
  assert.match(source??'',/^[a-f0-9]{40}$/);
  const result=execFileSync('python3',[fileURLToPath(new URL('./native_ui_hosted.py',import.meta.url)),'--source',source!,'--session',process.env.FLOWPLAN_UI_SESSION!],{encoding:'utf8',timeout:540000});
  const receipt=JSON.parse(result.trim().split('\n').at(-1)!);
  assert.equal(receipt.passed,true);assert.equal(receipt.source,source);assert.equal(receipt.cases.length,26);
});
