// Exercise both CLI gates with disposable inputs. Never overwrite a real icon.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

// Stay below the checkout so the copied generator resolves the installed packages.
const root = mkdtempSync(join(import.meta.dirname, '.check-'))
const profile = join(root, 'scripts/windows-profile')
const manifest = join(root, 'fixtures.json')
const sha = (path) => createHash('sha256').update(readFileSync(path)).digest('hex')
const run = (script, ...args) =>
  spawnSync(process.execPath, [join(profile, script), ...args], { cwd: root, encoding: 'utf8' })
function rejects(result) {
  assert.equal(result.status, 1)
  assert.match(result.stderr, /Unexpected Windows profile manifest/)
}
try {
  mkdirSync(profile, { recursive: true })
  mkdirSync(join(root, 'src-tauri/icons'), { recursive: true })
  writeFileSync(join(root, 'src-tauri/icons/icon.png'), 'replacement application icon')
  for (const name of [
    '../performanceSamples.mjs',
    'fixtures.mjs',
    'manifest.mjs',
    'summary.mjs',
    'sample.png',
  ])
    copyFileSync(join(import.meta.dirname, name), join(profile, name))

  const documents = join(root, 'documents')
  const result = run('fixtures.mjs', documents, manifest)
  assert.equal(result.status, 0, result.stderr)
  assert.equal(sha(manifest), '56daf8fd96f3b56727ab6cc74d7f69c36298ec68cda83005710a8737e73e9219')
  for (const { name, sha256 } of JSON.parse(readFileSync(manifest, 'utf8')))
    assert.equal(sha(join(documents, name)), sha256, name)

  writeFileSync(join(profile, 'sample.png'), 'changed fixture')
  rejects(run('fixtures.mjs', join(root, 'bad'), join(root, 'bad.json')))
  writeFileSync(
    join(root, 'report.json'),
    JSON.stringify({ complete: true, collectorOk: true, features: '[]' }),
  )
  writeFileSync(manifest, '[]\n')
  rejects(run('summary.mjs', root))
  console.log(
    'Verified icon independence, historical manifest, file hashes and both rejection paths',
  )
} finally {
  rmSync(root, { recursive: true, force: true })
}
