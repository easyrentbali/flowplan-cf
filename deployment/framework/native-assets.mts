// Keep large immutable catalogs/grammars in the platform assets binding rather
// than duplicating them in both server graphs. Client imports are unchanged.
import type { Plugin } from 'vite';
import { bundledLanguagesInfo } from 'shiki/langs';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

const hash = (data: string) => createHash('sha256').update(data).digest('hex').slice(0, 20);
export function nativeAssets(root: string): Plugin {
  const catalogPaths = new Map<string, string>();
  const catalogModules = new Map<string, string>();
  const grammars = new Map<string, string>();
  const modulePrefix = '\0flowplan-native-catalog:';
  const grammarModule = '\0flowplan-native-grammars';
  let preparation: Promise<void> | undefined;
  const prepare = () => preparation ??= (async () => {
    const catalogDir = resolve(root, 'public/native-data/locales');
    const grammarDir = resolve(root, 'public/native-data/grammars');
    mkdirSync(catalogDir, { recursive: true });mkdirSync(grammarDir, { recursive: true });
    for (const lang of ['es', 'fr', 'hi', 'pl', 'pt', 'zh', 'ru', 'zh-Hant']) {
      const path = resolve(root, 'locales/' + lang + '.json'), text = readFileSync(path, 'utf8');
      JSON.parse(text);
      const name = lang + '-' + hash(text) + '.json';
      writeFileSync(resolve(catalogDir, name), text);
      catalogPaths.set(path, '/native-data/locales/' + name);
      catalogModules.set(hash(path), '/native-data/locales/' + name);
    }
    for (const language of bundledLanguagesInfo) {
      const value = (await language.import()).default;
      const text = JSON.stringify(value, (_key, value) => {
        if (typeof value === 'function' || value instanceof RegExp) throw Error('Grammar cannot be stored as immutable JSON');
        return value;
      });
      const name = language.id + '-' + hash(text) + '.json';
      writeFileSync(resolve(grammarDir, name), text);
      grammars.set(language.id, '/native-data/grammars/' + name);
    }
  })();
  const asset = `import { env } from 'cloudflare:workers';
async function nativeJSON(path){const response=await env.ASSETS.fetch(new Request('https://native-assets.invalid'+path));if(!response.ok)throw Error('Native asset unavailable');return response.json();}\n`;
  return {
    name: 'flowplan-native-assets', enforce: 'pre',
    async buildStart() { await prepare(); },
    async resolveId(source, importer) {
      if (this.environment.name === 'client') return;
      if (source === 'shiki/langs') return grammarModule;
      if (!importer || !source.endsWith('.json') || !source.includes('locales/')) return;
      const path = resolve(dirname(importer.split('?')[0]), source);
      await prepare();
      if (catalogPaths.has(path)) return modulePrefix + hash(path);
    },
    async load(id) {
      if (id.startsWith(modulePrefix)) {
        await prepare();
        const path = catalogModules.get(id.slice(modulePrefix.length));
        if (!path) throw Error('Native catalog path mismatch');
        return asset + 'export default await nativeJSON(' + JSON.stringify(path) + ');';
      }
      if (id === grammarModule) {
        await prepare();
        const metadata = bundledLanguagesInfo.map(({ id, name, aliases }) => ({ id, name, aliases, path: grammars.get(id) }));
        return asset + `const languages=${JSON.stringify(metadata)};
export const bundledLanguagesInfo=languages.map(({path,...info})=>({...info,import:async()=>({default:await nativeJSON(path)})}));
export const bundledLanguages=Object.fromEntries(bundledLanguagesInfo.map(info=>[info.id,info.import]));
export const bundledLanguagesAlias=Object.fromEntries(bundledLanguagesInfo.flatMap(info=>(info.aliases||[]).map(alias=>[alias,info.import])));`;
      }
    },
  };
}
