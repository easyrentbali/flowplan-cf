"""Checkpointed import into the explicitly owned, isolated native D1 mirror.

Physical account/database IDs are pinned. Read exact part receipts before
admission; an uncertain request stops without retry. Source is never written.
"""
from pathlib import Path
import argparse, base64, hashlib, json, os, sys, urllib.request

ACCOUNT='0369cdefda56cab0966bfe7cccb10bdd'
DATABASE='8c752094-9ce9-49ba-a10b-5b0ebb515115'
def quote(name): return '"'+name.replace('"','""')+'"'
def hash_bytes(data): return hashlib.sha256(data).hexdigest()

def main():
    p=argparse.ArgumentParser();p.add_argument('--directory',type=Path,required=True);p.add_argument('--journal',type=Path,required=True);p.add_argument('--apply',action='store_true');a=p.parse_args()
    sys.path.insert(0,os.environ['FLOWPLAN_EXISTING_OPERATIONS']);from ops import read_env,private_json
    env=read_env(Path.home()/'.env');assert env['CLOUDFLARE_ACCOUNT_ID']==ACCOUNT
    manifest=json.loads((a.directory/'manifest.json').read_text());source=manifest['sourceSHA256']
    root=Path(__file__).resolve().parents[1]
    if a.journal.resolve().is_relative_to(root):raise RuntimeError('Private journal must be outside source')
    api='https://api.cloudflare.com/client/v4/accounts/'+ACCOUNT+'/d1/database/'+DATABASE
    def request(path,body=None):
        data=None if body is None else json.dumps(body,separators=(',',':')).encode()
        req=urllib.request.Request(api+path,data=data,headers={'Authorization':'Bearer '+env['CLOUDFLARE_API_TOKEN'],'Content-Type':'application/json'})
        with urllib.request.urlopen(req,timeout=30)as r:d=json.load(r)
        if not d.get('success'):raise RuntimeError('D1 request failed; do not replay without exact-operation readback')
        return d['result']
    def query(sql,params=[]):return request('/query',{'sql':sql,'params':params})[0]['results']
    target=request('');assert target['uuid']==DATABASE and target['name']=='flowplan-cf-native'
    if a.journal.exists():
        journal=json.loads(a.journal.read_text());assert journal['sourceSHA256']==source and journal['database']==DATABASE
    else:
        if query("SELECT name FROM sqlite_master WHERE name='users'"):raise RuntimeError('Application target already populated without this import journal')
        journal={'database':DATABASE,'sourceSHA256':source,'completed':[],'pending':None,'created':False}
    if not a.apply:
        print(json.dumps({'planned':True,'database':DATABASE,'mirrorTables':len(manifest['tables']),'parts':len(manifest['parts']),'sourceSHA256':source}));return
    # A fresh bookmark is retained immediately before any admitted DDL/data.
    journal['bookmark']=request('/time_travel/bookmark')['bookmark'];private_json(a.journal,journal)
    schema=["CREATE TABLE IF NOT EXISTS _flowplan_cf_native_import(part TEXT PRIMARY KEY,sha256 TEXT NOT NULL)",
      'CREATE TABLE IF NOT EXISTS _flowplan_cf_app_head(id INTEGER PRIMARY KEY CHECK(id=1),epoch INTEGER NOT NULL,journal_key TEXT,journal_sha256 TEXT)',
      'CREATE TABLE IF NOT EXISTS _flowplan_cf_app_journals(epoch INTEGER PRIMARY KEY,object_key TEXT NOT NULL,sha256 TEXT NOT NULL)',*manifest['d1Schema']]
    parts=[('schema:'+str(i),[{'sql':sql}for sql in schema[i:i+40]])for i in range(0,len(schema),40)]
    for part in manifest['parts']:
        data=(a.directory/Path(part['key']).name).read_bytes()
        if hash_bytes(data)!=part['sha256']:raise RuntimeError('Private prepared bytes changed')
        statements=[]
        for row in json.loads(data):
            if row['virtual']:continue
            params=[row['rowid'],*[list(base64.b64decode(v['blob']))if isinstance(v,dict)else v for v in row['values']]]
            statements.append({'sql':'INSERT INTO '+quote(row['table'])+'(rowid,'+','.join(map(quote,row['columns']))+') VALUES('+','.join('?'for _ in params)+')','params':params})
        parts.append((Path(part['key']).name,statements))
    parts.append(('complete',[{'sql':'INSERT INTO _flowplan_cf_app_head(id,epoch) VALUES(1,0)'}]))
    for name,statements in parts:
        digest=hash_bytes(json.dumps(statements,sort_keys=True,separators=(',',':')).encode())
        # The receipt table may not exist before the first schema batch.
        receipt_table=query("SELECT name FROM sqlite_master WHERE name='_flowplan_cf_native_import'")
        receipt=query('SELECT sha256 FROM _flowplan_cf_native_import WHERE part=?',[source+':'+name])if receipt_table else []
        if receipt:
            if receipt[0]['sha256']!=digest:raise RuntimeError('Import receipt payload identity changed')
            if name not in journal['completed']:journal['completed'].append(name)
            continue
        if journal['pending']==name:raise RuntimeError('Previous exact part is uncertain and has no receipt; manual reconciliation required')
        journal['pending']=name;private_json(a.journal,journal)
        batch=[*statements,{'sql':'INSERT INTO _flowplan_cf_native_import(part,sha256) VALUES(?,?)','params':[source+':'+name,digest]}]
        # The whole part and completion receipt commit in one provider batch.
        result=request('/query',{'batch':batch})
        if any(not item.get('success')for item in result):raise RuntimeError('Import outcome uncertain; receipt readback required')
        saved=query('SELECT sha256 FROM _flowplan_cf_native_import WHERE part=?',[source+':'+name])
        if not saved or saved[0]['sha256']!=digest:raise RuntimeError('Committed part receipt missing')
        journal['completed'].append(name);journal['pending']=None;private_json(a.journal,journal)
        if len(journal['completed'])%20==0:print(json.dumps({'completed':len(journal['completed']),'total':len(parts)}),flush=True)
    counts=[]
    for shape in manifest['tables']:
        actual=query('SELECT count(*) AS n FROM '+quote(shape['name']))[0]['n'];expected=manifest['tableCounts'][shape['name']]
        if actual!=expected:raise RuntimeError('Mirror row count mismatch')
        counts.append({'table':shape['name'],'rows':actual})
    journal['verifiedCounts']=counts;journal['stage']='verified';private_json(a.journal,journal)
    print(json.dumps({'passed':True,'tables':len(counts),'rows':sum(row['rows']for row in counts),'database':DATABASE,'sourceSHA256':source,'fullApplicationReady':False}))

if __name__=='__main__':main()
