"""Owned native login helper. Credentials remain in private catalogs/fixtures."""
from pathlib import Path
import json, os, subprocess, sys
sys.path.insert(0,os.environ['FLOWPLAN_EXISTING_OPERATIONS'])
from ops import STATE, ROOT, read_env, GuardError

def browser(session,*args,input=None):
 env={**os.environ,'AGENT_BROWSER_SOCKET_DIR':os.environ.get('AGENT_BROWSER_SOCKET_DIR',str(Path.home()/'.agent-browser'))}
 r=subprocess.run(['agent-browser','--session',session,*args],input=input,capture_output=True,text=True,timeout=70,env=env)
 if r.returncode:raise GuardError('Owned browser step failed: '+' '.join(args[:2])+': '+r.stderr[:250])
 return r.stdout
def evaluate(session,code):
 d=json.loads(browser(session,'eval','--stdin','--json',input=code))
 if not d.get('success'):raise GuardError('Owned browser evaluation failed')
 return d['data']['result']
def finish_login(session):
 browser(session,'wait','--fn',"!!document.querySelector('.sidebar') || !!document.querySelector('.onboarding')")
 if evaluate(session,"!!document.querySelector('.onboarding')"):
  browser(session,'snapshot','-i','-c','-s','.onboarding')
  browser(session,'find','role','button','click','--name','Skip','--exact')
  browser(session,'wait','--fn',"!document.querySelector('.onboarding')")
 browser(session,'wait','.sidebar')

def login(session,role='recovery'):
 base=os.environ.get('FLOWPLAN_BASE_URL','https://plan.intra.easyrentbali.com');browser(session,'open',base);browser(session,'snapshot','-i','-c')
 if role=='recovery':
  v=read_env(Path.home()/'.env.deployment',deployment=True)
  browser(session,'find','role','button','click','--name','With e-mail and password','--exact');browser(session,'wait','input[type=password]');browser(session,'snapshot','-i','-c')
  browser(session,'fill','input[type=email]',v['FLOWPLAN_ADMIN_EMAIL']);browser(session,'fill','input[type=password]',v['FLOWPLAN_ADMIN_PASSWORD']);browser(session,'find','role','button','click','--name','Sign in','--exact')
 else:
  fixture=json.loads((STATE/'sso-fixtures.private.json').read_text())['users'][role]
  browser(session,'find','role','link','click','--name','Sign in with SSO','--exact')
  browser(session,'wait','input[name=uidField]');browser(session,'snapshot','-i','-c');browser(session,'fill','input[name=uidField]',fixture['username']);browser(session,'find','role','button','click','--name','Log in','--exact')
  browser(session,'wait','input[type=password]');browser(session,'snapshot','-i','-c');browser(session,'fill','input[type=password]',fixture['password']);browser(session,'find','role','button','click','--name','Continue','--exact')
 finish_login(session)
 return {'authenticated':True,'role':role,'session':session}

if __name__=='__main__':print(json.dumps(login(os.environ['FLOWPLAN_BROWSER_SESSION'],os.environ.get('FLOWPLAN_LOGIN_ROLE','recovery'))))
