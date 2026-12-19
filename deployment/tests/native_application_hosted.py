"""Hosted native app persistence checks; only synthetic pages/files are changed.

Run using an already authenticated named agent-browser session. Retain the
private fixture/checkpoints between phases; never replay an uncertain upload.
"""
from pathlib import Path
import argparse,json,os,sys,uuid
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from login import browser,evaluate
from ops import STATE,private_json

p=argparse.ArgumentParser(description=__doc__)
p.add_argument('phase',choices=['inspect','write','read','ai','cleanup'])
p.add_argument('--session',required=True);p.add_argument('--source',required=True)
a=p.parse_args();session=a.session

def api(path,body=None,key=None):
    init="{cache:'no-store'}" if body is None else "{method:'POST',headers:{'Content-Type':'application/json','Idempotency-Key':"+json.dumps(key or str(uuid.uuid4()))+"},body:JSON.stringify("+json.dumps(body)+")}" 
    return evaluate(session,"(async()=>{const r=await fetch("+json.dumps(path)+","+init+");const text=await r.text();let data;try{data=JSON.parse(text)}catch{data={error:text.slice(0,150)}}return{status:r.status,data}})()")

status=api('/__native/status');assert status['status']==200,status
assert status['data']['source']==a.source and status['data']['containers']is False and status['data']['trialExpiry']is None,status
boot=api('/api/bootstrap');assert boot['status']==200,boot
fixture=STATE/'cf-native-application-fixture.private.json'
f=json.loads(fixture.read_text()) if fixture.exists() else {'page':str(uuid.uuid4()),'file':str(uuid.uuid4()),'createOperation':str(uuid.uuid4())}
private_json(fixture,f)
result={'phase':a.phase,'source':a.source,'url':evaluate(session,'location.origin'),'syntheticOnly':True}
if a.phase=='inspect':
    browser(session,'wait','.sidebar')
    result.update({'workspaceCount':len(boot['data']['workspaces']),'pageCount':len(boot['data']['pages']),'instanceAdmin':boot['data']['user']['isAdmin'],'nativeUIRendered':True})
elif a.phase=='write':
    existing=next((x for x in boot['data']['pages'] if x['id']==f['page']),None)
    if not existing:
        selection=json.loads((STATE/'qa-selections.private.json').read_text())
        created=api('/api/command',{'action':'page.create','pageId':f['page'],'workspaceId':selection['workspaceId'],'spaceId':selection['spaceId'],'kind':'document','title':'[QA] Native Workers durable storage'},f['createOperation'])
        assert created['status']==200,created
    assert not f.get('uploadSent'),'Inspect the retained upload operation; no uncertain upload replay'
    f['uploadSent']=True;private_json(fixture,f)
    upload=evaluate(session,"""(async()=>{const data=new Uint8Array(2097153);for(let i=0;i<data.length;i++)data[i]=i%251;const form=new FormData();form.set('pageId',PAGE);form.set('fileId',FILE);form.set('file',new File([data],'synthetic-native-original.bin',{type:'application/octet-stream'}));const r=await fetch('/api/upload',{method:'POST',body:form});const raw=await r.text();let item;try{item=JSON.parse(raw)}catch{return{status:r.status,error:raw.slice(0,150)}}if(!r.ok)return{status:r.status,error:item.error};const original=await fetch(item.url);const bytes=await original.arrayBuffer();return{status:r.status,id:item.id,url:item.url,downloadStatus:original.status,bytes:bytes.byteLength,hash:Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))).map(x=>x.toString(16).padStart(2,'0')).join('')}})()""".replace('PAGE',json.dumps(f['page'])).replace('FILE',json.dumps(f['file'])))
    f['upload']=upload;private_json(fixture,f)
    assert upload['status']==upload['downloadStatus']==200 and upload['bytes']==2097153 and upload['hash']=='72bcf8fa6c73c0a650f5c83f47e54290ba2fe60ac6cb0d8fe5b0a41dd57a0844',upload
    result.update({'fileHashVerified':True,'uploadBytes':upload['bytes'],'pageCreated':True})
elif a.phase=='read':
    page=api('/api/pages/'+f['page']);assert page['status']==200,page
    read=evaluate(session,"""(async()=>{const r=await fetch(URL,{cache:'no-store'});const bytes=await r.arrayBuffer();return{status:r.status,bytes:bytes.byteLength,hash:Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))).map(x=>x.toString(16).padStart(2,'0')).join('')}})()""".replace('URL',json.dumps(f['upload']['url'])))
    assert read['status']==200 and read['bytes']==f['upload']['bytes'] and read['hash']==f['upload']['hash'],read
    result.update({'pagePersisted':True,'fileHashVerified':True,'sessionPersisted':True})
elif a.phase=='ai':
    assert not f.get('aiSent'),'Inspect retained AI checkpoint before another request'
    f['aiSent']=True;private_json(fixture,f)
    ai=evaluate(session,"""(async()=>{const r=await fetch('/api/ai/write',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({pageId:PAGE,action:'prompt',instruction:'Reply in English with exactly: The Cloudflare app is ready.',context:false,links:false,locale:'en'})});const text=await r.text();return{status:r.status,text:text.slice(0,180),model:r.headers.get('X-Flowplan-AI-Model')}})()""".replace('PAGE',json.dumps(f['page'])))
    f['ai']=ai;private_json(fixture,f);assert ai['status']==200 and 'The Cloudflare app is ready.' in ai['text'],ai
    result.update({'nativeProviderTest':True,'englishResponse':True,'model':ai.get('model')})
else:
    deleted=api('/api/command',{'action':'page.delete','pageId':f['page']});assert deleted['status']==200,deleted
    f['cleaned']=True;private_json(fixture,f);result['syntheticPageSoftTrashed']=True
result['passed']=True
private_json(STATE/('cf-native-app-'+a.phase+'.json'),result);print(json.dumps(result))
