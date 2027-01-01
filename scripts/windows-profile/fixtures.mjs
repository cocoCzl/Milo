// Never touch the macOS session-preparation script or any installed settings.
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { samples } from '../performanceSamples.mjs'
import { verifyManifest } from './manifest.mjs'

const [, , root, manifest] = process.argv
if (!root || !manifest) throw new Error('Expected a fresh fixture directory and manifest path')
await mkdir(root)
const files = []
async function emit(name, data) {
  await writeFile(join(root, name), data, { flag: 'wx' })
  files.push({
    name,
    bytes: Buffer.byteLength(data),
    sha256: createHash('sha256').update(data).digest('hex'),
  })
}
for (let i = 1; i <= 20; i++) {
  const name = 'note-' + String(i).padStart(2, '0')
  await emit(name + '.md', '# ' + name + '\n\n' + samples['plain-100kb'])
}
await emit('large.md', '# large\n\n' + samples['plain-1mb'])
await emit('long.md', '# long\n\n' + samples['long-code'])
const code = 'const token = (a, b) => a + 3 * b; // highlight\n'.repeat(120)
for (const language of ['', 'javascript']) {
  const block = '```' + language + '\n' + code + '```\n\n'
  await emit((language || 'untyped') + '.md', '# Code\n\n' + block.repeat(6))
}
// Frozen from 9d4930f:src-tauri/icons/icon.png, independent of future branding.
const png = await readFile(new URL('./sample.png', import.meta.url))
const table = '| Area | Status |\n| --- | --- |\n| Local | 42 |\n\n'
const images = []
for (let i = 0; i < 8; i++) {
  // Distinct local URLs, identical known pixels. Do not infer eight decoded buffers.
  await emit('local-' + i + '.png', png)
  images.push('![MiloPicture' + i + '](local-' + i + '.png)\n\n')
}
const diagram = '\nflowchart LR\n  A[StartNode] --> B[EndNode]\n```\n\n'
const mix = (lang, pictures) =>
  '# Mixed\n\n```' + lang + diagram + table + (pictures ? images.join('') : '')
await emit('tables.md', mix('', false))
await emit('pictures.md', mix('', true))
await emit('mixed.md', mix('mermaid', true))
await emit('save.md', 'SAVE_ORIGINAL')
await writeFile(manifest, JSON.stringify(files, null, 2) + '\n', { flag: 'wx' })
await verifyManifest(manifest)
