"""Native OIDC role and private-space boundaries using synthetic identities."""
import argparse,json,sys,uuid,os
from pathlib import Path
sys.path.insert(0,os.environ['FLOWPLAN_EXISTING_OPERATIONS'])
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from ops import STATE,private_json
from login import evaluate

def main():
 parser=argparse.ArgumentParser(description=__doc__);parser.add_argument('--member-session',required=True);parser.add_argument('--admin-session',required=True);args=parser.parse_args()
 def api(session,path,body=None):
  init="{method:'POST',headers:{'Content-Type':'application/json','Idempotency-Key':"+json.dumps(str(uuid.uuid4()))+"},body:JSON.stringify("+json.dumps(body)+")}"if body else"{cache:'no-store'}"
  return evaluate(session,'(async()=>{const r=await fetch('+json.dumps(path)+','+init+');return{status:r.status,data:await r.json()}})()')
 admin=args.admin_session;member=args.member_session;m=api(member,'/api/bootstrap');a=api(admin,'/api/bootstrap')
 assert m['status']==a['status']==200;assert m['data']['user']['isAdmin']is False and a['data']['user']['isAdmin']is True;assert m['data']['workspaces'][0]['role']=='editor';assert m['data']['localAccount']is False and a['data']['localAccount']is False
 assert api(member,'/api/ai/admin')['status']==403 and api(admin,'/api/ai/admin')['status']==200
 fixture=STATE/os.environ.get('FLOWPLAN_SSO_FIXTURE','cf-sso-restriction-fixture.private.json');f=json.loads(fixture.read_text())if fixture.exists()else{'page':str(uuid.uuid4()),'spaceName':'[QA] SSO private restriction '+uuid.uuid4().hex[:8]};wid=m['data']['workspaces'][0]['id'];private_json(fixture,f)
 if not f.get('space'):
  r=api(admin,'/api/command',{'action':'space.create','workspaceId':wid,'name':f['spaceName'],'private':True});assert r['status']==200;f['space']=r['data']['id'];private_json(fixture,f)
 if not f.get('created'):
  r=api(admin,'/api/command',{'action':'page.create','pageId':f['page'],'workspaceId':wid,'spaceId':f['space'],'kind':'document','title':'[QA] Restricted synthetic page'});assert r['status']==200;f['created']=True;private_json(fixture,f)
 read=api(member,'/api/pages/'+f['page']);assert read['status']in[403,404];assert api(admin,'/api/pages/'+f['page'])['status']==200
 if not f.get('privateUpload'):
  if f.get('privateUploadSent'):raise RuntimeError('Reconcile the exact private-file upload before another admission')
  f['privateUploadSent']=True;private_json(fixture,f)
  r=evaluate(admin,"""(async()=>{const form=new FormData();form.set('pageId',PAGE);form.set('file',new File(['Synthetic private attachment'],'private-fixture.txt',{type:'text/plain'}));const r=await fetch('/api/upload',{method:'POST',body:form});return{status:r.status,data:await r.json()}})()""".replace('PAGE',json.dumps(f['page'])))
  f['privateUpload']=r;private_json(fixture,f);assert r['status']==200,r
 file_status=evaluate(member,"(async()=>{const r=await fetch("+json.dumps(f['privateUpload']['data']['url'])+");return r.status})()")
 assert file_status in [403,404],file_status
 assert api(admin,'/api/command',{'action':'page.delete','pageId':f['page']})['status']==200
 space=next(s for s in api(admin,'/api/bootstrap')['data']['spaces']if s['id']==f['space']);assert api(admin,'/api/command',{'action':'space.delete','spaceId':f['space'],'version':space['version'],'confirmName':f['spaceName']})['status']==200
 f['complete']=True;private_json(fixture,f);result={'passed':True,'memberRole':'editor','memberAdmin':False,'adminRole':'editor','instanceAdmin':True,'memberAdminEndpoint':403,'restrictedPageDenied':read['status'],'restrictedFileDenied':file_status,'syntheticCleanup':'page and private space soft-trashed','nativeOIDC':True};private_json(STATE/'cf-sso-native-boundaries.json',result);print(json.dumps(result))

if __name__=='__main__':main()
