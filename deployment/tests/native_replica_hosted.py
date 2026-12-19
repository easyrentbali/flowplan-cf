"""Checkpointed synthetic save/restart and alarm-driven D1 catch-up qualification."""
from pathlib import Path
import argparse,json,os,sys,uuid,time
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from login import login,browser,evaluate
from ops import STATE,private_json
sys.path.insert(0,str(Path(os.environ['FLOWPLAN_EXISTING_OPERATIONS']).parent/'accounting-trial/tests'))
from owned_browser_cleanup import close_owned
p=argparse.ArgumentParser(description=__doc__);p.add_argument('--source',required=True);p.add_argument('--session',required=True);a=p.parse_args();os.environ['FLOWPLAN_BASE_URL']='https://plan-cf.intra.easyrentbali.com'
fixture=json.loads((STATE/'cf-native-application-fixture.private.json').read_text());path=STATE/('phase14-restart-'+a.source+'.private.json')
operation=json.loads(path.read_text())if path.exists()else{'id':str(uuid.uuid4()),'page':fixture['page']}
assert operation['page']==fixture['page'];private_json(path,operation)
secret=json.loads((STATE/'cf-native-app-secrets.private.json').read_text())['CONTROL_TOKEN']
try:
 login(a.session)
 status=evaluate(a.session,"fetch('/__native/status').then(r=>r.json())");assert status['source']==a.source and status['replication']['authority']=='durable SQLite'
 if not operation.get('saveSent'):
  operation['saveSent']=True;operation['activationBefore']=status['activation'];private_json(path,operation)
  code="""(async()=>{const start=performance.now();const r=await fetch('/api/command',{method:'POST',headers:{'Content-Type':'application/json','Idempotency-Key':KEY},body:JSON.stringify({action:'page.update',pageId:PAGE,patch:{font:'serif'}})});await r.arrayBuffer();const savedMs=Math.round(performance.now()-start);const status=await fetch('/__native/status').then(r=>r.json());return{status:r.status,savedMs,replication:status.replication}})()""".replace('KEY',json.dumps(operation['id'])).replace('PAGE',json.dumps(fixture['page']))
  operation['save']=evaluate(a.session,code);private_json(path,operation);assert operation['save']['status']==200
 else:
  # Read back an uncertain operation; never submit another mutation identity.
  read=evaluate(a.session,"fetch("+json.dumps('/api/pages/'+fixture['page'])+").then(r=>r.json()).then(d=>d.page.font)");assert read=='serif','Reconcile the retained save before continuing'
 if not operation.get('restartSent'):
  operation['restartSent']=True;private_json(path,operation)
  operation['restart']=evaluate(a.session,"(async()=>{try{const r=await fetch('/__native/restart',{method:'POST',headers:{Authorization:'Bearer '+"+json.dumps(secret)+"}});await r.body?.cancel();return{status:r.status}}catch{return{connectionReset:true}}})()");private_json(path,operation)
 current=evaluate(a.session,"fetch('/__native/status').then(r=>r.json())");assert current['activation']!=operation['activationBefore']and current['source']==a.source
 page=evaluate(a.session,"fetch("+json.dumps('/api/pages/'+fixture['page'])+").then(r=>r.json())");assert page['page']['font']=='serif'
 # Read-only polling permits the persisted alarm to drain without manual flush.
 deadline=time.monotonic()+60
 while current['replication']['pendingJournals']and time.monotonic()<deadline:
  time.sleep(1);current=evaluate(a.session,"fetch('/__native/status').then(r=>r.json())")
 assert current['replication']['pendingJournals']==0 and current['replication']['localEpoch']==current['replication']['replicatedEpoch'],current['replication']
 stream=evaluate(a.session,"(async()=>{const t=performance.now();const r=await fetch('/',{cache:'no-store'});const h=performance.now();const reader=r.body.getReader();const first=await reader.read();const firstAt=performance.now();let bytes=first.value?.byteLength??0;while(true){const next=await reader.read();if(next.done)break;bytes+=next.value.byteLength}return{status:r.status,headersMs:Math.round(h-t),firstChunkMs:Math.round(firstAt-t),completeMs:Math.round(performance.now()-t),firstBytes:first.value?.byteLength??0,totalBytes:bytes,type:r.headers.get('content-type')}})()");assert stream['status']==200 and 'text/html'in stream['type']
 result={'passed':True,'source':a.source,'saveMs':operation['save']['savedMs'],'pendingAfterSave':operation['save']['replication']['pendingJournals'],'restartChangedActivation':True,'pageAndSessionPersisted':True,'alarmCatchup':True,'replication':current['replication'],'htmlStream':stream,'syntheticOnly':True,'uncertainMutationReplay':False}
 private_json(STATE/'phase14-replica-hosted.json',result);print(json.dumps(result));operation['complete']=True;private_json(path,operation)
finally:private_json(STATE/'phase14-replica-browser-cleanup.json',close_owned(a.session))
