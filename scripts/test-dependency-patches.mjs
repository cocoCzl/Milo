// Run from a clean checkout after npm ci. Negative cases only touch a temporary copy.
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim()
const mode = git('config', '--get', 'core.autocrlf')
assert.equal(mode, process.argv[2])
console.log(git('--version'), 'autocrlf=' + mode, git('rev-parse', 'HEAD'))

const script = 'scripts/apply-dependency-patches.mjs'
const manifest = 'patches/transformer.json'
const { files, version } = JSON.parse(readFileSync(manifest, 'utf8'))
const patch = `patches/@milkdown+transformer+${version}.patch`
const dependency = 'node_modules/@milkdown/transformer/'
const metadata = dependency + 'package.json'
const paths = files.map(({ path }) => dependency + path)
const hashes = (root) =>
  paths.map((path) =>
    createHash('sha256')
      .update(readFileSync(join(root, path)))
      .digest('hex'),
  )

const fixtures = git(
  'ls-files',
  '--',
  '**/__fixtures__/*.md',
  'tests/fixtures/*.md',
  '*.snap',
).split('\n')
for (const path of [patch, ...fixtures]) {
  assert.ok(readFileSync(path).equals(execFileSync('git', ['show', 'HEAD:' + path])), path)
}
execFileSync(process.execPath, [script], { stdio: 'inherit' })
const after = hashes('.')
assert.deepEqual(
  after,
  files.map((file) => file.after),
)
console.log('Verified checkout bytes and repeated application:', after)

const root = mkdtempSync(join(tmpdir(), 'milo-patch-'))
try {
  const copy = (path) => {
    const target = join(root, path)
    mkdirSync(dirname(target), { recursive: true })
    copyFileSync(path, target)
  }
  for (const path of [script, manifest, patch, metadata, ...paths]) copy(path)
  // Recover both real pristine npm files from the just-verified patched pair.
  execFileSync('git', ['-c', 'core.autocrlf=false', 'apply', '--reverse', patch], { cwd: root })
  assert.deepEqual(
    hashes(root),
    files.map((file) => file.before),
  )
  const reject = (label, reason) => {
    const before = hashes(root)
    const result = spawnSync(process.execPath, [script], { cwd: root, encoding: 'utf8' })
    assert.equal(result.status, 1, label)
    assert.match(result.stderr, reason)
    assert.deepEqual(hashes(root), before)
    console.log('Rejected without writing:', label)
  }
  writeFileSync(join(root, metadata), JSON.stringify({ version: '0.0.0' }))
  reject('unknown version', /Review the transformer patch/)
  copy(metadata)
  copy(paths[0])
  reject('mixed before and after', /partial or unknown patch/)
  writeFileSync(join(root, paths[1]), 'unexpected bytes')
  reject('unknown contents', /partial or unknown patch/)
} finally {
  rmSync(root, { recursive: true, force: true })
}
