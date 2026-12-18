import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyzeSource, inventory } from '../inventory-native-boundaries.mjs';
import { mkdtempSync, mkdirSync, writeFileSync, symlinkSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

test('transaction aliases, callback helpers and nested database transactions remain visible', () => {
  const result = analyzeSource('lib/sample.ts', `
import { transaction as atomic, transactionKeepingRefusals, db as store } from './db';
import * as database from './db-driver';
import { readFile } from 'node:fs/promises';
export async function change() {
  await atomic(async () => { await readFile('private'); await store.tx(async () => { await sideEffect(); }); });
  await transactionKeepingRefusals(externalCallback);
  await database.transaction(async () => {});
}
`);
  assert.equal(result.transactions.length, 4);
  assert.equal(result.transactions[0].kind, 'transaction');
  assert.equal(result.transactions[0].owner, 'change');
  assert.equal(result.transactions[0].nestedTransactionCandidates, 1);
  assert.ok(result.transactions[0].calls.includes('sideEffect'));
  assert.equal(result.transactions[2].callback, 'externalCallback');
  assert.equal(result.runtime[0].module, 'node:fs/promises');
  assert.ok(result.transactions.every(row => row.status === 'pending_semantic_port'));
});

test('comments and unrelated method names cannot establish transaction coverage', () => {
  const source = `// transaction(() => pretend())
const text = 'db.tx(async () => fake())';
const unrelated = {transaction() {}, tx() {}};
unrelated.transaction();
unrelated.tx();
transaction(callback);
`;
  const result = analyzeSource('lib/example.ts', source);
  assert.equal(result.transactions.length, 2);
  assert.ok(result.transactions.every(row => row.kind === 'unresolved-candidate'));
  assert.equal(result.runtime.length, 0);
  assert.deepEqual(result, analyzeSource('lib/example.ts', source));
});

test('server inventory records exact file hashes, excludes symlinks and declares incomplete coverage', t => {
  const root = mkdtempSync(join(tmpdir(), 'flowplan-native-inventory-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'lib', 'nested'), { recursive: true });
  mkdirSync(join(root, 'app'));
  writeFileSync(join(root, 'lib', 'command.ts'), "import {transaction} from './db'; export const change = () => transaction(async () => {})");
  writeFileSync(join(root, 'lib', 'nested', 'ignored.d.ts'), 'declare const ignored: unknown');
  writeFileSync(join(root, 'lib', 'nested', 'text.md'), 'not source');
  writeFileSync(join(root, 'app', 'page.tsx'), "export default function Page(){ return <div/>; }");
  symlinkSync(join(root, 'lib', 'command.ts'), join(root, 'lib', 'unowned.ts'));
  const first = inventory(root);
  assert.equal(first.scannedFiles, 2);
  assert.equal(first.transactions.length, 1);
  assert.equal(first.inventoryComplete, false);
  assert.equal(first.transactions[0].owner, 'change');
  assert.ok(first.exclusions.length >= 3);
  writeFileSync(join(root, 'lib', 'command.ts'), "import {transaction} from './db'; export const change = () => transaction(callback)");
  assert.notEqual(inventory(root).sourceManifestSHA256, first.sourceManifestSHA256);
});

test('method owners, namespace calls and missing callbacks are retained as review candidates', () => {
  const result = analyzeSource('lib/methods.ts', `
import { db } from './db-driver/index';
class Commands { change() { db.tx(); } }
export const actions = { other() { transaction(); } };
`);
  assert.equal(result.transactions[0].owner, 'change');
  assert.equal(result.transactions[0].callback, 'missing');
  assert.equal(result.transactions[1].owner, 'other');
  assert.equal(result.transactions[1].kind, 'unresolved-candidate');
});

test('CLI refuses implicit output and publishes a provenance-bearing full source scan', t => {
  const root = mkdtempSync(join(tmpdir(), 'flowplan-native-cli-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const script = new URL('../inventory-native-boundaries.mjs', import.meta.url).pathname;
  assert.notEqual(spawnSync(process.execPath, [script], { encoding: 'utf8' }).status, 0);
  const report = spawnSync(process.execPath, [script, '--output', join(root, 'inventory.json')], { encoding: 'utf8' });
  assert.equal(report.status, 0, report.stderr);
  assert.equal(JSON.parse(report.stdout).inventoryComplete, false);
  assert.ok(JSON.parse(report.stdout).scannedFiles > 100);
});
