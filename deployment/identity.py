"""Configure the separate Cloudflare OIDC application; preserve the existing app."""
from pathlib import Path
import os,sys
sys.path.insert(0,os.environ["FLOWPLAN_EXISTING_OPERATIONS"])
import argparse,base64,json,secrets,urllib.request,urllib.error
from ops import Kube,STATE,HOST,GuardError,NoRedirect,private_json
ORIGIN='https://authentik-preview.k3s.svc.easyrentbali.com'
GROUP='flowplan-internal-users'
GROUP_EXPRESSION='''groups = [group.name for group in request.user.ak_groups.all()]
if request.user.is_active and request.user.type == "internal":
    groups.append("flowplan-internal-users")
return {"flowplan_groups": list(dict.fromkeys(groups))}'''
POLICY_EXPRESSION='return bool(request.user.is_authenticated and request.user.is_active and request.user.type == "internal")'
class Authentik:
 def __init__(self,kube):
  secret=kube.request('/api/v1/namespaces/staff-identity-preview/secrets/authentik-bootstrap')
  self.token=base64.b64decode(secret['data']['AUTHENTIK_BOOTSTRAP_TOKEN']).decode();self.opener=urllib.request.build_opener(NoRedirect())
 def request(self,path,method='GET',body=None):
  req=urllib.request.Request(ORIGIN+'/api/v3'+path,data=json.dumps(body).encode()if body is not None else None,method=method,headers={'Authorization':'Bearer '+self.token,'Content-Type':'application/json','Accept':'application/json','User-Agent':'Flowplan-ops/1.0'})
  try:
   with self.opener.open(req,timeout=20)as r:
    data=r.read(4*1024*1024+1)
    if len(data)>4*1024*1024:raise GuardError('Identity response exceeded bound')
    return json.loads(data)if data else{}
  except urllib.error.HTTPError as e:raise GuardError(f'Authentik {method} HTTP{e.code} at {path.split("?")[0]}; reconcile before retry')from None
 def items(self,path):
  result=[];next_path=path
  for page in range(10):
   data=self.request(next_path);result.extend(data['results']);n=data.get('pagination',{}).get('next')
   if not n:return result
   if isinstance(n,int):
    sep='&'if'?'in path else'?';next_path=path+sep+'page='+str(n)
   else:
    from urllib.parse import urlsplit
    u=urlsplit(n)
    if u.hostname and u.hostname!='authentik-preview.k3s.svc.easyrentbali.com':raise GuardError('Identity pagination changed origin')
    next_path=u.path.removeprefix('/api/v3')+('?' + u.query if u.query else'')
  raise GuardError('Identity pagination exceeded bound')

