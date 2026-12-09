import { Channel, isTauri, Resource, invoke } from '@tauri-apps/api/core'
import { filePathKey, parentPath, watchEventMayAffect } from './filePath'

type NativeWatchEvent = {
  paths: string[]
}

type StopWatching = () => Promise<void>

type Subscription = { path: string; onChange: () => void }
type DirectoryWatch = { subscriptions: Set<Subscription>; ready: Promise<Resource> }
const directories = new Map<string, DirectoryWatch>()

export function watchResourceCounts() {
  return {
    directories: directories.size,
    subscriptions: [...directories.values()].reduce(
      (total, watch) => total + watch.subscriptions.size,
      0,
    ),
  }
}

export async function watchMarkdownFile(path: string, onChange: () => void): Promise<StopWatching> {
  if (!isTauri()) {
    return async () => undefined
  }

  // Native reads/saves return canonical absolute paths. The already-authorized
  // parent is non-recursively watched, with per-file invalidation in this process
  // (Windows case variants may conservatively wake more than one subscriber).
  // One notify debouncer/FSEvents resource per directory instead of per tab.
  const directory = parentPath(path)
  if (!directory) throw new Error('File watching requires an absolute filesystem path.')
  const key = filePathKey(directory)
  let watch = directories.get(key)
  if (!watch) {
    const subscriptions = new Set<Subscription>()
    const eventChannel = new Channel<NativeWatchEvent>((event) => {
      for (const entry of [...subscriptions]) {
        if (
          event.paths.some(
            (path) => watchEventMayAffect(path, entry.path) || watchEventMayAffect(path, directory),
          )
        )
          entry.onChange()
      }
    })
    const ready = invoke<number>('plugin:fs|watch', {
      paths: [directory],
      options: { delayMs: 120, recursive: false },
      onEvent: eventChannel,
    }).then((rid) => new Resource(rid))
    watch = { subscriptions, ready }
    directories.set(key, watch)
  }
  const owned = watch
  const subscription = { path, onChange }
  owned.subscriptions.add(subscription)
  let watcher: Resource
  try {
    watcher = await owned.ready
  } catch (reason) {
    owned.subscriptions.delete(subscription)
    if (directories.get(key) === owned) directories.delete(key)
    throw reason
  }
  let stopped = false
  return async () => {
    if (stopped) return
    stopped = true
    owned.subscriptions.delete(subscription)
    if (!owned.subscriptions.size) {
      if (directories.get(key) === owned) directories.delete(key)
      await watcher.close()
    }
  }
}
