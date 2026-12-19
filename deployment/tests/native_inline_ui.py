# Existing Flowplan hosted regression, carried from parent source af306ad5c4384963c17472320d9582b7368dcb1f.
"""Hosted native input regression; mutates only its checkpointed synthetic fixture."""
from pathlib import Path
import json
import os
import subprocess
import uuid

STATE=Path(os.environ.get('FLOWPLAN_QA_STATE',str(Path.home()/'.local/state/flowplan-trial')))
selection=json.loads((STATE/'qa-selections.private.json').read_text())
base=selection['baseURL'];session=os.environ['FLOWPLAN_BROWSER_SESSION']
cmd=['agent-browser','--session',session]
def browser(*args):
 r=subprocess.run([*cmd,*args],capture_output=True,text=True,timeout=50)
 if r.returncode:raise RuntimeError('agent-browser action failed: '+' '.join(args[:3])+' '+r.stderr[:300])
 return r.stdout
def evaluate(script):
 r=subprocess.run([*cmd,'eval','--stdin','--json'],input=script,capture_output=True,text=True,timeout=50)
 if r.returncode:raise RuntimeError('Browser evaluation failed: '+r.stderr[:300])
 data=json.loads(r.stdout)
 if not data.get('success'):raise RuntimeError('Browser returned an evaluation failure')
 return data['data']['result']
def api(path,body=None):
 init="{method:'POST',headers:{'Content-Type':'application/json','Idempotency-Key':"+json.dumps(str(uuid.uuid4()))+"},body:JSON.stringify("+json.dumps(body)+")}" if body else "{cache:'no-store'}"
 result=evaluate('(async()=>{const r=await fetch('+json.dumps(path)+','+init+');return {status:r.status,data:await r.json()}})()')
 assert result['status']==200,(path,result)
 return result['data']
def find(role,name):browser('find','role',role,'click','--name',name,'--exact')
def wait(fn):browser('wait','--fn',fn)
def navigate(fragment):
 evaluate('location.hash='+json.dumps(fragment)+';true')
cases=[]
fixture_file=STATE/'hosted-fixture.private.json'
if fixture_file.exists():
 fixture=json.loads(fixture_file.read_text())
 if fixture.get('complete'):fixture={'host':str(uuid.uuid4())}
else:fixture={'host':str(uuid.uuid4())}
fixture_file.write_text(json.dumps(fixture,indent=2)+'\n');fixture_file.chmod(0o600)
host=fixture['host']
boot=api('/api/bootstrap')
present=next((p for p in boot['pages']if p['id']==host),None)
if not present or present.get('deleted_at'):
 if fixture.get('database'):api('/api/command',{'action':'page.restore','pageId':host})
 else:api('/api/command',{'action':'page.create','pageId':host,'workspaceId':selection['workspaceId'],'spaceId':selection['spaceId'],'title':'[QA] Inline creation and lifecycle','kind':'document'})
api('/api/command',{'action':'page.move','pageId':host,'spaceId':selection['spaceId']})
navigate('page='+host)
browser('wait','.tiptap[contenteditable=true]')
wait('!document.querySelector("[role=dialog]")')
# Inspect exact-operation readback before creating an inline source again.
boot=api('/api/bootstrap');child=next((p for p in boot['pages'] if p.get('parent_id')==host and p['kind']=='database'),None)
if child is None:
 browser('click','.tiptap[contenteditable=true]');browser('keyboard','type','/database')
 browser('wait','.slash-menu');browser('snapshot','-i','-c','-s','.slash-menu')
 browser('press','Enter');browser('wait','[role=dialog]')
 wait('Array.from(document.querySelectorAll("[role=dialog] button")).some(e=>e.textContent.trim()==="Create new inline database")')
 browser('snapshot','-i','-c','-s','[role=dialog]');find('button','Create new inline database')
 browser('wait','[role=radiogroup]');browser('snapshot','-i','-c','-s','[role=dialog]')
 before=api('/api/bootstrap');assert not any(p.get('parent_id')==host and p['kind']=='database'for p in before['pages'])
 find('button','Create database')
 browser('wait','.linked-database');wait('!!(document.querySelector(".linked-database [role=grid]") || document.querySelector(".linked-database table"))')
 boot=api('/api/bootstrap');child=next(p for p in boot['pages'] if p.get('parent_id')==host and p['kind']=='database')
fixture['database']=child['id'];fixture_file.write_text(json.dumps(fixture,indent=2)+'\n')
db=api('/api/pages/'+child['id'])
assert [f['id']for f in db['database']['fields']]==['title','status']
assert len(db['database']['views'])==1 and db['database']['views'][0]['type']=='table'
assert evaluate('location.hash')=='#page='+host
cases.append('slash command creates a live minimal table at the cursor without navigation')
assert child['parent_id']==host and not next(p for p in boot['pages'] if p['id']==child['id']).get('deleted_at')
cases.append('inline source remains nested under its parent')
browser('wait','--text','New row')
if not db['rows']:
 find('button','New row')
else:
 browser('find','first','.linked-database .row-title-link','click')
