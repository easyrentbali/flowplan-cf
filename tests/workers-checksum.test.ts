import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { rowChecksum } from '../lib/workers/checksum';

test('canonical native row hashes match an independent Python implementation', () => {
  const h = rowChecksum();h.add([1, 'snowman ☃', new Uint8Array([0,255,128]), null, 0.1]);
  const run = spawnSync('python3', ['-c', `import hashlib,struct
h=hashlib.sha256();values=[1,'snowman ☃',bytes([0,255,128]),None,0.1];h.update(('R'+str(len(values))+':').encode())
for v in values:
 if v is None:h.update(b'N;');continue
 if isinstance(v,(int,float)):t='D';b=struct.pack('>d',v)
 elif isinstance(v,str):t='S';b=v.encode()
 else:t='B';b=v
 h.update((t+str(len(b))+':').encode());h.update(b);h.update(b';')
print(h.hexdigest())`], { encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);assert.equal(h.finish(), run.stdout.trim());
  const a=rowChecksum(),b=rowChecksum();a.add(['a','bc']);b.add(['ab','c']);assert.notEqual(a.finish(),b.finish());
  const bytes=rowChecksum(),buffer=rowChecksum();bytes.add([new Uint8Array([1]).buffer]);buffer.add([Buffer.from([1])]);assert.equal(bytes.finish(),buffer.finish());
  assert.throws(() => rowChecksum().add([Infinity]), /numeric/);
  assert.throws(() => rowChecksum().add([{}]), /type/);
});
