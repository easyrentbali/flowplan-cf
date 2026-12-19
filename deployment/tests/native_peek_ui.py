# Existing Flowplan hosted regression, carried from parent source af306ad5c4384963c17472320d9582b7368dcb1f.
"""Native record-side inline creation and persistent resize acceptance."""
from pathlib import Path
import json,os,subprocess,uuid,re
STATE=Path(os.environ.get('FLOWPLAN_QA_STATE',str(Path.home()/'.local/state/flowplan-trial')));s=json.loads((STATE/'qa-selections.private.json').read_text());base=s['baseURL'];session=os.environ['FLOWPLAN_BROWSER_SESSION'];cmd=['agent-browser','--session',session]
def browser(*args):
 r=subprocess.run([*cmd,*args],capture_output=True,text=True,timeout=55)
 if r.returncode:raise RuntimeError('Native input step failed: '+' '.join(args[:3])+' '+r.stderr[:200])
 return r.stdout
def evaluate(script):
 r=subprocess.run([*cmd,'eval','--stdin','--json'],input=script,capture_output=True,text=True,timeout=50)
 if r.returncode:raise RuntimeError('Browser evaluation failed')
 d=json.loads(r.stdout);assert d.get('success'),d.get('error');return d['data']['result']
def api(path,body=None):
 init="{method:'POST',headers:{'Content-Type':'application/json','Idempotency-Key':"+json.dumps(str(uuid.uuid4()))+"},body:JSON.stringify("+json.dumps(body)+")}"if body else "{cache:'no-store'}"
 r=evaluate('(async()=>{const r=await fetch('+json.dumps(path)+','+init+');return{status:r.status,data:await r.json()}})()');assert r['status']==200,(path,r);return r['data']
def wait(fn):browser('wait','--fn',fn)
def nav(fragment):evaluate('location.hash='+json.dumps(fragment)+';true')
def click(name,scope):
 raw=browser('snapshot','-i','-c','-s',scope,'--json');data=json.loads(raw)['data'];snapshot=data['snapshot']
 match=re.search(r'button "'+re.escape(name)+r'"[^\n]*?ref=(e\d+)',snapshot);assert match,(name,snapshot[:500]);browser('click','@'+match[1])
def fill_label(name,value):
 d=json.loads(browser('snapshot','-i','-c','-s','[role=dialog]:not(.modal-side)','--json'))['data'];m=re.search(r'textbox "'+re.escape(name)+r'"[^\n]*?ref=(e\d+)',d['snapshot']);assert m
 browser('click','@'+m[1]);browser('press','Control+a');browser('press','Backspace');browser('keyboard','type',value)
browser('set','viewport','1920','1080')
fixture_file=STATE/'record-peek-fixture.private.json'
f=json.loads(fixture_file.read_text())if fixture_file.exists()else{}
if not f or f.get('complete'):f={'database':str(uuid.uuid4())}
fixture_file.write_text(json.dumps(f,indent=2)+'\n');fixture_file.chmod(0o600)
boot=api('/api/bootstrap');known=next((p for p in boot['pages']if p['id']==f['database']),None)
if known and known.get('deleted_at'):api('/api/command',{'action':'page.restore','pageId':f['database']})
if not known:api('/api/command',{'action':'page.create','pageId':f['database'],'workspaceId':s['workspaceId'],'spaceId':s['spaceId'],'title':'[QA] Record inline and side peek','kind':'database','databaseKind':'empty'})
data=api('/api/pages/'+f['database'])
if not data['rows']:
 f['row']=api('/api/command',{'action':'row.create','pageId':f['database'],'cells':{'title':'Side peek parent'}})['id'];fixture_file.write_text(json.dumps(f,indent=2)+'\n')
