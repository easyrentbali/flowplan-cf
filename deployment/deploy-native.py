"""Build/deploy the pinned native Workers application, using existing resources.

No subscription, Container, PostgreSQL project, DNS record or migration is
created. Private environment data stays outside Git; manual invocation only.
"""
from pathlib import Path
import argparse,json,os,subprocess,sys
sys.path.insert(0,os.environ['FLOWPLAN_EXISTING_OPERATIONS'])
from ops import STATE,GuardError,private_json,read_env
ACCOUNT='0369cdefda56cab0966bfe7cccb10bdd'
HOST='https://plan-cf.intra.easyrentbali.com'
ROOT=Path(__file__).resolve().parents[1]

def main():
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('--apply',action='store_true');args=p.parse_args()
    if subprocess.check_output(['git','remote','get-url','origin'],cwd=ROOT,text=True).strip()!='https://github.com/easyrentbali/flowplan-cf.git':raise GuardError('Native repository identity changed')
    source=subprocess.check_output(['git','rev-parse','HEAD'],cwd=ROOT,text=True).strip()
    if subprocess.check_output(['git','status','--porcelain'],cwd=ROOT,text=True).strip():raise GuardError('Commit the reviewed source before building an exact-source deployment')
    values=read_env(Path.home()/'.env')
    if values['CLOUDFLARE_ACCOUNT_ID']!=ACCOUNT:raise GuardError('Native account identity changed')
    secrets=json.loads((STATE/'cf-native-app-secrets.private.json').read_text());app=json.loads(secrets['APP_ENV_JSON'])
    app['APP_URL']=HOST;app['FLOWPLAN_ROWS_PAGE_THRESHOLD']='100';app['FLOWPLAN_SOURCE_URL']='https://github.com/easyrentbali/flowplan-cf/tree/'+source
    secrets['APP_ENV_JSON']=json.dumps(app);private=STATE/('cf-native-deploy-'+source+'.private.json');private_json(private,secrets)
    env={**os.environ,'CLOUDFLARE_ACCOUNT_ID':ACCOUNT,'CLOUDFLARE_API_TOKEN':values['CLOUDFLARE_API_TOKEN'],'FLOWPLAN_NATIVE_SOURCE':source}
    cli=str(ROOT/'deployment/native-worker/node_modules/.bin/cf')
    subprocess.run([cli,'build'],cwd=ROOT,env=env,check=True)
    subprocess.run([cli,'deploy','--prebuilt','--durable-objects-code-update-mode','immediate','--secrets-file',str(private)]+([]if args.apply else['--dry-run']),cwd=ROOT,env=env,check=True)
    print(json.dumps({'source':source,'host':HOST,'applied':args.apply,'containers':False,'postgres':False,'trialExpiry':None,'newSubscription':False}))

if __name__=='__main__':main()
