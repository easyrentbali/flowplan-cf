"""Build private immutable native import parts from one read-only SQLite snapshot."""
from pathlib import Path
import argparse, base64, hashlib, json, os, sqlite3

def sha(data): return hashlib.sha256(data).hexdigest()
def quote(name): return '"' + name.replace('"', '""') + '"'
def encode(value): return {'blob': base64.b64encode(value).decode()} if isinstance(value, bytes) else value
def private(path, data):
    with os.fdopen(os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), 'wb') as f: f.write(data)

def prepare(snapshot, output):
    before = sha(snapshot.read_bytes())
    if output.exists():
        manifest = json.loads((output / 'manifest.json').read_text())
        if manifest['sourceSHA256'] != before: raise RuntimeError('Prepared source identity differs')
        for part in manifest['parts']:
            if sha((output / Path(part['key']).name).read_bytes()) != part['sha256']: raise RuntimeError('Prepared part differs')
        return manifest
    output.mkdir(mode=0o700, parents=True)
    d = sqlite3.connect(snapshot.resolve().as_uri() + '?mode=ro', uri=True)
    d.row_factory = sqlite3.Row
    try:
        assert d.execute('PRAGMA quick_check').fetchone()[0] == 'ok'
        assert not d.execute('PRAGMA foreign_key_check').fetchall()
        table_list = d.execute('PRAGMA table_list').fetchall()
        tables = sorted(row['name'] for row in table_list if row['schema'] == 'main' and row['type'] in ('table','virtual') and not row['name'].startswith('sqlite_'))
        ddl = {r['name']:r['sql'] for r in d.execute("SELECT name,sql FROM sqlite_schema WHERE sql IS NOT NULL")}
        manifest = {'format':1,'sourceSHA256':before,'schemaVersion':d.execute('PRAGMA user_version').fetchone()[0], 'tables':[], 'schema':[], 'indexes':[], 'triggers':[], 'parts':[], 'tableCounts':{}, 'excludedOversizedState':[], 'd1Schema':[]}
        prefix = 'flowplan-cf/native-imports/' + before + '/'
        batch, size, count = [], 0, 0
        def flush():
            nonlocal batch,size
            if not batch:return
            name = 'part-' + str(len(manifest['parts'])).zfill(4) + '.json'
            data = json.dumps(batch, ensure_ascii=False, separators=(',',':')).encode()
            private(output / name, data)
            manifest['parts'].append({'key':prefix+name,'sha256':sha(data),'bytes':len(data),'records':len(batch)})
            batch,size = [],0
        for table in tables:
            columns = d.execute('PRAGMA table_info(' + quote(table) + ')').fetchall()
            names = [r['name'] for r in columns]
            virtual = ddl[table].upper().startswith('CREATE VIRTUAL TABLE')
            manifest['schema'].append(ddl[table])
            if not virtual:
                if len(names)>99:raise RuntimeError('Native mirror exceeds100bound parameters includingrowid')
                manifest['tables'].append({'name':table,'columns':names})
                manifest['d1Schema'].append('CREATE TABLE IF NOT EXISTS ' + quote(table) + '(' + ','.join(quote(r['name'])+' '+(r['type'] or 'BLOB') for r in columns) + ')')
            n=0
            for row in d.execute('SELECT rowid AS __fp_rowid,' + ','.join(map(quote,names)) + ' FROM ' + quote(table) + ' ORDER BY rowid'):
                values=[row[name] for name in names]
                if table=='instance_state' and any(isinstance(v,(str,bytes)) and len(v.encode() if isinstance(v,str) else v)>1_900_000 for v in values):
                    raw=values[names.index('value')];data=raw.encode() if isinstance(raw,str) else raw
                    manifest['excludedOversizedState'].append({'key':row['key'],'sha256':sha(data),'bytes':len(data),'preservedBy':'typedR2D1largeState'})
                    continue
                record={'table':table,'columns':names,'rowid':row['__fp_rowid'],'values':[encode(v) for v in values],'virtual':virtual}
                record_size=len(json.dumps(record,ensure_ascii=False).encode())
                if batch and (size+record_size>500_000 or len(batch)>=100):flush()
                batch.append(record);size+=record_size;n+=1;count+=1
            manifest['tableCounts'][table]=n
        flush()
        manifest['indexes']=[r['sql'] for r in d.execute("SELECT sql FROM sqlite_schema WHERE type='index' AND sql IS NOT NULL ORDER BY name")]
        manifest['triggers']=[r['sql'] for r in d.execute("SELECT sql FROM sqlite_schema WHERE type='trigger' AND sql IS NOT NULL ORDER BY name")]
        private(output/'manifest.json',json.dumps(manifest,ensure_ascii=False,separators=(',',':')).encode())
        private(output/'summary.json',json.dumps({'snapshotSHA256':before,'tables':len(tables),'mirrorTables':len(manifest['tables']),'rows':count,'parts':len(manifest['parts']),'oversizedPreservedSeparately':len(manifest['excludedOversizedState'])},indent=2).encode())
        assert sha(snapshot.read_bytes())==before
        return manifest
    finally:d.close()

if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('--snapshot',type=Path,required=True);p.add_argument('--output',type=Path,required=True);a=p.parse_args()
    root=Path(__file__).resolve().parents[1]
    if a.output.resolve().is_relative_to(root):raise RuntimeError('Private import output must remain outside source')
    m=prepare(a.snapshot,a.output)
    print(json.dumps({'sourceSHA256':m['sourceSHA256'],'tables':len(m['tables']),'parts':len(m['parts']),'rows':sum(m['tableCounts'].values()),'sourceUnchanged':True}))
