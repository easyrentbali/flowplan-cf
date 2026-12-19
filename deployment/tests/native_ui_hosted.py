"""Run existing document/record/inline UI cases on an exact native app source."""
from pathlib import Path
import argparse,json,os,subprocess,sys
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from login import login,evaluate
from ops import STATE,private_json
sys.path.insert(0,str(Path(os.environ['FLOWPLAN_EXISTING_OPERATIONS']).parent/'accounting-trial/tests'))
from owned_browser_cleanup import close_owned
p=argparse.ArgumentParser(description=__doc__);p.add_argument('--source',required=True);p.add_argument('--session',required=True);p.add_argument('--base',default='https://plan-cf.intra.easyrentbali.com');a=p.parse_args()
state=STATE/'cf-native-ui';state.mkdir(mode=0o700,exist_ok=True)
selection=json.loads((STATE/'qa-selections.private.json').read_text());selection['baseURL']=a.base;private_json(state/'qa-selections.private.json',selection)
env={**os.environ,'FLOWPLAN_BASE_URL':a.base,'FLOWPLAN_QA_STATE':str(state),'FLOWPLAN_BROWSER_SESSION':a.session,'FLOWPLAN_REPORT':str(state/'inline.json'),'FLOWPLAN_PEEK_REPORT':str(state/'peek.json'),'FLOWPLAN_SETUP_REPORT':str(state/'setup.json')};os.environ['FLOWPLAN_BASE_URL']=a.base
try:
    login(a.session)
    actual=evaluate(a.session,"fetch('/__native/status').then(r=>r.json())")
    assert actual['source']==a.source and actual['trialExpiry']is None
    for script in ['native_inline_ui.py','native_peek_ui.py','native_setup_ui.py']:
        result=subprocess.run([sys.executable,str(Path(__file__).with_name(script))],env=env,capture_output=True,text=True)
        if result.returncode:
            private_json(state/(script+'.failure.private.json'),{'stdout':result.stdout,'stderr':result.stderr})
            raise RuntimeError('Hosted UI regression failed: '+script+'; inspect private failure receipt')
    reports=[json.loads((state/name).read_text())for name in ['inline.json','peek.json','setup.json']]
    result={'passed':True,'source':a.source,'url':a.base,'cases':[case for report in reports for case in report['cases']],'syntheticOnly':True}
    private_json(STATE/'cf-native-ui-acceptance.json',result);print(json.dumps(result))
finally:private_json(STATE/'cf-native-ui-browser-cleanup.json',close_owned(a.session))
