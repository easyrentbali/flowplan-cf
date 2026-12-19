"""Checkpointed synthetic Authentik acceptance identities; never sends mail."""
from pathlib import Path
import argparse, json, secrets, sys, uuid, os
sys.path.insert(0,os.environ['FLOWPLAN_EXISTING_OPERATIONS'])
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from ops import Kube, STATE, GuardError, private_json
from identity import Authentik
PATH='users/flowplan-cf-acceptance'

def main():
 p=argparse.ArgumentParser(description=__doc__);p.add_argument('command',choices=['prepare','verify-policy','cleanup']);args=p.parse_args();k=Kube();a=Authentik(k);file=STATE/'cf-sso-fixtures.private.json'
 try:
  saved=json.loads(file.read_text())if file.exists()else{'run':uuid.uuid4().hex[:10],'users':{}}
  if args.command=='prepare':
   admin=next(x['pk']for x in a.items('/core/groups/?name=authentik%20Admins')if x['name']=='authentik Admins')
   for role,kind,active in [('member','internal',True),('admin','internal',True),('external','external',True),('service','service_account',True),('disabled','internal',False)]:
    if role not in saved['users']:
     saved['users'][role]={'username':'flowplan-cf-qa-'+role+'-'+saved['run'],'password':secrets.token_urlsafe(32),'kind':kind,'active':active};private_json(file,saved)
    u=saved['users'][role]
    matches=[x for x in a.items('/core/users/?username='+u['username'])if x['username']==u['username']]
    if matches:
     user=matches[0]
     if user['path']!=PATH or user['type']!=kind:raise GuardError('Synthetic identity collision')
    else:
     u['passwordSet']=False;private_json(file,saved)
     user=a.request('/core/users/','POST',{'username':u['username'],'name':'Flowplan QA '+role,'email':u['username']+'@example.test','type':kind,'is_active':active,'path':PATH,'groups':[admin]if role=='admin'else[]})
    u['pk']=user['pk'];private_json(file,saved)
    if not u.get('passwordSet'):
     a.request('/core/users/'+str(u['pk'])+'/set_password/','POST',{'password':u['password']});u['passwordSet']=True;private_json(file,saved)
   print(json.dumps({'syntheticIdentities':len(saved['users']),'credentialsPrinted':False,'mailSent':False}))
  elif args.command=='verify-policy':
   journal=json.loads((STATE/'cf-identity-operation.private.json').read_text());results=[]
   for role,u in saved['users'].items():
    r=a.request('/policies/all/'+journal['policy']['pk']+'/test/','POST',{'user':u['pk'],'context':{}});results.append({'role':role,'expected':role in ['member','admin'],'passed':r.get('passing'),'result':r})
   private_json(STATE/'cf-sso-policy-verification.json',results);print(json.dumps([{'role':r['role'],'expected':r['expected'],'passing':r['passed']}for r in results]))
   if any(r['passed']!=r['expected']for r in results):raise GuardError('Synthetic policy boundary failed')
  else:
   for u in saved['users'].values():
    matches=[x for x in a.items('/core/users/?username='+u['username'])if x['username']==u['username']]
    if not matches:continue
    user=matches[0]
    if user['path']!=PATH or user['pk']!=u.get('pk'):raise GuardError('Cannot clean changed identity')
    a.request('/core/users/'+str(user['pk'])+'/','DELETE')
   saved['cleaned']=True;private_json(file,saved);print(json.dumps({'syntheticIdentitiesRemoved':True}))
 finally:k.close()

if __name__=='__main__':main()
