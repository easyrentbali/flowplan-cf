"""Serial read-only matched navigation samples on CF and retained Zeabur.

Only normal recovery login performs its session writes. No document is edited.
Full URLs, IDs, titles and browser artifacts stay in private custody.
"""
from pathlib import Path
import argparse,json,os,sys,time
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from login import login,browser,evaluate
from ops import STATE,private_json
sys.path.insert(0,str(Path(os.environ['FLOWPLAN_EXISTING_OPERATIONS']).parent/'accounting-trial/tests'))
from owned_browser_cleanup import close_owned
p=argparse.ArgumentParser(description=__doc__);p.add_argument('--label',required=True);p.add_argument('--source',required=True);p.add_argument('--deployment',choices=['Cloudflare','Zeabur']);a=p.parse_args()
selection=json.loads((STATE/'qa-selections.private.json').read_text());results=[];clean=[]
if a.deployment and (STATE/('phase14-loading-'+a.label+'-partial.private.json')).exists():
 saved=json.loads((STATE/('phase14-loading-'+a.label+'-partial.private.json')).read_text());results=[x for x in saved['results']if x['deployment']!=a.deployment];clean=saved['cleanup']
try:
 for name,base in [('Cloudflare','https://plan-cf.intra.easyrentbali.com'),('Zeabur','https://plan-test.intra.easyrentbali.com')]:
  if a.deployment and name!=a.deployment:continue
  session='flowplan-loading-'+a.label+'-'+name.lower();os.environ['FLOWPLAN_BASE_URL']=base
  try:
   login(session)
   hydration_started=time.monotonic();browser(session,'wait','--fn',"[...document.querySelectorAll('.sidebar button')].some(x=>Object.keys(x).some(k=>k.startsWith('__reactProps')))");hydration_ms=round((time.monotonic()-hydration_started)*1000)
   if name=='Cloudflare':assert evaluate(session,"fetch('/__native/status').then(r=>r.json()).then(d=>d.source)")==a.source
   boot=evaluate(session,"fetch('/api/bootstrap').then(r=>r.json())")
   pages=[x for x in boot['pages']if x['kind']=='document'and not x.get('deleted_at')]
   target=next(x for x in pages if x['id']==selection['roots'][0]);other=next(x for x in pages if x['id']==selection['roots'][1])
   nav=[]
   for trial in range(3):
    for page,record in [(other,False),(target,True)]:
     code="""(()=>{const expected=TITLE;window.__fpLoading={started:performance.now()};const start=window.__fpLoading.started;location.hash='page='+ID;const ready=()=>{const el=document.querySelector('.page-title');if((el?.value??el?.textContent)?.trim()===expected.trim()&&document.querySelector('.page-content .tiptap')&&!document.querySelector('.page-content .page-skeleton')){const entries=performance.getEntriesByType('resource').filter(x=>x.startTime>=start);window.__fpLoading={done:true,ms:Math.round(performance.now()-start),api:entries.filter(x=>x.name.includes('/api/')).map(x=>({ms:Math.round(x.duration),ttfb:Math.round(x.responseStart-x.startTime),bytes:x.decodedBodySize})),assetBytes:entries.filter(x=>!x.name.includes('/api/')).reduce((s,x)=>s+x.decodedBodySize,0)}}else if(performance.now()-start<45000)requestAnimationFrame(ready);else window.__fpLoading={done:true,error:'editor readiness timeout'}};requestAnimationFrame(ready);return true})()""".replace('TITLE',json.dumps(page['title'])).replace('ID',json.dumps(page['id']))
     evaluate(session,code);browser(session,'wait','--fn','window.__fpLoading?.done===true');item=evaluate(session,'window.__fpLoading');assert not item.get('error'),item
     if record:nav.append(item)
   apis=[]
   for kind,path in [('document','/api/pages/'+target['id']+'?rows=window'),('database','/api/pages/'+selection['easyDatabase']+'?rows=window')]:
    for _ in range(2):
     item=evaluate(session,"(async()=>{const start=performance.now();const r=await fetch("+json.dumps(path)+",{cache:'no-store'});const headers=performance.now();const data=await r.arrayBuffer();return{status:r.status,ms:Math.round(performance.now()-start),ttfb:Math.round(headers-start),bytes:data.byteLength,serverTiming:r.headers.get('Server-Timing')}})()")
     assert item['status']==200;apis.append({'kind':kind,**item})
   results.append({'deployment':name,'url':base,'source':a.source if name=='Cloudflare'else 'retained Node deployment','postSidebarHydrationWaitMs':hydration_ms,'warmDocumentNavigation':nav,'apiSamples':apis,'scope':'3 matching imported-document navigations and2API samples/type; not p95 or load test'})
  except Exception:
   try:private_json(STATE/('phase14-loading-'+a.label+'-'+name+'-snapshot.private.json'),{'snapshot':browser(session,'snapshot','-i','-c'),'dom':evaluate(session,"({titleFields:[...document.querySelectorAll('.page-title')].map(x=>({tag:x.tagName,value:x.value,text:x.textContent})),editors:document.querySelectorAll('.tiptap').length,skeletons:document.querySelectorAll('.page-skeleton').length})")})
   except Exception:pass
   raise
  finally:clean.append(close_owned(session))
 result={'label':a.label,'source':a.source,'results':results,'cleanup':clean,'readOnlyContent':True}
 private_json(STATE/('phase14-loading-'+a.label+'.private.json'),result);print(json.dumps(result))
except Exception:
 private_json(STATE/('phase14-loading-'+a.label+'-partial.private.json'),{'results':results,'cleanup':clean});raise
