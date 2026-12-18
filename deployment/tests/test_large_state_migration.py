from pathlib import Path
import importlib.util
import json
import sqlite3
import tempfile
import unittest
from unittest.mock import patch
import contextlib
import io
import sys
import urllib.error

spec = importlib.util.spec_from_file_location('large_state_migration', Path(__file__).parents[1] / 'large-state-migration.py')
m = importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)


class MigrationTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.source = Path(self.tmp.name) / 'source.sqlite'
        self.journal_path = Path(self.tmp.name) / 'operation.private.json'
        self.data = 'exact private content \u2603'.encode()
        with sqlite3.connect(self.source) as db:
            db.execute('CREATE TABLE instance_state(key TEXT PRIMARY KEY,value TEXT)')
            db.execute('INSERT INTO instance_state VALUES(?,?)', ('explicit-key', self.data.decode()))
        self.before = self.source.read_bytes()
        self.plan = m.make_plan(self.source, 'explicit-key', 'a' * 40)
        m.save_journal(self.journal_path, self.plan, initial=True)
        self.writes = 0
        self.published = False
        self.lose_response = False

    def remote(self, path, data=None, headers=None):
        if path == '/status':
            return 200, json.dumps({'source': 'a' * 40, 'containers': False, 'database': 'D1'}).encode(), {}
        if path.startswith('/operation?'):
            ref = {k: self.plan['manifest'][k] for k in ('key', 'sha256', 'bytes', 'version')}
            return 200, json.dumps({'state': 'complete', 'value': ref} if self.published else {'state': 'pending'}).encode(), {}
        if data is not None:
            self.writes += 1
            self.assertEqual(headers['If-Match'], '"0"')
            self.assertEqual(data, self.data)
            self.published = True
            if self.lose_response:
                raise TimeoutError('Response lost after commit')
            return 200, b'{}', {}
        return (200, self.data, {}) if self.published else (404, b'', {})

    def test_plan_preserves_source_and_never_overwrites_existing_operation(self):
        self.assertEqual(self.source.read_bytes(), self.before)
        self.assertEqual(self.plan['manifest']['bytes'], len(self.data))
        self.assertEqual(self.plan['manifest']['sha256'], m.sha(self.data))
        self.assertNotIn(self.data.decode(), self.journal_path.read_text())
        self.assertEqual(self.journal_path.stat().st_mode & 0o777, 0o600)
        with self.assertRaises(FileExistsError):
            m.save_journal(self.journal_path, self.plan, initial=True)

    def test_confirmed_apply_checks_receipt_bytes_and_source_then_readback_never_writes(self):
        result = m.run(self.plan, self.journal_path, self.remote, True, self.plan['confirmation'])
        self.assertTrue(result['passed'])
        self.assertEqual(self.writes, 1)
        saved = json.loads(self.journal_path.read_text())
        m.run(saved, self.journal_path, self.remote, True, saved['confirmation'])
        self.assertEqual(self.writes, 1)
        self.assertEqual(self.source.read_bytes(), self.before)

    def test_lost_put_response_retains_uncertainty_and_reconciles_without_replay(self):
        self.lose_response = True
        with self.assertRaisesRegex(RuntimeError, 'outcome uncertain'):
            m.run(self.plan, self.journal_path, self.remote, True, self.plan['confirmation'])
        saved = json.loads(self.journal_path.read_text())
        self.assertEqual(saved['stage'], 'uncertain')
        self.assertTrue(m.run(saved, self.journal_path, self.remote, True, saved['confirmation'])['passed'])
        self.assertEqual(self.writes, 1)

    def test_pending_operation_is_retained_without_a_second_write(self):
        saved = {**self.plan, 'stage': 'request_sent'}
        with self.assertRaisesRegex(RuntimeError, 'no matching completed receipt'):
            m.run(saved, self.journal_path, self.remote, True, saved['confirmation'])
        self.assertEqual(self.writes, 0)

    def test_source_drift_and_bad_confirmation_fail_before_network(self):
        def no_network(*args):
            self.fail('Network must not be reached')
        with self.assertRaisesRegex(RuntimeError, 'confirmation mismatch'):
            m.run(self.plan, self.journal_path, no_network, True, 'wrong')
        with sqlite3.connect(self.source) as db:
            db.execute('UPDATE instance_state SET value=?', ('changed',))
        with self.assertRaisesRegex(RuntimeError, 'differs from admitted snapshot'):
            m.run(self.plan, self.journal_path, no_network, True, self.plan['confirmation'])

    def test_existing_destination_and_wrong_worker_never_admit_put(self):
        self.published = True
        with self.assertRaisesRegex(RuntimeError, 'already exists'):
            m.run(self.plan, self.journal_path, self.remote, True, self.plan['confirmation'])
        self.assertEqual(self.writes, 0)
        with self.assertRaisesRegex(RuntimeError, 'provenance mismatch'):
            m.run(self.plan, self.journal_path, lambda *args: (200, b'{"source":"different"}', {}), True, self.plan['confirmation'])

    def test_target_manifest_and_state_readback_mismatch_fail_closed(self):
        with self.assertRaisesRegex(RuntimeError, 'target identity'):
            m.run({**self.plan, 'manifest': {**self.plan['manifest'], 'database': 'other'}}, self.journal_path, self.remote)
        with self.assertRaisesRegex(RuntimeError, 'confirmation mismatch'):
            m.run({**self.plan, 'manifest': {**self.plan['manifest'], 'bytes': 0}}, self.journal_path, self.remote)
        self.published = True
        original = self.remote
        def corrupt(path, *args):
            return (200, b'wrong', {}) if path.startswith('/large-state') else original(path, *args)
        with self.assertRaisesRegex(RuntimeError, 'byte/hash readback'):
            m.verify(self.plan, corrupt)
        with self.assertRaisesRegex(RuntimeError, 'readback unavailable'):
            m.verify(self.plan, lambda *args: (503, b'', {}))

    def test_source_admission_rejects_missing_and_oversized_values(self):
        with self.assertRaisesRegex(RuntimeError, 'absent'):
            m.source_value(self.source, 'missing')
        with self.assertRaisesRegex(ValueError, 'Immutable Worker source'):
            m.make_plan(self.source, 'explicit-key', 'not-a-commit')
        with sqlite3.connect(self.source) as db:
            db.execute('UPDATE instance_state SET value=?', (b'x' * (m.MAX_BYTES + 1),))
        with self.assertRaisesRegex(RuntimeError, 'budget'):
            m.source_value(self.source, 'explicit-key')
        link = Path(self.tmp.name) / 'symlink.json'
        link.symlink_to(self.journal_path)
        with self.assertRaisesRegex(RuntimeError, 'symlink'):
            m.save_journal(link, self.plan)

    def test_transport_bounds_responses_and_refuses_bearer_redirects(self):
        with self.assertRaisesRegex(RuntimeError, 'token'):
            m.Remote('')
        self.assertIsNone(m.NoRedirect().redirect_request(None, None))
        remote = m.Remote('synthetic-control-token')
        class Response(io.BytesIO):
            status = 200
            headers = {}
        class Opener:
            def open(inner, request, timeout):
                self.assertEqual(request.full_url, m.ORIGIN + '/status')
                self.assertEqual(request.get_header('Authorization'), 'Bearer synthetic-control-token')
                self.assertEqual(timeout, 30)
                return Response(b'{}')
        remote.opener = Opener()
        self.assertEqual(remote('/status')[1], b'{}')
        def fail(request, timeout):
            raise urllib.error.HTTPError(request.full_url, 404, 'missing', {}, io.BytesIO(b'missing'))
        remote.opener.open = fail
        self.assertEqual(remote('/status')[0], 404)
        remote.opener.open = lambda *a, **k: Response(b'x' * (m.MAX_BYTES + 1))
        with self.assertRaisesRegex(RuntimeError, 'read exceeded budget'):
            remote('/status')

    def test_cli_plan_apply_and_readback_preserve_one_operation(self):
        cli_journal = Path(self.tmp.name) / 'cli.private.json'
        common = ['large-state-migration.py', 'plan', '--journal', str(cli_journal)]
        with patch.object(sys, 'argv', common + ['--snapshot', str(self.source), '--key', 'explicit-key', '--worker-source', 'a' * 40]), contextlib.redirect_stdout(io.StringIO()) as output:
            m.main()
        planned = json.loads(cli_journal.read_text())
        self.assertTrue(json.loads(output.getvalue())['planned'])
        private = Path(self.tmp.name) / '.local/state/flowplan-production'
        private.mkdir(parents=True)
        (private / 'cf-native-worker-secrets.private.json').write_text('{"CONTROL_TOKEN":"synthetic"}')
        with patch.object(m.Path, 'home', return_value=Path(self.tmp.name)), patch.object(m, 'Remote', return_value=self.remote):
            with patch.object(sys, 'argv', ['large-state-migration.py', 'apply', '--journal', str(cli_journal), '--confirm', planned['confirmation']]), contextlib.redirect_stdout(io.StringIO()) as out:
                m.main()
            self.assertTrue(json.loads(out.getvalue())['exactBytesVerified'])
            with patch.object(sys, 'argv', ['large-state-migration.py', 'readback', '--journal', str(cli_journal)]), contextlib.redirect_stdout(io.StringIO()):
                m.main()
        self.assertEqual(self.writes, 1)
        self.assertEqual(self.source.read_bytes(), self.before)


if __name__ == '__main__':
    unittest.main()
