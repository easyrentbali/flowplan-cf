import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { nativeAssets } from '../deployment/framework/native-assets.mjs';

test('native server catalogs and every syntax grammar remain exact immutable assets; client loaders stay intact', async () => {
  const root = process.cwd(), plugin = nativeAssets(root) as any;
  const server = { environment: { name: 'rsc' } }, client = { environment: { name: 'client' } };
  await plugin.buildStart.call(server);
  assert.equal(await plugin.resolveId.call(client, 'shiki/langs'), undefined);
  const grammarId = await plugin.resolveId.call(server, 'shiki/langs');
  const grammarModule = await plugin.load.call(server, grammarId);
  assert.ok(grammarModule.includes('env.ASSETS.fetch'));
  assert.ok(grammarModule.includes('bundledLanguagesInfo'));
  assert.ok(!grammarModule.includes('import("@shikijs/langs/'));
  const files = readdirSync(resolve(root, 'public/native-data/grammars'));
  assert.ok(files.length > 200);
  for (const file of files) assert.ok(Array.isArray(JSON.parse(readFileSync(resolve(root, 'public/native-data/grammars', file), 'utf8'))));
  const importer = resolve(root, 'lib/i18n-catalogs-server.ts');
  for (const language of ['es','fr','hi','pl','pt','ru','zh','zh-Hant']) {
    const catalogId = await plugin.resolveId.call(server, '../locales/' + language + '.json', importer);
    assert.ok(catalogId && !catalogId.endsWith('.json'));
    const module = await plugin.load.call(server, catalogId);
    const path = /nativeJSON\("([^"]+)"\)/.exec(module)![1];
    assert.equal(readFileSync(resolve(root, 'public' + path), 'utf8'), readFileSync(resolve(root, 'locales', language + '.json'), 'utf8'));
    assert.equal(await plugin.resolveId.call(client, '../locales/' + language + '.json', importer), undefined);
  }
  assert.equal(await plugin.resolveId.call(server, './other.json', importer), undefined);
  assert.equal(await plugin.load.call(server, 'ordinary-module'), undefined);
});
