// Explicit offline snapshot inventory; exact bucket only. Does not read live SQL.
import {AwsClient} from 'aws4fetch';
import {readFileSync,writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
const state=process.env.FLOWPLAN_CF_PRIVATE_STATE;
if(!state)throw Error('Explicit private state required');
const env=JSON.parse(readFileSync(state+'/cf-container-env.private.json','utf8'));
if(env.S3_BUCKET!=='flowplan-cf-trial')throw Error('Unexpected bucket');
const inventory=JSON.parse(readFileSync(state+'/cf-files.private.json','utf8'));
if(inventory.missing.length)throw Error('Missing originals');
const client=new AwsClient({accessKeyId:env.S3_ACCESS_KEY_ID,secretAccessKey:env.S3_SECRET_ACCESS_KEY,service:'s3',region:'auto'});
const results=[];let index=0;
async function worker(){while(index<inventory.found.length){const file=inventory.found[index++];const data=readFileSync(file.path);const hash=createHash('sha256').update(data).digest('hex');if(file.sha256&&file.sha256!==hash)throw Error('Source hash differs');const url=env.S3_ENDPOINT+'/'+env.S3_BUCKET+'/'+env.S3_PREFIX+'/uploads/'+file.id;const existing=await client.fetch(url,{method:'HEAD'});if(existing.ok&&existing.headers.get('x-amz-meta-sha256')===hash&&Number(existing.headers.get('content-length'))===data.length){results.push({id:file.id,hash,bytes:data.length,reconciled:true});continue;}if(existing.status!==404&&!existing.ok)throw Error('Unexpected object readback status '+existing.status);if(existing.ok)throw Error('Existing object differs;do not overwrite');const r=await client.fetch(url,{method:'PUT',headers:{'x-amz-meta-sha256':hash},body:data});if(!r.ok)throw Error('R2 PUT failed '+r.status);results.push({id:file.id,hash,bytes:data.length});if(results.length%100===0)console.log(JSON.stringify({objects:results.length,total:inventory.found.length}));}}
await Promise.all([worker(),worker(),worker(),worker()]);
writeFileSync(state+'/cf-r2-objects-verified.private.json',JSON.stringify({objects:results.length,bytes:results.reduce((n,r)=>n+r.bytes,0),results},null,2),{mode:0o600});
console.log(JSON.stringify({verified:results.length,bytes:results.reduce((n,r)=>n+r.bytes,0)}));
