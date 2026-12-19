"""Serial exact-source native OIDC qualification with owned synthetic users."""
from pathlib import Path
import argparse,json,os,subprocess,sys
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from login import browser,evaluate
from sso_session import start
from ops import STATE,private_json
sys.path.insert(0,str(Path(os.environ['FLOWPLAN_EXISTING_OPERATIONS']).parent/'accounting-trial/tests'))
from owned_browser_cleanup import close_owned
p=argparse.ArgumentParser(description=__doc__);p.add_argument('--source',required=True);p.add_argument('--run',required=True);a=p.parse_args();owned=[];users={};cleanups=[]
try:
    for role in ['member','admin']:
        session=a.run+'-'+role;owned.append(session);start(session,role)
        status=evaluate(session,"fetch('/__native/status').then(r=>r.json())");assert status['source']==a.source,status
        boot=evaluate(session,"fetch('/api/bootstrap').then(r=>r.json())");assert boot['localAccount']is False
        assert boot['user']['name'].startswith('Flowplan QA ')
        users[role]=boot['user']['id']
    env={**os.environ,'FLOWPLAN_SSO_FIXTURE':a.run+'-restriction.private.json'}
    subprocess.run([sys.executable,str(Path(__file__).with_name('sso_boundaries.py')),'--member-session',a.run+'-member','--admin-session',a.run+'-admin'],env=env,check=True)
    for session in owned:cleanups.append(close_owned(session))
    owned=[]
    session=a.run+'-external';owned.append(session);start(session,'external')
    result={'passed':True,'source':a.source,'url':'https://plan-cf.intra.easyrentbali.com','nativeOIDC':True,'memberEditor':True,'instanceAdminSeparated':True,'privatePageAndFileDenied':403,'externalDenied':True,'syntheticOnly':True,'staffPasswordTested':False}
    private_json(STATE/'cf-native-release-sso-acceptance.json',result);private_json(STATE/'cf-native-release-sso-users.private.json',users);print(json.dumps(result))
finally:private_json(STATE/'cf-native-release-sso-browser-cleanup.json',cleanups+[close_owned(s)for s in owned])
