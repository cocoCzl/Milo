import { documentName } from '../app/documentPresentation'
import { fileName, parentDirectoryNames } from '../file-system/filePath'

// Compare only the bounded recent history, including records below the cards.
// A folder name normally suffices. Add just enough ancestors for each collision.
export function recentFileLabels(paths: string[]) {
  const files = paths.map((path) => {
    const filename = fileName(path)
    return { path, filename, name: documentName(filename), parents: parentDirectoryNames(path) }
  })
  return files.map(({ path, filename, name, parents }) => {
    let depth = 1
    let title = name
    for (const other of files) {
      if (other.path === path || other.name !== name) continue
      title = filename
      if (other.filename !== filename) continue
      let common = 0
      while (common < parents.length && parents.at(-1 - common) === other.parents.at(-1 - common))
        common++
      depth = Math.max(depth, common + 1)
    }
    return { path, title, location: parents.slice(-depth).join(' / ') }
  })
}
