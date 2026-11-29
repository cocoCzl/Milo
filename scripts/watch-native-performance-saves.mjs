// External disk observations for two explicit synthetic fixtures. No WebView
// instrumentation, injected input, serializer replacement or GC interaction.
import { watch } from 'node:fs'
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { createHash } from 'node:crypto'
const output = resolve(process.argv[2] ?? '')
if (!process.argv[2]) throw new Error('Usage: OUTPUT_DIRECTORY')
await mkdir(output, { recursive: true })
const directory = '/private/tmp/milo-stage2-performance'
const events = []
let chain = Promise.resolve()
const seen = new Map()
const observer = watch(directory, (_event, name) => {
  if (!['structured.md', 'long-line.md'].includes(String(name))) return
  const noticedEpochMs = Date.now()
  chain = chain
    .then(async () => {
      try {
        const text = await readFile(`${directory}/${name}`, 'utf8')
        const sha256 = createHash('sha256').update(text).digest('hex')
        if (seen.get(name) === sha256) return
        seen.set(name, sha256)
        events.push({
          name,
          noticedEpochMs,
          readCompleteEpochMs: Date.now(),
          bytes: Buffer.byteLength(text),
          sha256,
          markerPresent: text.includes('zStageTwoz'),
          prefix: name === 'long-line.md' ? text.slice(0, 40) : undefined,
        })
        await writeFile(
          `${output}/disk-events.json`,
          JSON.stringify(
            {
              note: 'fs.watch notice after a native write; not fsync completion or isolated serialization timing',
              events,
            },
            null,
            2,
          ),
        )
      } catch (error) {
        if (error.code !== 'ENOENT') throw error
      }
    })
    .catch((error) => {
      console.error(error)
      process.exitCode = 1
    })
})
const stop = () => {
  observer.close()
}
process.on('SIGTERM', stop)
process.on('SIGINT', stop)
