"""Guarded canonical hostname transition for the existing retained Flowplan app.

Prepare DNS/TLS/callback first, then activate APP_URL only after Certificate Ready.
The original hostname remains a recovery/source-download alias during acceptance.
No volume, database, credentials, shared login flow or unrelated routing changes.
"""
import argparse, base64, copy, json, os, sys
from pathlib import Path
# Existing Zeabur tooling retains its credentials and cluster ownership guards.
sys.path.insert(0, os.environ["FLOWPLAN_EXISTING_OPERATIONS"])
from ops import Kube, STATE, LABELS, GuardError, private_json, read_catalog
from domain import request as cloudflare
from identity import Authentik

OLD = 'plan.intra.easyrentbali.com'
TEST = 'plan-test.intra.easyrentbali.com'
IP = '185.99.135.57'
DEPLOY = '/apis/apps/v1/namespaces/flowplan/deployments/flowplan'
INGRESS = '/apis/networking.k8s.io/v1/namespaces/flowplan/ingresses/flowplan'
CERT = '/apis/cert-manager.io/v1/namespaces/flowplan/certificates/flowplan-test-tls'
ISSUER = '/apis/cert-manager.io/v1/clusterissuers/flowplan-dns01'

def patch(k, path, old, changes):
    return k.request(path, method='PATCH', content_type='application/json-patch+json', body=[
        {'op': 'test', 'path': '/metadata/uid', 'value': old['metadata']['uid']},
        {'op': 'test', 'path': '/metadata/resourceVersion', 'value': old['metadata']['resourceVersion']},
        *changes,
    ])

def prepare(k, apply):
    values = read_catalog()
    zone = values['CLOUDFLARE_ZONE_ID']
    assert cloudflare(values, '/zones/' + zone)['name'] == 'easyrentbali.com'
    records = cloudflare(values, '/zones/' + zone + '/dns_records?name=' + TEST)
    assert not records or (len(records) == 1 and records[0]['type'] == 'A' and records[0]['content'] == IP and not records[0]['proxied']), 'Conflicting target DNS'
    ing = k.request(INGRESS)
    assert ing['metadata']['labels'].get('app.kubernetes.io/part-of') == 'flowplan'
    provider = Authentik(k).request('/providers/oauth2/7/')
    assert provider['client_id'] == 'flowplan'
    assert all(x['url'] in ['https://' + h + '/api/auth/callback' for h in [OLD, TEST]] for x in provider['redirect_uris']), 'Unreviewed callback present'
    summary = {'oldHost': OLD, 'testHost': TEST, 'preserveOldAlias': True, 'target': IP, 'changes': ['DNS A record', 'owned exact-host issuer selector', 'dedicated TLS certificate', 'owned ingress host', 'Flowplan-only exact OIDC callback']}
    if not apply:
        return summary
    receipt = STATE / 'hostname-transition.private.json'
    if not receipt.exists():
        private_json(receipt, {'beforeIngress': ing, 'beforeIssuer': k.request(ISSUER), 'beforeProvider': provider, 'state': 'admitted'})
    if not records:
        cloudflare(values, '/zones/' + zone + '/dns_records', 'POST', {'type': 'A', 'name': TEST, 'content': IP, 'ttl': 300, 'proxied': False, 'comment': 'Flowplan retained Zeabur comparison instance'})
    issuer = k.request(ISSUER)
    solver = copy.deepcopy(issuer['spec']['acme']['solvers'])
    assert len(solver) == 1 and set(solver[0]['selector']['dnsNames']).issubset({OLD, TEST})
    solver[0]['selector']['dnsNames'] = [OLD, TEST]
    patch(k, ISSUER, issuer, [{'op': 'replace', 'path': '/spec/acme/solvers', 'value': solver}])
    cert = {'apiVersion': 'cert-manager.io/v1', 'kind': 'Certificate', 'metadata': {'name': 'flowplan-test-tls', 'namespace': 'flowplan', 'labels': LABELS}, 'spec': {'secretName': 'flowplan-test-tls', 'dnsNames': [TEST], 'issuerRef': {'name': 'flowplan-dns01', 'kind': 'ClusterIssuer'}}}
    k.apply(cert)
    ing = k.request(INGRESS)
    rules = ing['spec']['rules']
    assert all(x['host'] in [OLD, TEST] for x in rules)
    if not any(x['host'] == TEST for x in rules):
        rule = copy.deepcopy(next(x for x in rules if x['host'] == OLD))
        rule['host'] = TEST
        rules = [*rules, rule]
    tls = ing['spec']['tls']
    if not any(TEST in x['hosts'] for x in tls):
        tls = [*tls, {'hosts': [TEST], 'secretName': 'flowplan-test-tls'}]
    patch(k, INGRESS, ing, [{'op': 'replace', 'path': '/spec/rules', 'value': rules}, {'op': 'replace', 'path': '/spec/tls', 'value': tls}])
    if not any(x['url'] == 'https://' + TEST + '/api/auth/callback' for x in provider['redirect_uris']):
        Authentik(k).request('/providers/oauth2/7/', 'PATCH', {'redirect_uris': [*provider['redirect_uris'], {'matching_mode': 'strict', 'url': 'https://' + TEST + '/api/auth/callback'}]})
    return {**summary, 'prepared': True}

def activate(k):
    cert = k.request(CERT)
    assert any(x['type'] == 'Ready' and x['status'] == 'True' for x in cert['status'].get('conditions', [])), 'Wait for exact-host TLS'
    path = '/api/v1/namespaces/flowplan/secrets/flowplan-env'
    secret = k.request(path)
    current = base64.b64decode(secret['data']['APP_URL']).decode()
    assert current in ['https://' + OLD, 'https://' + TEST]
    if current != 'https://' + TEST:
        private_json(STATE / 'hostname-before-env.private.json', secret)
        patch(k, path, secret, [{'op': 'replace', 'path': '/data/APP_URL', 'value': base64.b64encode(('https://' + TEST).encode()).decode()}, {'op': 'replace', 'path': '/data/FLOWPLAN_SOURCE_URL', 'value': base64.b64encode(('https://' + TEST + '/source/flowplan-source.tar.gz').encode()).decode()}])
    app = Authentik(k).request('/core/applications/flowplan/')
    if app.get('meta_launch_url') != 'https://' + TEST:
        Authentik(k).request('/core/applications/flowplan/', 'PATCH', {'meta_launch_url': 'https://' + TEST})
    d = k.request(DEPLOY)
    annotations = {**d['spec']['template']['metadata'].get('annotations', {}), 'flowplan.easyrentbali.com/canonical-host': TEST}
    if d['spec']['template']['metadata'].get('annotations', {}).get('flowplan.easyrentbali.com/canonical-host') != TEST:
        patch(k, DEPLOY, d, [{'op': 'add', 'path': '/spec/template/metadata/annotations', 'value': annotations}])
    k.kubectl(['rollout', 'status', 'deployment/flowplan', '-n', 'flowplan', '--timeout=240s'])
    return {'canonicalHost': TEST, 'retainedDatabase': 'SQLite; unchanged PVC', 'oldAlias': OLD}

if __name__ == '__main__':
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('action', choices=['plan', 'prepare', 'activate'])
    a = p.parse_args()
    k = Kube()
    try:
        print(json.dumps(activate(k) if a.action == 'activate' else prepare(k, a.action == 'prepare')))
    finally:
        k.close()