else:f['row']=data['rows'][0]['id']
views=[{**v,'recordOpen':'side'}for v in data['database']['views']]
api('/api/command',{'action':'database.update','pageId':f['database'],'version':data['database']['version'],'fields':data['database']['fields'],'views':views})
fragment='page='+f['database']+'&row='+f['row'];nav(fragment);browser('wait','.modal-side')
wait('!!document.querySelector(".modal-side [role=separator]")')
cases=[]
geometry=lambda:evaluate('(()=>{const p=document.querySelector(".modal-side"),r=p.querySelector("[role=separator]").getBoundingClientRect();return{width:p.getBoundingClientRect().width,x:r.x+r.width/2,y:Math.min(240,innerHeight/2),stored:localStorage.getItem("flowplan-side-panel-record")}})()')
g=geometry();browser('focus','[aria-label="Side peek width"]');browser('press','ArrowLeft');wait('localStorage.getItem("flowplan-side-panel-record") !== null');g2=geometry();assert g2['width']>=g['width'] and int(g2['stored'])==round(g2['width'])
cases.append('side peek keyboard resize uses the native saved width')
# Actual mouse events exercise pointer capture and the native resize handle.
x,y=g2['x'],g2['y'];browser('mouse','move',str(x),str(y));browser('mouse','down');browser('mouse','move',str(x-96),str(y));browser('mouse','up');g3=geometry();assert g3['width']>=g2['width']+80,(g2,g3)
wanted=g3['width'];cases.append('dragging the side peek edge changes its width')
nav('page='+f['database']);wait('!document.querySelector(".modal-side")');nav(fragment);browser('wait','.modal-side');assert abs(geometry()['width']-wanted)<=1
browser('reload');browser('wait','.sidebar');nav(fragment);browser('wait','.modal-side');assert abs(geometry()['width']-wanted)<=1
cases.append('side peek width survives close, reopen and reload')
assert evaluate('Array.from(document.querySelectorAll(".modal-overlay")).every(e=>getComputedStyle(e).backdropFilter==="none")')
cases.append('modal backdrop has no blur')
boot=api('/api/bootstrap');child=next((p for p in boot['pages']if p.get('parent_id')==f['database']and p.get('parent_row_id')==f['row']and not p.get('deleted_at')),None)
if not child:
 browser('wait','.modal-side .tiptap > p:last-child')
 browser('click','.modal-side .tiptap > p:last-child');browser('keyboard','type','/database');browser('wait','.slash-menu');browser('snapshot','-i','-c','-s','.slash-menu');browser('press','Enter');browser('wait','[aria-label="Search data source"]')
 click('Create new inline database','[role=dialog]:not(.modal-side)')
 browser('wait','[role=radiogroup]');browser('snapshot','-i','-c','-s','[role=dialog]:not(.modal-side)')
 fill_label('Database name','Record inline database')
 fill_label('View name','Record table')
 click('Create database','[role=dialog]:not(.modal-side)')
 browser('wait','.modal-side .linked-database');wait('!!document.querySelector(".modal-side .linked-database table")')
 boot=api('/api/bootstrap');child=next(p for p in boot['pages']if p.get('parent_id')==f['database']and p.get('parent_row_id')==f['row']and not p.get('deleted_at'))
f['inline']=child['id'];fixture_file.write_text(json.dumps(f,indent=2)+'\n')
assert child['parent_row_id']==f['row'];cases.append('database slash command creates an inline table inside the side-peek record body')
inline=api('/api/pages/'+child['id'])
assert inline['page']['title']=='Record inline database' and inline['database']['views'][0]['name']=='Record table'
if not inline['rows']:
 wait('Array.from(document.querySelectorAll(".modal-side .linked-database button")).some(e=>e.textContent==="New row")');click('New row','.modal-side .linked-database')
else:browser('click','.modal-side .linked-database .row-title-link')
browser('wait','.record-dialog:not(.modal-side) [aria-label="Record title"]')
browser('fill','.record-dialog:not(.modal-side) [aria-label="Record title"]','Record inline row');browser('press','Enter')
import time
for attempt in range(20):
 if api('/api/pages/'+child['id'])['rows'][0]['cells']['title']=='Record inline row':break
 time.sleep(.25)
