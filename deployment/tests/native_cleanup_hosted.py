"""Disable only the explicitly recorded synthetic native users and trash QA page."""
from pathlib import Path
import argparse,json,os,subprocess,sys,uuid
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from login import login,evaluate
from ops import STATE,private_json
sys.path.insert(0,str(Path(os.environ['FLOWPLAN_EXISTING_OPERATIONS']).parent/'accounting-trial/tests'))
from owned_browser_cleanup import close_owned
p=argparse.ArgumentParser(description=__doc__);p.add_argument('--session',required=True);a=p.parse_args();os.environ['FLOWPLAN_BASE_URL']='https://plan-cf.intra.easyrentbali.com'
try:
    login(a.session)
    users=json.loads((STATE/'cf-native-release-sso-users.private.json').read_text());boot=evaluate(a.session,"fetch('/api/bootstrap').then(r=>r.json())");assert boot['user']['isAdmin']
    fixtures=json.loads((STATE/'cf-sso-fixtures.private.json').read_text())
    # Require recorded owned fixture IDs and explicit synthetic account names.
    def command(body):
        code="(async()=>{const r=await fetch('/api/command',{method:'POST',headers:{'Content-Type':'application/json','Idempotency-Key':"+json.dumps(str(uuid.uuid4()))+"},body:JSON.stringify("+json.dumps(body)+")});return{status:r.status,text:await r.text()}})()"
        result=evaluate(a.session,code);assert result['status']==200,result
    for role,uid in users.items():
        assert role in ['member','admin'] and uid!=boot['user']['id']
        assert fixtures['users'][role]['username'].startswith('flowplan-cf-qa-')
        command({'action':'admin.user','userId':uid,'disabled':True})
    fixture=json.loads((STATE/'cf-native-application-fixture.private.json').read_text())
    item=next((x for x in boot['pages']if x['id']==fixture['page']),None)
    assert item and item['title']=='[QA] Native Workers durable storage'
    command({'action':'page.delete','pageId':fixture['page']})
    result={'syntheticUsersDisabled':len(users),'sessionsRevoked':True,'syntheticCorePageSoftTrashed':True,'passed':True}
    private_json(STATE/'cf-native-final-fixture-cleanup.json',result);print(json.dumps(result))
finally:private_json(STATE/'cf-native-cleanup-browser-cleanup.json',close_owned(a.session))
