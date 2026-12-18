"""Hosted-only native operational-state regression, using synthetic bytes only."""
from pathlib import Path
import argparse, json, os, sys, re

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from login import browser, evaluate
from ops import STATE, private_json
sys.path.insert(0, str(Path(os.environ['FLOWPLAN_EXISTING_OPERATIONS']).parent / 'accounting-trial/tests'))
from owned_browser_cleanup import close_owned

parser = argparse.ArgumentParser()
parser.add_argument('--source', required=True)
parser.add_argument('--run', required=True)
args = parser.parse_args()
session = os.environ['FLOWPLAN_BROWSER_SESSION']
base = 'https://flowplan-cf-d1-preview.vonzbern.workers.dev'
assert re.fullmatch(r'native-state-[a-z0-9-]{8,64}', args.run), 'Invalid operation identity'
fixture = STATE / ('cf-large-state-hosted-' + args.run + '.private.json')
if fixture.exists():
    raise RuntimeError('Existing hosted operation retained; inspect its receipts before another run.')
saved = {'run': args.run, 'source': args.source, 'stage': 'admitted'}
private_json(fixture, saved)
token = json.loads((STATE / 'cf-native-worker-secrets.private.json').read_text())['CONTROL_TOKEN']
try:
    browser(session, 'open', base + '/status')
    browser(session, 'snapshot', '-i', '-c')
    code = r'''(async () => {
      const token = TOKEN, run = RUN, source = SOURCE, key = 'synthetic:' + run;
      const assert = (ok, message) => { if (!ok) throw Error(message); };
      const auth = {Authorization: 'Bearer ' + token};
      const url = '/large-state?key=' + encodeURIComponent(key);
      const status = await (await fetch('/status')).json();
      assert(status.source === source && status.applicationReady === false, 'Source/prototype identity mismatch');
      assert((await fetch(url)).status === 401, 'Anonymous state access was allowed');
      const digest = async bytes => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))).map(v => v.toString(16).padStart(2, '0')).join('');
      const put = async (id, version, data) => {
        const r = await fetch(url, {method: 'PUT', headers: {...auth, 'Content-Type': 'application/octet-stream', 'If-Match': '"'+version+'"', 'X-Flowplan-Operation': run+':'+id}, body: data});
        return {status: r.status, value: await r.json()};
      };
      const original = new Uint8Array(4968046); for (let i=0;i<original.length;i++) original[i]=i%251;
      const originalHash = await digest(original);
      const seed = await put('seed', 0, original);
      assert(seed.status === 200 && seed.value.value.sha256 === originalHash, 'Original state did not commit');
      const r = await fetch(url, {headers: auth}); const read = new Uint8Array(await r.arrayBuffer());
      assert(r.status === 200 && read.length === original.length && await digest(read) === originalHash, 'Original readback mismatch');
      const replay = await put('seed', 0, original);
      assert(replay.status === 200 && replay.value.replayed, 'Duplicate operation was not reconciled');
      const conflict = await put('seed', 0, new Uint8Array([1]));
      assert(conflict.status === 409, 'Changed content reused an operation identity');
      const update = await put('update', 1, new Uint8Array([2,3,4]));
      assert(update.status === 200 && update.value.value.version === 2, 'Versioned update did not commit');
      const stale = await put('stale', 1, new Uint8Array([5]));
      assert(stale.status === 503 && stale.value.operationIdentityRetained, 'Stale write did not retain its failed receipt');
      const after = await fetch(url, {headers: auth});
      assert(after.headers.get('ETag') === '"2"' && await digest(await after.arrayBuffer()) === await digest(new Uint8Array([2,3,4])), 'Stale write changed the reference');
      const receipt = await (await fetch('/operation?id=' + encodeURIComponent(run+':seed'), {headers: auth})).json();
      assert(receipt.state === 'complete' && receipt.value.sha256 === originalHash, 'Durable operation receipt mismatch');
      assert((await fetch('/large-state?key=' + encodeURIComponent(key+':missing'), {headers: auth})).status === 404, 'Missing state response mismatch');
      return {passed:true, source, applicationReady:false, syntheticOnly:true, originalBytes:original.length,
        cases:['anonymous401','exact oversized bytes','receipt replay','identity conflict409','guarded version update','stale version rollback','durable operation readback','missing state404']};
    })()'''.replace('TOKEN', json.dumps(token)).replace('RUN', json.dumps(saved['run'])).replace('SOURCE', json.dumps(args.source))
    result = evaluate(session, code)
    assert result['passed'] and result['source'] == args.source
    private_json(STATE / 'cf-large-state-hosted-result.json', result)
    private_json(fixture, {**saved, 'stage': 'verified', 'result': result})
    print(json.dumps(result))
finally:
    cleanup = close_owned(session)
    private_json(STATE / 'cf-large-state-browser-cleanup.json', cleanup)
