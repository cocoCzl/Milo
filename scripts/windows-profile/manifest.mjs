import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'

// Exact bytes of the complete 9d4930f workload, including the final LF.
export async function verifyManifest(path) {
  const hash = createHash('sha256')
    .update(await readFile(path))
    .digest('hex')
  assert.equal(
    hash,
    '56daf8fd96f3b56727ab6cc74d7f69c36298ec68cda83005710a8737e73e9219',
    'Unexpected Windows profile manifest',
  )
  return hash
}
