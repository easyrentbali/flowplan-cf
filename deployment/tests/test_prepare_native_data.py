from pathlib import Path
import importlib.util, tempfile, sqlite3, json, hashlib, base64, unittest

spec=importlib.util.spec_from_file_location('prepare_native_data',Path(__file__).parents[1]/'prepare-native-data.py')
m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)

class PrepareTests(unittest.TestCase):
    def test_snapshot_parts_preserve_rows_blobs_triggers_and_source(self):
        with tempfile.TemporaryDirectory()as tmp:
            source=Path(tmp)/'snapshot.sqlite';output=Path(tmp)/'prepared'
            d=sqlite3.connect(source);d.executescript('PRAGMA user_version=212; CREATE TABLE parents(id TEXT PRIMARY KEY);CREATE TABLE children(id TEXT PRIMARY KEY,parent TEXT REFERENCES parents(id),data BLOB);CREATE INDEX child_parent ON children(parent);CREATE TABLE instance_state(key TEXT PRIMARY KEY,value TEXT);')
            d.execute('INSERT INTO parents VALUES(?)',('private-parent',));d.execute('INSERT INTO children VALUES(?,?,?)',('private-child','private-parent',b'\x00\xff\x80'));d.execute('INSERT INTO instance_state VALUES(?,?)',('oversized','x'*1_900_001));d.commit();d.close();before=source.read_bytes()
            manifest=m.prepare(source,output)
            self.assertEqual(source.read_bytes(),before)
            self.assertEqual(manifest['sourceSHA256'],hashlib.sha256(before).hexdigest())
            self.assertEqual(manifest['excludedOversizedState'][0]['bytes'],1_900_001)
            self.assertEqual(manifest['tableCounts']['instance_state'],0)
            rows=[]
            for part in manifest['parts']:
                data=(output/Path(part['key']).name).read_bytes();self.assertEqual(hashlib.sha256(data).hexdigest(),part['sha256']);rows.extend(json.loads(data))
            child=next(r for r in rows if r['table']=='children');self.assertEqual(base64.b64decode(child['values'][2]['blob']),b'\x00\xff\x80')
            self.assertEqual(m.prepare(source,output),manifest)
            (output/'part-0000.json').write_bytes(b'corrupt')
            with self.assertRaisesRegex(RuntimeError,'Prepared part differs'):m.prepare(source,output)

    def test_existing_different_snapshot_is_not_reused(self):
        with tempfile.TemporaryDirectory()as tmp:
            source=Path(tmp)/'snapshot.sqlite';output=Path(tmp)/'prepared'
            d=sqlite3.connect(source);d.executescript('PRAGMA user_version=212;CREATE TABLE instance_state(key TEXT,value TEXT);');d.commit();d.close();m.prepare(source,output)
            with source.open('ab')as f:f.write(b'changed')
            with self.assertRaisesRegex(RuntimeError,'source identity differs'):m.prepare(source,output)

if __name__=='__main__':unittest.main()
