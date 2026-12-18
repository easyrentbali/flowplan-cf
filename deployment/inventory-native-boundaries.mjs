// Syntax inventory of server-side transaction and Node runtime boundaries.
// Candidate discovery only: callback bodies and helpers still need semantic
// review before any command can be marked ported or transaction-equivalent.
import { parse } from '@babel/parser';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { resolve, relative } from 'node:path';
import { createHash } from 'node:crypto';
import { parseArgs } from 'node:util';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const transactionNames = new Set(['transaction', 'transactionKeepingRefusals']);
const databaseModule = /(?:^|\/)(?:db|db-driver(?:\/index)?)$/;
const runtimeModules = new Set(['node:fs', 'node:fs/promises', 'node:sqlite', 'node:worker_threads', 'node:child_process', 'node:net', 'node:tls', 'node:dgram', 'node:cluster']);
const hash = text => createHash('sha256').update(text).digest('hex');
function children(node) {
  return Object.entries(node).flatMap(([key, value]) => {
    if (['loc', 'comments', 'tokens', 'errors', 'extra'].includes(key)) return [];
    return (Array.isArray(value) ? value : [value]).filter(v => v && typeof v === 'object' && typeof v.type === 'string');
  });
}
export function analyzeSource(file, text) {
  const source = parse(text, { sourceType: 'module', plugins: ['typescript', ...(file.endsWith('.tsx') ? ['jsx'] : [])] });
  const transactions = [], runtime = [], direct = new Map(), objects = new Set(), namespaces = new Set();
  const code = node => text.slice(node.start, node.end);
  for (const node of source.program.body) {
    if (node.type !== 'ImportDeclaration') continue;
    const module = node.source.value;
    if (runtimeModules.has(module)) runtime.push({ module, line: node.loc.start.line });
    if (!databaseModule.test(module)) continue;
    for (const binding of node.specifiers) {
      if (binding.type === 'ImportSpecifier') {
        const imported = binding.imported.name ?? binding.imported.value;
        if (transactionNames.has(imported)) direct.set(binding.local.name, imported);
        if (imported === 'db') objects.add(binding.local.name);
      }
      if (binding.type === 'ImportNamespaceSpecifier') namespaces.add(binding.local.name);
    }
  }
  function classify(expression) {
    if (expression.type === 'Identifier' && direct.has(expression.name)) return direct.get(expression.name);
    if (expression.type === 'MemberExpression' && !expression.computed && expression.object.type === 'Identifier' && expression.property.type === 'Identifier') {
      const owner = expression.object.name, name = expression.property.name;
      if (objects.has(owner) && name === 'tx') return 'db.tx';
      if (namespaces.has(owner) && transactionNames.has(name)) return name;
    }
  }
  function visit(node, owner = '<module>') {
    if (node.type === 'FunctionDeclaration' && node.id) owner = node.id.name;
    if (node.type === 'VariableDeclarator' && node.id.type === 'Identifier') owner = node.id.name;
    if (['ObjectMethod', 'ClassMethod'].includes(node.type)) owner = code(node.key);
    if (node.type === 'CallExpression') {
      const expression = node.callee, kind = classify(expression);
      const unresolved = !kind && (expression.type === 'Identifier' && transactionNames.has(expression.name) || expression.type === 'MemberExpression' && !expression.computed && expression.property.name === 'tx');
      if (kind || unresolved) {
        const callback = node.arguments[0];
        const inline = callback && ['ArrowFunctionExpression', 'FunctionExpression'].includes(callback.type);
        let awaits = 0, calls = new Set(), nested = 0;
        if (inline) {
          const scan = child => {
            if (child.type === 'AwaitExpression') awaits++;
            if (child.type === 'CallExpression') {
              calls.add(code(child.callee));
              if (classify(child.callee)) nested++;
            }
            children(child).forEach(scan);
          };
          scan(callback.body);
        }
        transactions.push({ id: 'tx:' + hash(file + ':' + node.start + ':' + code(node)).slice(0, 20), file, line: node.loc.start.line,
          kind: kind ?? 'unresolved-candidate', owner, callback: inline ? 'inline' : callback ? code(callback) : 'missing',
          awaits, nestedTransactionCandidates: nested, calls: [...calls].sort(),
          sourceSHA256: hash(text), status: 'pending_semantic_port', review: 'Imported receiver and lexical scope must be confirmed; helper side effects and rollback paths are not proven by syntax.' });
      }
    }
    children(node).forEach(child => visit(child, owner));
  }
  visit(source);
  return { transactions, runtime: runtime.map(entry => ({ file, ...entry, sourceSHA256: hash(text), status: 'pending_runtime_review' })) };
}
export function inventory(root) {
  const transactions = [], runtime = [], sources = [];
  const walk = directory => {
    for (const entry of readdirSync(directory, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const path = resolve(directory, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (entry.isFile() && /\.tsx?$/.test(entry.name) && !entry.name.endsWith('.d.ts')) {
        const file = relative(root, path).replaceAll('\\', '/'), text = readFileSync(path, 'utf8');
        const analyzed = analyzeSource(file, text);
        sources.push({ file, sha256: hash(text) });
        transactions.push(...analyzed.transactions); runtime.push(...analyzed.runtime);
      }
    }
  };
  for (const directory of ['lib', 'app']) walk(resolve(root, directory));
  return { inventoryComplete: false, scope: ['lib/**/*.ts(x)', 'app/**/*.ts(x)'],
    exclusions: ['components, scripts and integration packages require a later pass', 'dynamic imports and process APIs need separate runtime analysis', 'callback helper side effects, aliases, shadowing and command reachability require semantic review'],
    scannedFiles: sources.length, sourceManifestSHA256: hash(JSON.stringify(sources)), transactions, runtimeImports: runtime };
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const { values } = parseArgs({ options: { output: { type: 'string' } } });
  if (!values.output) throw Error('Explicit --output required');
  const root = resolve(import.meta.dirname, '..');
  const result = { source: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim(), ...inventory(root) };
  writeFileSync(values.output, JSON.stringify(result, null, 2) + '\n');
  console.log(JSON.stringify({ scannedFiles: result.scannedFiles, transactionCandidates: result.transactions.length, runtimeImports: result.runtimeImports.length, inventoryComplete: false }));
}
