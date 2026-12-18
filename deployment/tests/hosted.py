"""Hosted-only Cloudflare persistence regression; creates synthetic content only."""
from pathlib import Path
import argparse,json,os,sys,uuid,urllib.request
sys.path.insert(0,os.environ['FLOWPLAN_EXISTING_OPERATIONS'])
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from ops import STATE,private_json
from login import evaluate
p=argparse.ArgumentParser();p.add_argument('phase',choices=['write','read','recreate','cleanup']);a=p.parse_args()
session=os.environ['FLOWPLAN_BROWSER_SESSION']
fixture=STATE/'cf-hosted-fixture.private.json'
f=json.loads(fixture.read_text())if fixture.exists()else {'page':str(uuid.uuid4()),'file':str(uuid.uuid4())}
private_json(fixture,f)
def api(path,body=None):
 init="{method:'POST',headers:{'Content-Type':'application/json','Idempotency-Key':"+json.dumps(str(uuid.uuid4()))+"},body:JSON.stringify("+json.dumps(body)+")}"if body is not None else"{cache:'no-store'}"
 return evaluate(session,'(async()=>{const r=await fetch('+json.dumps(path)+','+init+');return {status:r.status,data:await r.json()}})()')
boot=api('/api/bootstrap');assert boot['status']==200
status=api('/__trial/status');assert status['status']==200 and not status['data']['expired'];assert status['data']['repository']=='easyrentbali/flowplan-cf'
if a.phase=='write':
 selection=json.loads((STATE/'qa-selections.private.json').read_text())
 known=next((p for p in boot['data']['pages']if p['id']==f['page']),None)
 if not known:assert api('/api/command',{'action':'page.create','pageId':f['page'],'workspaceId':selection['workspaceId'],'spaceId':selection['spaceId'],'kind':'document','title':'[QA] Cloudflare durable storage'})['status']==200
 upload=evaluate(session,"""(async()=>{const data=new Uint8Array(2097153);for(let i=0;i<data.length;i++)data[i]=i%251;const form=new FormData();form.set('pageId',PAGE);form.set('fileId',FILE);form.set('file',new File([data],'synthetic-cloudflare-original.bin',{type:'application/octet-stream'}));const r=await fetch('/api/upload',{method:'POST',body:form});const text=await r.text();let result;try{result=JSON.parse(text)}catch{return{status:r.status,error:text.slice(0,120)}}if(!r.ok)return{status:r.status,error:result.error};const original=await fetch(result.url);const bytes=await original.arrayBuffer();return{status:r.status,id:result.id,url:result.url,bytes:bytes.byteLength,hash:Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))).map(x=>x.toString(16).padStart(2,'0')).join('')}})()""".replace('PAGE',json.dumps(f['page'])).replace('FILE',json.dumps(f['file'])))
 f['upload']=upload;private_json(fixture,f);assert upload['status']==200 and upload['bytes']==2097153 and upload['hash']=='72bcf8fa6c73c0a650f5c83f47e54290ba2fe60ac6cb0d8fe5b0a41dd57a0844',upload
elif a.phase=='recreate':
 record=STATE/'cf-recreate.private.json'
 prior=json.loads(record.read_text())if record.exists()else None
 if prior:
  assert prior.get('status')==200 and prior.get('data',{}).get('stopped'), 'Uncertain recreation: inspect checkpoint'
 else:
  admission=STATE/'cf-recreate-admission.private.json'
  assert not admission.exists(),'Prior control operation requires reconciliation'
  private_json(admission,{'operation':'cf-recreate-1','state':'admitted'})
  token=json.loads((STATE/'cf-control-token.private.json').read_text())['token']
  result=evaluate(session,"(async()=>{const r=await fetch('/__trial/recreate',{method:'POST',headers:{Authorization:'Bearer '+"+json.dumps(token)+"}});return{status:r.status,data:await r.json()}})()")
  private_json(record,result);assert result['status']==200
elif a.phase=='read':
 assert any(p['id']==f['page'] and not p.get('deleted_at')for p in boot['data']['pages'])
 read=evaluate(session,"""(async()=>{const r=await fetch(URL,{cache:'no-store'});const b=await r.arrayBuffer();return{status:r.status,bytes:b.byteLength,hash:Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',b))).map(x=>x.toString(16).padStart(2,'0')).join('')}})()""".replace('URL',json.dumps(f['upload']['url'])))
 assert read['status']==200 and read['bytes']==2097153 and read['hash']==f['upload']['hash'],read
 f['readback']=read;private_json(fixture,f)
else:assert api('/api/command',{'action':'page.delete','pageId':f['page']})['status']==200
result={'phase':a.phase,'passed':True,'host':'https://plan-cf.intra.easyrentbali.com','source':status['data']['source'],'syntheticOnly':True,'pagePersisted':True,'uploadBytes':f.get('upload',{}).get('bytes'),'fileHashVerified':a.phase in ['write','read'],'sessionSurvived':a.phase=='read'}
private_json(STATE/('cf-hosted-'+a.phase+'.json'),result);print(json.dumps(result))
