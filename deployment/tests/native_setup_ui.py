# Existing Flowplan hosted regression, carried from parent source af306ad5c4384963c17472320d9582b7368dcb1f.
"""Named inline setup, cancellation and shared Add view controls on HTTPS."""
from pathlib import Path
import json,os,re,subprocess,time,uuid
state=Path(os.environ.get('FLOWPLAN_QA_STATE',str(Path.home()/'.local/state/flowplan-trial')));selection=json.loads((state/'qa-selections.private.json').read_text());session=os.environ['FLOWPLAN_BROWSER_SESSION'];cmd=['agent-browser','--session',session]
def browser(*args):
 r=subprocess.run([*cmd,*args],capture_output=True,text=True,timeout=50)
 if r.returncode:raise RuntimeError('Native browser action failed: '+' '.join(args[:3])+' '+r.stderr[:250])
 return r.stdout
def evaluate(code):
 r=subprocess.run([*cmd,'eval','--stdin','--json'],input=code,capture_output=True,text=True,timeout=50)
 if r.returncode:raise RuntimeError('Browser readback failed')
 d=json.loads(r.stdout);assert d.get('success'),d.get('error');return d['data']['result']
def api(path,body=None):
 init="{method:'POST',headers:{'Content-Type':'application/json','Idempotency-Key':"+json.dumps(str(uuid.uuid4()))+"},body:JSON.stringify("+json.dumps(body)+")}"if body else "{cache:'no-store'}"
 r=evaluate('(async()=>{const r=await fetch('+json.dumps(path)+','+init+');return{status:r.status,data:await r.json()}})()');assert r['status']==200,(path,r);return r['data']
def click(name,scope):
 browser('wait','--fn','Array.from(document.querySelectorAll('+json.dumps(scope+' button')+')).some(e=>[e.textContent.trim(),e.getAttribute("aria-label"),e.title].includes('+json.dumps(name)+'))')
 d=json.loads(browser('snapshot','-i','-c','-s',scope,'--json'))['data'];m=re.search(r'button "'+re.escape(name)+r'"[^\n]*?ref=(e\d+)',d['snapshot']);assert m,(name,d['snapshot'][:600]);browser('click','@'+m[1])
def wait(code):browser('wait','--fn',code)
def fill_label(name,value):
 d=json.loads(browser('snapshot','-i','-c','-s','[role=dialog]','--json'))['data'];m=re.search(r'textbox "'+re.escape(name)+r'"[^\n]*?ref=(e\d+)',d['snapshot']);assert m
 browser('click','@'+m[1]);browser('press','Control+a');browser('press','Backspace')
 if value:browser('keyboard','type',value)
def children(host):return [p for p in api('/api/bootstrap')['pages']if p.get('parent_id')==host and p['kind']=='database'and not p.get('deleted_at')]
fpath=state/'creation-setup-fixture.private.json';f=json.loads(fpath.read_text())if fpath.exists()else{}
if not f or f.get('complete'):f={'host':str(uuid.uuid4())}
fpath.write_text(json.dumps(f,indent=2)+'\n');fpath.chmod(0o600)
known=next((p for p in api('/api/bootstrap')['pages']if p['id']==f['host']),None)
if known and known.get('deleted_at'):api('/api/command',{'action':'page.restore','pageId':f['host']})
if not known:api('/api/command',{'action':'page.create','pageId':f['host'],'workspaceId':selection['workspaceId'],'spaceId':selection['spaceId'],'kind':'document','title':'[QA] Named inline creation'})
evaluate('location.hash='+json.dumps('page='+f['host'])+';true');browser('wait','.tiptap[contenteditable=true]')
if children(f['host']):
 # A prior uncertain submit is read back; retain its source, never duplicate.
 f['inline']=children(f['host'])[0]['id']
cases=[]
if not f.get('inline'):
 browser('click','.tiptap[contenteditable=true]');browser('keyboard','type','/database');browser('wait','.slash-menu');browser('press','Enter');browser('wait','[aria-label="Search data source"]');click('Create new inline database','[role=dialog]')
 browser('wait','[role=radiogroup]');assert len(children(f['host']))==0
 click('Cancel','[role=dialog]');assert len(children(f['host']))==0;cases.append('canceling setup creates no database')
 click('Create new inline database','[role=dialog]');browser('wait','[role=radiogroup]')
 fill_label('Database name','');wait('Array.from(document.querySelectorAll("[role=dialog] button")).some(e=>e.textContent==="Create database"&&e.disabled)')
 fill_label('Database name','Planning board');browser('check','[role=dialog] input[type=radio][value=board]')
 fill_label('View name','Team board')
 assert evaluate('document.querySelectorAll("[role=dialog] .view-type-card").length')==9
 cases.append('setup offers database name, nine native display choices and a view name')
 setup_shot=os.environ.get('FLOWPLAN_SETUP_SCREENSHOT')
 if setup_shot:browser('screenshot',setup_shot)
 click('Create database','[role=dialog]');browser('wait','.linked-database');browser('wait','--text','Team board')
 f['inline']=children(f['host'])[0]['id'];fpath.write_text(json.dumps(f,indent=2)+'\n')
data=api('/api/pages/'+f['inline']);assert data['page']['title']=='Planning board';v=data['database']['views'][0];assert v['type']=='board'and v['name']=='Team board'and v['groupBy']=='status'
assert evaluate('location.hash')=='#page='+f['host'];cases.append('chosen Board and both names are saved before insertion without navigation')
browser('reload');browser('wait','.sidebar');evaluate('location.hash='+json.dumps('page='+f['host'])+';true');browser('wait','--text','Team board')
assert evaluate('Array.from(document.querySelectorAll(".linked-database")).some(e=>e.innerText.includes("Not started")&&e.innerText.includes("In progress")&&e.innerText.includes("Done"))')
cases.append('Board renders its native Status groups after reload')
click('Add view','.linked-database');browser('wait','[role=radiogroup]');browser('snapshot','-i','-c','-s','[role=dialog]');browser('check','[role=dialog] input[type=radio][value=list]');fill_label('Name','Compact records');click('Create view','[role=dialog]');browser('wait','--text','Compact records')
cases.append('the existing Add view dialog still creates a second view with the shared picker')
shot=os.environ.get('FLOWPLAN_SETUP_SCREENSHOT')
api('/api/command',{'action':'page.delete','pageId':f['host']});f['complete']=True;fpath.write_text(json.dumps(f,indent=2)+'\n')
result={'passed':True,'cases':cases,'synthetic':True,'host':f['host'],'database':f['inline'],'cleanup':'synthetic source tree soft-trashed','screenshot':shot};Path(os.environ.get('FLOWPLAN_SETUP_REPORT','/tmp/opencode/flowplan/creation-setup-hosted.json')).write_text(json.dumps(result,indent=2)+'\n');print(json.dumps(result))
