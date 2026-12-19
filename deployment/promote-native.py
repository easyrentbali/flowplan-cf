"""Move only the owned plan-cf custom domain to the verified native app.

This does not change DNS records, the retained plan-test instance, database
bindings, credentials, subscriptions or unrelated Worker custom domains.
"""
from pathlib import Path
import argparse,json,os,sys
sys.path.insert(0,os.environ['FLOWPLAN_EXISTING_OPERATIONS'])
from ops import STATE,GuardError,private_json,read_env
from domain import request
ACCOUNT='0369cdefda56cab0966bfe7cccb10bdd'
ZONE='34fecda54c7edfb5f99c39386ec6066c'
HOST='plan-cf.intra.easyrentbali.com'
WORKER='flowplan-cf-native-app'
OLD='flowplan-cf-trial'

def main():
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('--source',required=True);p.add_argument('--apply',action='store_true');a=p.parse_args()
    v=read_env(Path.home()/'.env');assert v['CLOUDFLARE_ACCOUNT_ID']==ACCOUNT
    prefix='/accounts/'+ACCOUNT+'/workers/domains'
    domains=request(v,prefix)
    current=[d for d in domains if d['hostname']==HOST]
    if len(current)!=1 or current[0]['zone_id']!=ZONE or current[0]['service']not in [OLD,WORKER]:raise GuardError('Owned custom-domain identity changed')
    before=current[0];receipt=STATE/'cf-native-domain-promotion.private.json'
    summary={'host':HOST,'beforeWorker':before['service'],'targetWorker':WORKER,'source':a.source,'newSubscription':False,'preservePlanTest':True}
    if not a.apply:print(json.dumps(summary));return
    accepted=json.loads((STATE/'cf-native-app-inspect.json').read_text())
    if not accepted.get('passed')or accepted.get('source')!=a.source or not accepted.get('nativeUIRendered'):raise GuardError('Exact-source authenticated preview acceptance missing')
    if before['service']==WORKER:
        print(json.dumps({**summary,'alreadyAssigned':True}));return
    previous=json.loads(receipt.read_text()) if receipt.exists() else None
    if previous and (previous.get('source')!=a.source or previous.get('before',{}).get('id')!=before['id'] or previous.get('state')!='admitted'):
        raise GuardError('Existing promotion identity changed; reconcile before another mutation')
    target='/accounts/'+ACCOUNT+'/workers/scripts/'+WORKER+'/domains/records'
    owned=request(v,target)
    if any(d['hostname']!=HOST for d in owned):raise GuardError('Native Worker has unexpected custom domains')
    private_json(receipt,{'state':'admitted','before':before,'source':a.source,'previousConflictReadback':'old binding unchanged' if previous else None,'targetDomainsBefore':owned})
    # The script-scoped endpoint supports an explicit origin reassignment;
    # the generic account endpoint refuses an already assigned hostname.
    request(v,target,'PUT',{'override_scope':True,'override_existing_origin':True,'override_existing_dns_record':False,'origins':[{'hostname':HOST,'zone_id':ZONE}]})
    after=request(v,prefix);assigned=next(d for d in after if d['hostname']==HOST)
    assert assigned['service']==WORKER and assigned['zone_id']==ZONE
    other=lambda rows:{d['hostname']:d for d in rows if d['hostname']!=HOST}
    assert other(after)==other(domains),'Unrelated custom-domain mapping changed'
    private_json(receipt,{'state':'verified','before':before,'after':assigned,'source':a.source,'otherDomainsUnchanged':True})
    print(json.dumps({**summary,'assigned':True,'otherDomainsUnchanged':True}))

if __name__=='__main__':main()
