"""Build and deploy the isolated trial; reuse its fixed budget deadline on retry."""
from pathlib import Path
import argparse,datetime,json,os,subprocess,sys
sys.path.insert(0,os.environ['FLOWPLAN_EXISTING_OPERATIONS'])
from ops import STATE,read_env,private_json
ACCOUNT='0369cdefda56cab0966bfe7cccb10bdd'
IMAGE='registry.cloudflare.com/'+ACCOUNT+'/flowplan-cf@sha256:12aafd750219850adac6f11095cc50032463251d43b5642f7ccc17a2026ade87'
p=argparse.ArgumentParser();p.add_argument('--apply',action='store_true');a=p.parse_args()
if os.environ.get('FLOWPLAN_CF_CONTAINERS_DISABLED')!='true':
 raise RuntimeError('Container hosting is retired. This legacy helper permits retirement deployments only; use the native Workers workflow.')
root=Path(__file__).resolve().parent.parent
source=subprocess.check_output(['git','rev-parse','HEAD'],cwd=root,text=True).strip()
receipt=STATE/'cf-trial-budget.private.json'
if receipt.exists():budget=json.loads(receipt.read_text())
else:
 now=datetime.datetime.now(datetime.timezone.utc)
 budget={'createdAt':now.isoformat(),'deadline':int(now.timestamp()*1000)+7200000,'estimatedIncrementalUSD':1.5,'hardAdmissionHours':2,'containerImage':IMAGE,'account':ACCOUNT}
 if a.apply:private_json(receipt,budget)
if budget['account']!=ACCOUNT or budget['containerImage']!=IMAGE:raise RuntimeError('Budget receipt identity changed')
if budget['deadline']<=int(datetime.datetime.now(datetime.timezone.utc).timestamp()*1000) and os.environ.get('FLOWPLAN_CF_CONTAINERS_DISABLED')!='true':raise RuntimeError('Trial expired; do not silently renew its budget')
v=read_env(Path.home()/'.env')
assert v['CLOUDFLARE_ACCOUNT_ID']==ACCOUNT
secrets=STATE/'cf-worker-secrets.private.json'
env={**os.environ,'CLOUDFLARE_ACCOUNT_ID':ACCOUNT,'CLOUDFLARE_API_TOKEN':v['CLOUDFLARE_API_TOKEN'],'FLOWPLAN_CF_IMAGE':IMAGE,'FLOWPLAN_CF_SOURCE':source,'FLOWPLAN_CF_DEADLINE':str(budget['deadline']),'FLOWPLAN_CF_CONTAINERS_DISABLED':os.environ.get('FLOWPLAN_CF_CONTAINERS_DISABLED','false')}
worker=root/'deployment/worker'
for command in [['node_modules/.bin/cf','build'],['node_modules/.bin/cf','deploy','--prebuilt','--secrets-file',str(secrets)]+([] if a.apply else ['--dry-run'])]:
 result=subprocess.run(command,cwd=worker,env=env)
 if result.returncode:raise SystemExit(result.returncode)
print(json.dumps({'source':source,'image':IMAGE,'expiresAt':datetime.datetime.fromtimestamp(budget['deadline']/1000,datetime.timezone.utc).isoformat(),'applied':a.apply}))
