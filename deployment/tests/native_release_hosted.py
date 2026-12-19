"""Qualify a fresh deployed source using core persistence, AI and anonymous denial.

The AI operation must be explicitly admitted in the retained private fixture;
never reset an uncertain inference or upload automatically.
"""
from pathlib import Path
import argparse,json,os,subprocess,sys
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from login import login,evaluate,browser
from ops import STATE,private_json
sys.path.insert(0,str(Path(os.environ['FLOWPLAN_EXISTING_OPERATIONS']).parent/'accounting-trial/tests'))
from owned_browser_cleanup import close_owned
p=argparse.ArgumentParser(description=__doc__);p.add_argument('--source',required=True);p.add_argument('--session',required=True);a=p.parse_args();os.environ['FLOWPLAN_BASE_URL']='https://plan-cf.intra.easyrentbali.com'
try:
    login(a.session)
    for phase in ['inspect','read','ai']:
        subprocess.run([sys.executable,str(Path(__file__).with_name('native_application_hosted.py')),phase,'--source',a.source,'--session',a.session],check=True)
    admin=evaluate(a.session,"fetch('/api/ai/admin').then(r=>r.json()).then(d=>({model:d.settings.provider.model,apiMode:d.settings.provider.apiMode,semanticSearch:d.settings.semanticSearch}))")
    assert admin['model']=='gpt-6-luna' and admin['apiMode']=='responses' and admin['semanticSearch']is False,admin
    fixture=json.loads((STATE/'cf-native-application-fixture.private.json').read_text())
    anon=a.session+'-anonymous';browser(anon,'open','https://plan-cf.intra.easyrentbali.com/__native/status');browser(anon,'snapshot','-i','-c')
    try:
        result=evaluate(anon,"(async()=>{const paths=['/api/bootstrap',"+json.dumps(fixture['upload']['url'])+",'/__native/diagnostics','/__native/flush','/__native/restart'];const statuses=[];for(const path of paths){const r=await fetch(path);await r.body?.cancel();statuses.push(r.status)}return statuses})()")
        assert result==[401,401,401,401,401],result
    finally:private_json(STATE/'cf-native-anonymous-browser-cleanup.json',close_owned(anon))
    summary={'passed':True,'source':a.source,'url':'https://plan-cf.intra.easyrentbali.com','recoveryLogin':True,'pageAndFilePersisted':True,'englishLunaResponse':True,'ai':admin,'anonymousWorkspace':401,'anonymousAttachment':401,'anonymousDiagnostics':401,'trialExpiry':None}
    private_json(STATE/'cf-native-release-core-acceptance.json',summary);print(json.dumps(summary))
finally:private_json(STATE/'cf-native-core-browser-cleanup.json',close_owned(a.session))
