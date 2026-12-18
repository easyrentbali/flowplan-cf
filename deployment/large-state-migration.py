"""Preserve one explicit snapshot value in private R2 and its guarded D1 reference.

This does not import the application tables or replace an instance_state row.
Plan/apply/readback retain one operation journal; uncertain PUTs are never replayed.
"""
from pathlib import Path
import argparse
import hashlib
import json
import os
import re
import secrets
import sqlite3
import urllib.error
import urllib.parse
import urllib.request

ORIGIN = 'https://flowplan-cf-d1-preview.vonzbern.workers.dev'
DATABASE = '8c752094-9ce9-49ba-a10b-5b0ebb515115'
ACCOUNT = '0369cdefda56cab0966bfe7cccb10bdd'
MAX_BYTES = 8 * 1024 * 1024


def sha(data):
    return hashlib.sha256(data).hexdigest()


def file_sha(path):
    h = hashlib.sha256()
    with Path(path).open('rb') as f:
        for part in iter(lambda: f.read(1024 * 1024), b''):
            h.update(part)
    return h.hexdigest()


def source_value(snapshot, key):
    before = file_sha(snapshot)
    db = sqlite3.connect(Path(snapshot).resolve().as_uri() + '?mode=ro', uri=True)
    try:
        row = db.execute('SELECT CAST(value AS BLOB) FROM instance_state WHERE key=?', (key,)).fetchone()
        if row is None:
            raise RuntimeError('Explicit source state is absent')
        data = row[0]
        if not isinstance(data, bytes) or len(data) > MAX_BYTES:
            raise RuntimeError('Source state exceeds the operational-state budget')
    finally:
        db.close()
    if before != file_sha(snapshot):
        raise RuntimeError('Source snapshot changed during read')
    return before, data


def make_plan(snapshot, key, worker_source):
    if not re.fullmatch('[a-f0-9]{40}', worker_source):
        raise ValueError('Immutable Worker source required')
    snapshot_hash, data = source_value(snapshot, key)
    manifest = {'format': 1, 'origin': ORIGIN, 'database': DATABASE, 'account': ACCOUNT,
                'snapshot': str(Path(snapshot).resolve()), 'snapshotSHA256': snapshot_hash,
                'key': key, 'sha256': sha(data), 'bytes': len(data), 'workerSource': worker_source, 'version': 1}
    identity = sha(json.dumps(manifest, sort_keys=True).encode())
    manifest['operation'] = 'large-state-migration:' + identity[:48]
    return {'manifest': manifest, 'confirmation': sha(json.dumps(manifest, sort_keys=True).encode()), 'stage': 'prepared'}


def save_journal(path, journal, initial=False):
    # Private runtime custody is outside the source repository. Never truncate
    # an existing operation when planning a retry.
    path = Path(path)
    if path.is_symlink():
        raise RuntimeError('Journal symlink refused')
    target = path if initial else path.with_name(path.name + '.' + secrets.token_hex(8) + '.tmp')
    try:
        with os.fdopen(os.open(target, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), 'w') as f:
            json.dump(journal, f, indent=2)
            f.write('\n')
            f.flush()
            os.fsync(f.fileno())
        if not initial:
            os.replace(target, path)
        directory = os.open(path.parent, os.O_RDONLY | os.O_DIRECTORY)
        try:
            os.fsync(directory)
        finally:
            os.close(directory)
    finally:
        if not initial and target.exists():
            target.unlink()


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


class Remote:
    def __init__(self, token):
        if not token:
            raise RuntimeError('Missing private control token')
        self.token = token
        self.opener = urllib.request.build_opener(NoRedirect)

    def __call__(self, path, data=None, headers=None):
        request = urllib.request.Request(ORIGIN + path, data=data,
            headers={'Authorization': 'Bearer ' + self.token, 'User-Agent': 'Mozilla/5.0 Flowplan-State-Migration', **(headers or {})},
            method='GET' if data is None else 'PUT')
        try:
            response = self.opener.open(request, timeout=30)
        except urllib.error.HTTPError as e:
            response = e
        with response:
            body = response.read(MAX_BYTES + 1)
            if len(body) > MAX_BYTES:
                raise RuntimeError('Remote read exceeded budget')
            return response.status, body, dict(response.headers)


