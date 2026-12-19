import {test,mock} from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {documentWindow} from '../lib/workers/document-dom';
import {DOMParser} from '@tiptap/pm/model';
import {documentSchema} from '../lib/document-schema';

test('native document DOM preserves rich parsing without invoking the Node VM or evaluating scripts',()=>{
  const standard=documentWindow(false);
  const call=mock.method(vm.Script.prototype,'runInContext',()=>{throw Error('VM is unavailable in Workers');});
  try {
    const native=documentWindow(true);
    for(const html of ['<p>English <strong>bold</strong> text.</p>','<h2>A heading</h2><ul><li><p>One</p></li><li><p>Two</p></li></ul>','<table><tbody><tr><th><p>Title</p></th></tr><tr><td><p>Value</p></td></tr></tbody></table>']){
      const left=standard.document.createElement('body'),right=native.document.createElement('body');left.innerHTML=html;right.innerHTML=html;
      const parser=DOMParser.fromSchema(documentSchema());
      assert.deepEqual(parser.parse(right as unknown as Node).toJSON(),parser.parse(left as unknown as Node).toJSON());
    }
    native.document.body.innerHTML='<script>globalThis.__syntheticDocumentExecuted=true</script><p onclick="globalThis.__syntheticDocumentExecuted=true">Safe</p>';
    assert.equal((globalThis as any).__syntheticDocumentExecuted,undefined);
    assert.throws(()=>native.eval('1+1'),/evaluation is disabled/);
    assert.equal(call.mock.callCount(),0);
  } finally {call.mock.restore();}
});
