// Private prepared import objects only. Conditional immutable R2 publication.
import { AwsClient } from 'aws4fetch';
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { resolve, basename } from 'node:path';
const state=process.env.FLOWPLAN_CF_PRIVATE_STATE, directory=process.env.FLOWPLAN_NATIVE_IMPORT;
if(!state||!directory)throw Error('Explicit private state/import directory required');
const env=JSON.parse(readFileSync(resolve(state,'cf-container-env.private.json'),'utf8'));
if(env.S3_BUCKET!=='flowplan-cf-trial')throw Error('Unexpected bucket');
const manifest=JSON.parse(readFileSync(resolve(directory,'manifest.json'),'utf8'));
const prefix='flowplan-cf/native-imports/'+manifest.sourceSHA256+'/';
const client=new AwsClient({accessKeyId:env.S3_ACCESS_KEY_ID,secretAccessKey:env.S3_SECRET_ACCESS_KEY,service:'s3',region:'auto',retries:0});
const files=[...manifest.parts,{key:prefix+'manifest.json'}];let verified=0;
for(const file of files){
 if(!file.key.startsWith(prefix)||file.key.includes('..'))throw Error('Import path identity mismatch');
 const data=readFileSync(resolve(directory,basename(file.key))), hash=createHash('sha256').update(data).digest('hex');
 if(file.sha256&&file.sha256!==hash)throw Error('Prepared bytes changed');
 const url=env.S3_ENDPOINT+'/'+env.S3_BUCKET+'/'+file.key;
 const head=await client.fetch(url,{method:'HEAD'});
 if(head.ok){if(head.headers.get('x-amz-meta-sha256')!==hash||Number(head.headers.get('content-length'))!==data.length)throw Error('Existing import object mismatch');}
 else{
  if(head.status!==404)throw Error('Import object readback unavailable');
  const put=await client.fetch(url,{method:'PUT',headers:{'If-None-Match':'*','x-amz-meta-sha256':hash},body:data});
  if(!put.ok)throw Error('Import publication uncertain; read back the exact object before resuming');
 }
 verified++;
 if(verified%25===0)console.log(JSON.stringify({verified,total:files.length}));
}
writeFileSync(resolve(state,'cf-native-import-r2-receipt.private.json'),JSON.stringify({verified,manifestKey:prefix+'manifest.json',sourceSHA256:manifest.sourceSHA256},null,2),{mode:0o600});
console.log(JSON.stringify({verified,manifestKey:prefix+'manifest.json'}));
