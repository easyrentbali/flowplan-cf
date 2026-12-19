import {test, mock} from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {syncBuiltinESMExports} from 'node:module';

test('Workers module initialization does not generate a background-job boot secret', async () => {
  process.env.FLOWPLAN_RUNTIME='workers';
  const random=mock.method(crypto,'randomUUID',()=>{throw Error('Randomness is unavailable during module initialization');});
  syncBuiltinESMExports();
  try {
    const jobs=await import('../lib/background-jobs');
    assert.equal(typeof jobs.startJob,'function');
    assert.equal(random.mock.callCount(),0);
  } finally {random.mock.restore();syncBuiltinESMExports();}
});
