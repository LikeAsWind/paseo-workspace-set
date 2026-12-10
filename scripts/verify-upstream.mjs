import fs from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'vendor/superagent-source.json'), 'utf8'));
const hash = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
for (const [file, expected] of Object.entries(manifest.files)) {
  if (hash(path.join(root, 'vendor/dsh-superagent', file)) !== expected) throw new Error('Changed upstream snapshot: ' + file);
}
for (const [file, expected] of Object.entries(manifest.unchangedRuntime)) {
  const original = manifest.files['src/' + file];
  if (expected !== original || hash(path.join(root, 'server/superagent', file)) !== original) throw new Error('Changed upstream runtime: ' + file);
}
console.log('Verified ' + Object.keys(manifest.files).length + ' upstream files and ' + Object.keys(manifest.unchangedRuntime).length + ' unchanged runtime files at ' + manifest.commit);
