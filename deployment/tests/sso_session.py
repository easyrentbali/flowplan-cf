"""Native Authentik password/OIDC acceptance for owned synthetic identities.

The existing login offers native Authentik credentials and the ERP staff
alternative. No staff identities or shared authentication flows are changed.
"""
import argparse,json,re,sys,time,os
from pathlib import Path
sys.path.insert(0,os.environ['FLOWPLAN_EXISTING_OPERATIONS'])
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from ops import Kube,STATE,GuardError,private_json
from identity import Authentik,ORIGIN
from login import browser,evaluate

def ref(session,role,name):
 end=time.monotonic()+40
 while time.monotonic()<end:
  snapshot=browser(session,'snapshot','-i','-c')
  match=re.search(re.escape(role+' "'+name+'"')+r'[^\n]*?ref=(e\d+)',snapshot)
  if match:return '@'+match[1]
  time.sleep(0.4)
 raise GuardError('Native identity control did not appear: '+role+' '+name)

def start(session,role):
 if role not in ['member','admin','external','service']:raise GuardError('Only active owned synthetic roles permitted')
 k=Kube()
 try:
  a=Authentik(k);u=json.loads((STATE/'cf-sso-fixtures.private.json').read_text())['users'][role];current=a.request('/core/users/'+str(u['pk'])+'/')
  if current['path']!='users/flowplan-cf-acceptance' or current['username']!=u['username']:raise GuardError('Synthetic identity ownership changed')
 finally:k.close()
 browser(session,'open','https://plan-cf.intra.easyrentbali.com/api/auth/login')
 browser(session,'fill',ref(session,'textbox','Email or Username'),u['username']);browser(session,'click',ref(session,'button','Log in'))
 browser(session,'fill',ref(session,'textbox','Password'),u['password']);browser(session,'click',ref(session,'button','Continue'))
 if role in ['member','admin']:browser(session,'wait','.sidebar')
 else:browser(session,'wait','--text','Permission denied')
 private_json(STATE/('cf-sso-'+role+'-acceptance-session.json'),{'session':session,'role':role,'userId':u['pk'],'method':'native synthetic password sign-in;OIDC authorization code PKCE','staffPasswordTested':False})
 return {'started':True,'role':role,'session':session,'syntheticOnly':True}

if __name__=='__main__':
 p=argparse.ArgumentParser(description=__doc__);p.add_argument('--session',required=True);p.add_argument('--role',required=True);a=p.parse_args();print(json.dumps(start(a.session,a.role)))