else:raise AssertionError('Native record title did not persist')
# The child record's dialog was already mounted before its parent resized.
# Switch it to a side peek and verify it reads the latest shared preference.
# The outer modal may be aria-hidden while its child is open; inspect its
# geometry directly, and use the active accessible separator for input.
click('Open beside','.record-dialog:not(.modal-side)')
wait('document.querySelectorAll(".modal-side").length===2')
widths=evaluate('Array.from(document.querySelectorAll(".modal-side")).map(e=>e.getBoundingClientRect().width)')
assert all(abs(width-wanted)<=1 for width in widths),(wanted,widths)
raw=browser('snapshot','-i','-c','--json');snap=json.loads(raw)['data']['snapshot'];refs=re.findall(r'separator "Side peek width"[^\n]*?ref=(e\d+)',snap)
assert refs;browser('focus','@'+refs[-1]);browser('press','ArrowLeft')
wait('Array.from(document.querySelectorAll(".modal-side")).every(e=>Math.abs(e.getBoundingClientRect().width-Number(localStorage.getItem("flowplan-side-panel-record")))<=1)')
wanted=float(evaluate('Number(localStorage.getItem("flowplan-side-panel-record"))'))
# Close only the nested side peek and keep the parent's latest width.
raw=browser('snapshot','-i','-c','--json');refs=re.findall(r'button "Close"[^\n]*?ref=(e\d+)',json.loads(raw)['data']['snapshot']);browser('click','@'+refs[-1])
wait('document.querySelectorAll(".modal-side").length===1');assert abs(geometry()['width']-wanted)<=1
cases.append('a nested peek opens at the saved width and updates all mounted peeks')
browser('wait','--text','Record inline row')
inline=api('/api/pages/'+child['id']);assert inline['rows'][0]['cells']['title']=='Record inline row';row_id=inline['rows'][0]['id']
cases.append('the inline table is editable inside the record peek')
browser('click','.modal-side .tiptap > p:last-child');browser('press','Home');browser('press','Backspace');browser('press','Backspace');wait('!document.querySelector(".modal-side .linked-database")')
assert api('/api/pages/'+child['id'])['rows'][0]['id']==row_id
browser('press','Control+z');browser('wait','.modal-side .linked-database table');browser('wait','--text','Record inline row')
cases.append('record-body Backspace and Undo preserve the inline source and row')
assert evaluate('Array.from(document.querySelectorAll(".modal-overlay")).every(e=>getComputedStyle(e).backdropFilter==="none")')
shot=os.environ.get('FLOWPLAN_PEEK_SCREENSHOT')
if shot:browser('screenshot',shot)
api('/api/command',{'action':'row.delete','pageId':f['database'],'rowId':f['row']})
boot=api('/api/bootstrap');assert any(p['id']==child['id']and p.get('deleted_at')for p in boot['pages'])
api('/api/command',{'action':'row.trash.restore','trashId':f['row']});assert api('/api/pages/'+child['id'])['rows'][0]['id']==row_id
nav('page='+f['database']);wait('!document.querySelector(".modal-side")');nav(fragment);browser('wait','.modal-side .linked-database table');browser('wait','--text','Record inline row')
cases.append('record trash and restore cascade safely to its inline database')
api('/api/command',{'action':'page.delete','pageId':f['database']});f['complete']=True;fixture_file.write_text(json.dumps(f,indent=2)+'\n')
result={'passed':True,'cases':cases,'database':f['database'],'inlineDatabase':child['id'],'width':wanted,'nestedWidthShared':True,'synthetic':True,'cleanup':'synthetic database tree soft-trashed','screenshot':shot}
Path(os.environ.get('FLOWPLAN_PEEK_REPORT','/tmp/opencode/flowplan/record-peek-hosted.json')).write_text(json.dumps(result,indent=2)+'\n');print(json.dumps(result))
