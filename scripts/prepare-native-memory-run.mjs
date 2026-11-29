// Prepare only the disposable stage2 namespace. Never reads real Milo settings.
import { readFile, writeFile, mkdir, access } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { homedir } from 'node:os'
import { resolve } from 'node:path'
import { samples } from './performanceSamples.mjs'

const [reviewPath, run] = process.argv.slice(2)
const match = /^(baseline|optimized)-(restore|visit|edit|tools)-(1|5|20)-r[123]$/.exec(run ?? '')
if (!reviewPath || !match) throw new Error('Usage: REVIEW_DIRECTORY BUILD-SCENARIO-COUNT-r[123]')
const root = resolve(reviewPath)
const count = Number(match[3])
const output = `${root}/runs/${run}`
try {
  await access(output)
  throw new Error(`Refusing to overwrite evidence: ${output}`)
} catch (error) {
  if (error.code !== 'ENOENT') throw error
}
const processList = execFileSync('ps', ['-axo', 'comm='], { encoding: 'utf8' })
if (processList.includes('/private/tmp/Milo-stage2-'))
  throw new Error('Stop the previous isolated native run before preparing files')
const directory = `${homedir()}/Library/Application Support/io.github.milo.audit.stage2`
await mkdir(directory, { recursive: true })
const fixtures = '/private/tmp/milo-stage2-fixtures'
await mkdir(`${fixtures}/assets`, { recursive: true })
const manifest = []
for (let i = 1; i <= 20; i++) {
  const path = `${fixtures}/note-${String(i).padStart(2, '0')}.md`
  const text = `# Note ${i}\n\n![pixel](assets/pixel.png)\n\n\`\`\`ts\nconst value = ${i}\n\`\`\`\n\n| A | B |\n| --- | --- |\n| 1 | 2 |\n\n${samples['plain-1mb']}`
  await writeFile(path, text)
  manifest.push({
    path,
    bytes: Buffer.byteLength(text),
    sha256: createHash('sha256').update(text).digest('hex'),
  })
}
const image = Buffer.from(
  // Deterministic 128x96 RGBA PNG: visibly targetable in native image tests.
  'iVBORw0KGgoAAAANSUhEUgAAAIAAAABgCAYAAADVenpJAAAA40lEQVR4nO3SIQEAIBDAwI9HDrLQG2IgduL8xGbtc+ma3wEYAANgAAyAATAABsAAGAADYAAMgAEwAAbAABgAA2AADIABMAAGwAAYAANgAAyAATAABsAAGAADYAAMgAEwAAbAABgAA2CAOAPEGSDOAHEGiDNAnAHiDBBngDgDxBkgzgBxBogzQJwB4gwQZ4A4A8QZIM4AcQaIM0CcAeIMEGeAOAPEGSDOAHEGiDNAnAHiDBBngDgDxBkgzgBxBogzQJwB4gwQZ4A4A8QZIM4AcQaIM0CcAeIMEGeAOAPEGSDOAHEP02V2GWrbu+YAAAAASUVORK5CYII=',
  'base64',
)
await writeFile(`${fixtures}/assets/pixel.png`, image)
const paths = manifest.slice(0, count).map((x) => x.path)
const settings = {
  settingsVersion: 5,
  locale: 'en',
  appearance: 'light',
  interfaceZoom: 100,
  documentZoom: 100,
  sidebarVisible: false,
  currentFolder: fixtures,
  sidebarWidth: 224,
  startupSession: { activeDocumentPath: paths[0], openDocumentPaths: paths },
  recentFiles: [],
  recentFolders: [],
}
await mkdir(output, { recursive: true })
await writeFile(`${output}/settings-start.json`, JSON.stringify(settings, null, 2))
await writeFile(`${output}/fixtures.json`, JSON.stringify(manifest, null, 2))
await writeFile(
  `${output}/image-fixture.json`,
  JSON.stringify(
    {
      name: 'assets/pixel.png',
      width: 128,
      height: 96,
      bytes: image.length,
      sha256: createHash('sha256').update(image).digest('hex'),
    },
    null,
    2,
  ),
)
// Keep exact fixture bytes with every protocol generation, independently of /tmp.
await mkdir(`${root}/fixtures/assets`, { recursive: true })
for (const item of manifest)
  await writeFile(`${root}/fixtures/${item.path.split('/').at(-1)}`, await readFile(item.path))
await writeFile(`${root}/fixtures/assets/pixel.png`, image)
await writeFile(`${directory}/settings.json`, JSON.stringify(settings))
await writeFile(
  `${root}/current-run.json`,
  JSON.stringify({ run, count, output, app: `/private/tmp/Milo-stage2-${match[1]}.app` }, null, 2),
)
await writeFile(
  `${output}/phase.json`,
  JSON.stringify({ name: 'open', plannedScenario: match[2], at: new Date().toISOString() }),
)
console.log(output)