def configure(a,apply=False):
 flows=a.items('/flows/instances/?page_size=100');flow=lambda slug:next(x['pk']for x in flows if x['slug']==slug)
 existing=a.items('/providers/oauth2/?client_id=flowplan-cf');providers=[x for x in existing if x['client_id']=='flowplan-cf']
 apps=[x for x in a.items('/core/applications/?slug=flowplan-cf')if x['slug']=='flowplan-cf']
 receipt=STATE/'cf-oidc.private.json'
 if providers or apps:
  if receipt.exists():
   saved=json.loads(receipt.read_text());assert providers[0]['pk']==saved['providerId']and apps[0]['pk']==saved['applicationId']
   journal=json.loads((STATE/'cf-identity-operation.private.json').read_text());scope=a.request('/propertymappings/provider/scope/'+journal['groupMapping']['pk']+'/')
   if apply and scope['expression']!=GROUP_EXPRESSION:a.request('/propertymappings/provider/scope/'+scope['pk']+'/','PATCH',{'expression':GROUP_EXPRESSION})
   login_flow=flow('default-authentication-flow')
   if apply and providers[0]['authentication_flow']!=login_flow:a.request('/providers/oauth2/'+str(saved['providerId'])+'/','PATCH',{'authentication_flow':login_flow})
   return{'configured':True,'issuer':saved['issuer'],'providerId':saved['providerId'],'applicationId':saved['applicationId'],'replayed':True,'groupClaim':'flowplan_groups'}
  journal=STATE/'cf-identity-operation.private.json'
  if not journal.exists():raise GuardError('Existing Flowplan identity resources require ownership receipt reconciliation')
  partial=json.loads(journal.read_text())
  if providers and providers[0]['pk']!=partial.get('provider',{}).get('pk'):raise GuardError('Unowned identity provider')
  if apps and apps[0]['pk']!=partial.get('application',{}).get('pk'):raise GuardError('Unowned identity application')
 templates=a.items('/providers/oauth2/?client_id=attendance-staff-preview');template=next(x for x in templates if x['client_id']=='attendance-staff-preview')
 mapping=a.items('/propertymappings/provider/scope/?page_size=100');scopes=[x['pk']for x in mapping if x['scope_name']in['openid','profile','email']]
 description={'application':'Flowplan Cloudflare','slug':'flowplan-cf','callback':'https://plan-cf.intra.easyrentbali.com/api/auth/callback','authenticationFlow':'default-authentication-flow (native credentials or ERP staff alternative)','allowed':'active internal users','groupClaim':'flowplan_groups','allowedGroup':GROUP,'adminGroup':'authentik Admins','existingResources':False}
 if not apply:return description
 # Every response is saved privately immediately; a partial operation is
 # reconciled by identifiers rather than replayed as another creation.
 journal=STATE/'cf-identity-operation.private.json';state=json.loads(journal.read_text())if journal.exists()else{}
 def create(key,path,body):
  if key not in state:
   state[key]=a.request(path,'POST',body);private_json(journal,state)
  return state[key]
 group=create('groupMapping','/propertymappings/provider/scope/',{'name':'Flowplan Cloudflare internal user groups','scope_name':'flowplan','description':'Flowplan only: active internal users and original groups','expression':GROUP_EXPRESSION})
 provider=create('provider','/providers/oauth2/',{'name':'Flowplan Cloudflare','client_type':'confidential','client_id':'flowplan-cf','client_secret':secrets.token_urlsafe(48),'authentication_flow':flow('default-authentication-flow'),'authorization_flow':flow('default-provider-authorization-implicit-consent'),'invalidation_flow':flow('default-provider-invalidation-flow'),'redirect_uris':[{'matching_mode':'strict','url':description['callback']}],'property_mappings':[*scopes,group['pk']],'sub_mode':'user_uuid','issuer_mode':'per_provider','grant_types':['authorization_code'],'signing_key':template.get('signing_key')})
 app=create('application','/core/applications/',{'name':'Flowplan Cloudflare','slug':'flowplan-cf','provider':provider['pk'],'meta_launch_url':'https://plan-cf.intra.easyrentbali.com','meta_description':'EasyRent planning and documents','policy_engine_mode':'all'})
 policy=create('policy','/policies/expression/',{'name':'Flowplan Cloudflare active internal users only','expression':POLICY_EXPRESSION,'execution_logging':False})
 create('binding','/policies/bindings/',{'target':app['pk'],'policy':policy['pk'],'order':0,'enabled':True,'timeout':20,'failure_result':False})
 saved={'issuer':ORIGIN+'/application/o/flowplan-cf/','clientId':'flowplan-cf','clientSecret':provider['client_secret'],'providerId':provider['pk'],'applicationId':app['pk'],'group':GROUP,'adminGroup':'authentik Admins'};private_json(receipt,saved)
 return{**description,'configured':True,'providerId':provider['pk'],'applicationId':app['pk']}
if __name__=='__main__':
 p=argparse.ArgumentParser(description=__doc__);p.add_argument('--apply',action='store_true');a=p.parse_args();k=Kube()
 try:print(json.dumps(configure(Authentik(k),a.apply)))
 finally:k.close()