def verify(journal, remote):
    m = journal['manifest']
    status, body, _ = remote('/operation?id=' + urllib.parse.quote(m['operation'], safe=''))
    if status != 200:
        raise RuntimeError('Operation readback unavailable; no replay admitted')
    receipt = json.loads(body)
    ref = receipt.get('value', {})
    expected = {k: m[k] for k in ('key', 'sha256', 'bytes', 'version')}
    if receipt.get('state') != 'complete' or any(ref.get(k) != v for k, v in expected.items()):
        raise RuntimeError('Operation has no matching completed receipt; no replay admitted')
    status, body, _ = remote('/large-state?key=' + urllib.parse.quote(m['key'], safe=''))
    if status != 200 or len(body) != m['bytes'] or sha(body) != m['sha256']:
        raise RuntimeError('Remote state byte/hash readback failed')
    return {'passed': True, 'workerSource': m['workerSource'], 'database': m['database'],
            'bytes': m['bytes'], 'exactBytesVerified': True, 'operationReceiptVerified': True,
            'sourceSnapshotUnchanged': True, 'fullApplicationReady': False}


def run(journal, journal_path, remote, apply=False, confirmation=None):
    m = journal['manifest']
    if m['origin'] != ORIGIN or m['database'] != DATABASE or m['account'] != ACCOUNT:
        raise RuntimeError('Migration target identity mismatch')
    digest = sha(json.dumps(m, sort_keys=True).encode())
    if digest != journal['confirmation'] or (apply and confirmation != digest):
        raise RuntimeError('Reviewed manifest confirmation mismatch')
    snapshot_hash, data = source_value(m['snapshot'], m['key'])
    if snapshot_hash != m['snapshotSHA256'] or sha(data) != m['sha256'] or len(data) != m['bytes']:
        raise RuntimeError('Source differs from admitted snapshot')
    status, body, _ = remote('/status')
    live = json.loads(body)
    if status != 200 or live.get('source') != m['workerSource'] or live.get('containers') is not False or live.get('database') != 'D1':
        raise RuntimeError('Live Worker provenance mismatch')
    if apply and journal['stage'] == 'prepared':
        status, _, _ = remote('/large-state?key=' + urllib.parse.quote(m['key'], safe=''))
        if status != 404:
            raise RuntimeError('Destination already exists or cannot be verified absent')
        journal = {**journal, 'stage': 'request_sent'}
        save_journal(journal_path, journal)
        try:
            status, _, _ = remote('/large-state?key=' + urllib.parse.quote(m['key'], safe=''), data,
                {'Content-Type': 'application/octet-stream', 'If-Match': '"0"', 'X-Flowplan-Operation': m['operation']})
            if status != 200:
                raise RuntimeError('State publication did not confirm success')
        except Exception:
            save_journal(journal_path, {**journal, 'stage': 'uncertain'})
            raise RuntimeError('State outcome uncertain; use readback with the same journal, never retry PUT') from None
    # request_sent/uncertain/verified journals take this path without any write.
    result = verify(journal, remote)
    if file_sha(m['snapshot']) != m['snapshotSHA256']:
        raise RuntimeError('Source changed during remote verification')
    save_journal(journal_path, {**journal, 'stage': 'verified', 'result': result})
    return result


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('phase', choices=['plan', 'apply', 'readback'])
    p.add_argument('--journal', type=Path, required=True)
    p.add_argument('--snapshot', type=Path)
    p.add_argument('--key')
    p.add_argument('--worker-source')
    p.add_argument('--confirm')
    a = p.parse_args()
    root = Path(__file__).resolve().parents[1]
    if a.journal.resolve().is_relative_to(root):
        raise RuntimeError('Private operation journal must be outside the repository')
    if a.phase == 'plan':
        if not a.snapshot or not a.key or not a.worker_source:
            p.error('plan requires --snapshot, --key and --worker-source')
        journal = make_plan(a.snapshot, a.key, a.worker_source)
        save_journal(a.journal, journal, initial=True)
        print(json.dumps({'planned': True, 'bytes': journal['manifest']['bytes'], 'confirmation': journal['confirmation']}))
    else:
        journal = json.loads(a.journal.read_text())
        token = json.loads((Path.home() / '.local/state/flowplan-production/cf-native-worker-secrets.private.json').read_text())['CONTROL_TOKEN']
        print(json.dumps(run(journal, a.journal, Remote(token), a.phase == 'apply', a.confirm)))


if __name__ == '__main__':
    main()
