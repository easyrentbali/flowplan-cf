import {test} from 'node:test';
import assert from 'node:assert/strict';
import {requestWithBody} from '../lib/request-copy';

test('native stream copy accepts a framework request facade and preserves request metadata',async()=>{
  const original=new Request('https://native.example.test/api/command',{method:'POST',headers:{'content-type':'application/json','idempotency-key':'synthetic-operation'},body:'{"synthetic":true}',redirect:'manual'});
  const facade=Object.fromEntries(['url','method','headers','signal','redirect','credentials','cache','mode','referrer','referrerPolicy','integrity','keepalive','body'].map(k=>[k,original[k as keyof Request]])) as unknown as Request;
  assert.equal(facade instanceof Request,false);
  const copied=requestWithBody(facade,facade.body!);
  assert.equal(copied.url,original.url);assert.equal(copied.method,'POST');assert.equal(copied.redirect,'manual');
  assert.equal(copied.headers.get('idempotency-key'),'synthetic-operation');assert.deepEqual(await copied.json(),{synthetic:true});
});