browser('wait','[aria-label="Record title"]')
browser('snapshot','-i','-c','-s','[role=dialog]')
browser('fill','[aria-label="Record title"]','Synthetic inline persistence');browser('press','Enter')
status=api('/api/pages/'+child['id'])['rows'][0]['cells'].get('status')
if status!='Done':
 find('button','Status: empty, change');browser('wait','[role=option]');browser('snapshot','-i','-c','-s','[role=listbox]');find('option','Done')
wait('!document.querySelector("[role=dialog] [role=listbox]")')
browser('find','first','[role=dialog] button[aria-label="Close"]','click')
browser('reload');browser('wait','.sidebar');navigate('page='+host);browser('wait','.linked-database');browser('wait','--text','Synthetic inline persistence')
db=api('/api/pages/'+child['id']);row=db['rows'][0]
assert row['cells']=={'title':'Synthetic inline persistence','status':'Done'},row['cells']
cases.append('native row title/status edits persist after reload')
# Real Backspace selects the atom first, then removes its reference.
browser('click','.tiptap > p:last-child');browser('press','Home');browser('press','Backspace');browser('press','Backspace')
wait('document.querySelectorAll(".linked-database").length===0')
assert api('/api/pages/'+child['id'])['rows'][0]['id']==row['id']
cases.append('Backspace removes the block while retaining its database and rows')
browser('press','Control+z');browser('wait','.linked-database');browser('wait','--text','Synthetic inline persistence')
cases.append('Undo restores the same editable inline database')
# Move into an existing imported wrapper in the same space; then move the
# entire synthetic tree to a dedicated synthetic space (native space API).
move_parent=selection['roots'][0]
api('/api/command',{'action':'page.move','pageId':host,'targetId':move_parent,'placement':'inside'})
assert api('/api/pages/'+child['id'])['page']['parent_id']==host
browser('reload');browser('wait','.sidebar');navigate('page='+host);browser('wait','--text','Synthetic inline persistence')
cases.append('moving the parent preserves inline rendering and source ancestry')
space_name='[QA] Inline lifecycle '+host[:8]
boot=api('/api/bootstrap');other=next((s for s in boot['spaces'] if s['name']==space_name),None)
if other is None:other=api('/api/command',{'action':'space.create','workspaceId':selection['workspaceId'],'name':space_name,'private':True})
api('/api/command',{'action':'page.move','pageId':host,'spaceId':other['id']})
assert api('/api/pages/'+child['id'])['page']['space_id']==other['id']
browser('reload');browser('wait','.sidebar');navigate('page='+host);browser('wait','--text','Synthetic inline persistence')
cases.append('cross-space parent move cascades space ID and keeps inline rendering')
api('/api/command',{'action':'page.delete','pageId':host})
trash=api('/api/bootstrap')
assert any(p['id']==child['id'] and p.get('deleted_at') for p in trash['pages'])
api('/api/command',{'action':'page.restore','pageId':host})
assert api('/api/pages/'+child['id'])['rows'][0]['id']==row['id']
browser('reload');browser('wait','.sidebar');navigate('page='+host);browser('wait','--text','Synthetic inline persistence')
cases.append('parent trash/restore preserves the source and its row')
# Each supplied group is read through its actual native database endpoint.
for name,key,count in [('Tasks Projects','taskDatabase',249),('EASYRENT','easyDatabase',282)]:
 d=api('/api/pages/'+selection[key]);assert len(d['rows'])==count,(name,len(d['rows']))
 navigate('page='+selection[key]);browser('wait','[role=grid], table')
 wait('document.querySelector("[role=gridcell]") !== null')
 if key=='easyDatabase':
  assert d['page']['cover'].startswith('/api/files/')
  wait('Array.from(document.images).some(i=>i.src.includes('+json.dumps(d['page']['cover'])+')&&i.complete&&i.naturalWidth>0)')
  cases.append('source stock cover is local and decodes')
 cases.append(name+' native records and property controls render')
support=selection['support'];navigate('page='+support['pageId']+'&row='+support['rowId'])
browser('wait','.linked-database');wait('document.querySelectorAll(".linked-database-error").length===0 && document.querySelectorAll(".linked-database [role=gridcell]").length>0')
cases.append('SUPPORT row body renders its native linked database')
# Screenshot only synthetic content, no private source titles or records.
navigate('page='+host);browser('wait','--text','Synthetic inline persistence')
shot=os.environ.get('FLOWPLAN_SCREENSHOT')
if shot:browser('screenshot',shot)
api('/api/command',{'action':'page.delete','pageId':host})
fresh_space=next(x for x in api('/api/bootstrap')['spaces']if x['id']==other['id'])
api('/api/command',{'action':'space.delete','spaceId':other['id'],'version':fresh_space['version'],'confirmName':space_name})
fixture['complete']=True;fixture_file.write_text(json.dumps(fixture,indent=2)+'\n')
result={'passed':True,'synthetic':True,'baseURL':base,'cases':cases,'host':host,'database':child['id'],'fixtureCleanup':'synthetic tree soft-trashed; database/row retained','screenshot':shot}
output=Path(os.environ.get('FLOWPLAN_REPORT','/tmp/opencode/flowplan/hosted.json'));output.write_text(json.dumps(result,indent=2)+'\n')
print(json.dumps(result))
