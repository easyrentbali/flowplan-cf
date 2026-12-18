"""Owned-browser native import/readback with async polling and retained identity.

Only the explicitly prepared private manifest can be admitted. A prior pending
import requires serialized protected readback proving no tables/marker remain.
"""
from pathlib import Path
import argparse, json, os, sys
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from login import browser,evaluate
from ops import STATE,private_json
sys.path.insert(0,str(Path(os.environ['FLOWPLAN_EXISTING_OPERATIONS']).parent/'accounting-trial/tests'))
from owned_browser_cleanup import close_owned

def main():
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('phase',choices=['start-import','poll-import','start-verify','poll-verify','cleanup']);p.add_argument('--session',required=True);p.add_argument('--source',required=True);a=p.parse_args()
    token=json.loads((STATE/'cf-native-app-secrets.private.json').read_text())['CONTROL_TOKEN'];receipt=STATE/'cf-native-app-do-import.private.json';session=a.session
    if a.phase=='cleanup':print(json.dumps(close_owned(session)));return
    auth="{Authorization:'Bearer '+"+json.dumps(token)+"}"
    if a.phase=='start-import':
        browser(session,'open','https://flowplan-cf-native-app.vonzbern.workers.dev/__native/status');browser(session,'snapshot','-i','-c')
        diag=evaluate(session,"(async()=>{const r=await fetch('/__native/diagnostics',{headers:"+auth+"});return{status:r.status,data:await r.json()}})()")
        assert diag['status']==200 and diag['data']['source']==a.source
        saved=json.loads(receipt.read_text())
        if diag['data']['imported']:
            private_json(receipt,{**saved,'stage':'imported','workerSource':a.source});print(json.dumps({'alreadyImported':True,'source':a.source}));return
        if [name for name in diag['data']['tables']if not name.lower().startswith('_cf_') and name!='__cf_kv']:raise RuntimeError('Partial SQL state exists; no import replay admitted')
        saved={**saved,'stage':'request_sent_async','workerSource':a.source,'rollbackReadback':'protected serialized diagnostics: no tables or manifest'};private_json(receipt,saved)
        code="window.__nativeImport={state:'running'};fetch('/__native/import',{method:'POST',headers:{..."+auth+",'Content-Type':'application/json'},body:JSON.stringify({manifestKey:"+json.dumps(saved['manifestKey'])+"})}).then(async r=>{window.__nativeImport={state:'complete',status:r.status,body:await r.text()}}).catch(()=>{window.__nativeImport={state:'network_error'}});({started:true})"
        print(json.dumps(evaluate(session,code)));return
    if a.phase=='start-verify':
        print(json.dumps(evaluate(session,"window.__nativeVerify={state:'running'};fetch('/__native/verify',{headers:"+auth+"}).then(async r=>{window.__nativeVerify={state:'complete',status:r.status,body:await r.text()}}).catch(()=>{window.__nativeVerify={state:'network_error'}});({started:true})")));return
    name='window.__nativeImport'if a.phase=='poll-import'else'window.__nativeVerify'
    result=evaluate(session,name)
    if not result or result.get('state')!='complete':print(json.dumps(result or {'state':'absent'}));return
    private_json(STATE/('cf-native-'+a.phase+'-result.private.json'),result)
    if result['status']!=200:
        diag=evaluate(session,"(async()=>{const r=await fetch('/__native/diagnostics',{headers:"+auth+"});return{status:r.status,body:await r.text()}})()")
        private_json(STATE/'cf-native-app-last-diagnostics.private.json',diag)
        print(json.dumps({'failed':True,'httpStatus':result['status'],'body':result['body']}));raise SystemExit(1)
    data=json.loads(result['body']);assert data['source']==a.source
    if a.phase=='poll-import':
        saved=json.loads(receipt.read_text());private_json(receipt,{**saved,'stage':'imported','result':data});print(json.dumps({'imported':True,'source':a.source}));return
    expected=json.loads((STATE/'cf-native-expected-checksums.private.json').read_text());actual={r['table']:r for r in data['tables']};wanted={r['table']:r for r in expected['tables']}
    mismatches=[k for k in wanted if actual.get(k)!=wanted[k]]
    assert not mismatches,'Canonical checksum mismatches: '+repr(mismatches)
    assert data['sourceSnapshotSHA256']==expected['sourceSnapshotSHA256']
    summary={'passed':True,'source':a.source,'tables':len(actual),'rows':sum(r['rows']for r in actual.values()),'allCanonicalContentHashesMatch':True,'url':'https://flowplan-cf-native-app.vonzbern.workers.dev'}
    private_json(STATE/'cf-native-app-data-verification.json',summary);print(json.dumps(summary))

if __name__=='__main__':main()
