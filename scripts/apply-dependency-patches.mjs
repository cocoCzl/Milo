// Fail closed on dependency drift. No network or package-manager subprocesses.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'

const root = fileURLToPath(new URL('../', import.meta.url))
const dependency = resolve(root, 'node_modules/@milkdown/transformer')
const manifest = JSON.parse(readFileSync(resolve(root, 'patches/transformer.json'), 'utf8'))
const installed = JSON.parse(readFileSync(resolve(dependency, 'package.json'), 'utf8'))
assert.equal(
  installed.version,
  manifest.version,
  'Review the transformer patch before changing versions',
)
const hash = (path) =>
  createHash('sha256')
    .update(readFileSync(resolve(dependency, path)))
    .digest('hex')
const states = manifest.files.map((file) => ({ file, hash: hash(file.path) }))
if (!states.every(({ file, hash }) => hash === file.after)) {
  assert(
    states.every(({ file, hash }) => hash === file.before),
    'Unexpected transformer contents; refusing a partial or unknown patch',
  )
  const patch = resolve(root, 'patches/@milkdown+transformer+7.22.1.patch')
  // git apply can convert even untracked npm files on write. Keep the upstream bytes.
  const apply = (...args) =>
    execFileSync('git', ['-c', 'core.autocrlf=false', 'apply', ...args, patch], {
      cwd: root,
      stdio: 'inherit',
    })
  apply('--check')
  apply()
}
for (const file of manifest.files)
  assert.equal(hash(file.path), file.after, `Patched hash mismatch: ${file.path}`)
console.log(`Applied/verified @milkdown/transformer ${installed.version} matcher traversal patch`)
