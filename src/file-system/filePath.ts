// Filesystem strings are literal names. URI references are decoded exactly once,
// after URL resolution. Neither API is a substitute for native canonicalization.
type FilePath = {
  kind: 'posix' | 'drive' | 'unc'
  root: string[]
  parts: string[]
  extended: boolean
}

function parsePath(path: string): FilePath | null {
  if (hasControl(path)) return null
  let value = path
  const extended = value.startsWith('\\\\?\\')
  if (extended) {
    value = value.slice(4)
    if (value.includes('/')) return null // Verbatim paths do not translate slashes.
    if (/^UNC\\/i.test(value)) value = '\\\\' + value.slice(4)
  }
  const drive = /^([a-z]):[\\/]/i.exec(value)
  if (drive)
    return {
      kind: 'drive',
      root: [drive[1].toUpperCase() + ':'],
      parts: value.slice(3).split(/[\\/]/).filter(Boolean),
      extended,
    }
  if (value.startsWith('\\\\')) {
    const [server, share, ...parts] = value.slice(2).split(/[\\/]/).filter(Boolean)
    if (!server || !share || server === '.' || server === '?') return null
    return { kind: 'unc', root: [server, share], parts, extended }
  }
  if (!extended && value.startsWith('/'))
    return { kind: 'posix', root: [], parts: value.slice(1).split('/').filter(Boolean), extended }
  return null
}

function formatPath(path: FilePath): string {
  if (path.kind === 'posix') return '/' + path.parts.join('/')
  const prefix = path.extended ? (path.kind === 'unc' ? '\\\\?\\UNC\\' : '\\\\?\\') : ''
  const root =
    path.kind === 'unc' ? (path.extended ? '' : '\\\\') + path.root.join('\\') : path.root[0]
  return prefix + root + '\\' + path.parts.join('\\')
}

function ordinaryWindowsNames(path: FilePath): boolean {
  return (
    [...path.root.slice(path.kind === 'unc' ? 0 : 1), ...path.parts].every(
      (part) => part !== '.' && part !== '..' && !/[. ]$/.test(part) && !/[<>:"|?*]/.test(part),
    ) &&
    // UNC server/share names are not DOS device components.
    path.parts.every((part) => !isDOSDeviceName(part))
  )
}

function isDOSDeviceName(part: string): boolean {
  const stem = part.split('.')[0].replace(/ +$/, '')
  return /^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])$/i.test(stem)
}

function localFilePath(path: FilePath): string | null {
  // Ordinary Win32 names such as CON.md still address devices, even with an
  // extension. Verbatim namespaces and POSIX filenames have different semantics.
  if (path.kind !== 'posix' && !path.extended && path.parts.some(isDOSDeviceName)) return null
  return formatPath(path)
}

export function isAbsoluteFilePath(path: string): boolean {
  return parsePath(path) !== null
}

export function fileName(path: string): string {
  const parsed = parsePath(path)
  if (parsed) return parsed.parts.at(-1) ?? parsed.root.at(-1) ?? '/'
  // Only relative Windows spellings use backslashes here. An absolute POSIX
  // name can legitimately contain a literal backslash, handled above.
  return (
    path
      .replace(/^[a-z]:/i, '')
      .split(/[\\/]/)
      .filter(Boolean)
      .at(-1) ?? path
  )
}

export function parentPath(path: string): string | null {
  const parsed = parsePath(path)
  if (!parsed) return null
  return formatPath({ ...parsed, parts: parsed.parts.slice(0, -1) })
}

// Display only. Keep drive/share names available to distinguish otherwise
// identical paths, and preserve literal backslashes in POSIX directory names.
export function parentDirectoryNames(path: string): string[] {
  const parsed = parsePath(path)
  if (!parsed) return []
  const names = [...parsed.root, ...parsed.parts.slice(0, -1)]
  return names.length ? names : ['/']
}

// Identity keys preserve component case on every OS, including Windows
// case-sensitive directories. Only equivalent separator/ordinary namespace
// spellings are coalesced; special verbatim names retain their namespace.
export function filePathKey(path: string): string {
  const parsed = parsePath(path)
  if (!parsed) return `literal:${path}`
  return `${parsed.kind}:${formatPath({
    ...parsed,
    extended: parsed.extended && !ordinaryWindowsNames(parsed),
  })}`
}

export function relativeFilePath(root: string, path: string): string | null {
  const base = parsePath(root)
  const target = parsePath(path)
  if (!base || !target || base.kind !== target.kind) return null
  // Canonical directory listings contain no dot components. Do not claim
  // containment for unresolved paths, especially across symbolic links.
  if ([...base.parts, ...target.parts].some((part) => part === '.' || part === '..')) return null
  if (
    filePathKey(formatPath({ ...base, parts: [] })) !==
    filePathKey(formatPath({ ...target, parts: [] }))
  )
    return null
  if (
    base.extended !== target.extended &&
    (!ordinaryWindowsNames(base) || !ordinaryWindowsNames(target))
  )
    return null
  if (!base.parts.every((part, index) => part === target.parts[index])) return null
  if (target.parts.length <= base.parts.length) return null
  return target.parts.slice(base.parts.length).join('/')
}

// Watch events invalidate disk snapshots, not document identities. In the
// absence of native per-directory case metadata, a Windows case variant wakes
// every possible subscriber. A case-sensitive A.md/a.md pair stays distinct;
// an extra read is preferable to silently missing an insensitive notification.
export function watchEventMayAffect(eventPath: string, watchedPath: string): boolean {
  const event = filePathKey(eventPath)
  const watched = filePathKey(watchedPath)
  if (event === watched) return true
  const parsedEvent = parsePath(eventPath)
  const parsedWatched = parsePath(watchedPath)
  return Boolean(
    parsedEvent &&
    parsedWatched &&
    parsedEvent.kind !== 'posix' &&
    parsedEvent.kind === parsedWatched.kind &&
    event.toUpperCase() === watched.toUpperCase(),
  )
}

export function filePathToURL(path: string): string | null {
  const parsed = parsePath(path)
  if (!parsed) return null
  if (localFilePath(parsed) === null) return null
  // URL's dot-segment normalization cannot represent literal verbatim dots.
  if (parsed.extended && parsed.parts.some((part) => part === '.' || part === '..')) return null
  try {
    const encoded = parsed.parts.map(encodeURIComponent).join('/')
    if (parsed.kind === 'posix') return new URL('file:///' + encoded).href
    if (parsed.kind === 'drive') return new URL(`file:///${parsed.root[0]}/${encoded}`).href
    const host = new URL(`file://${parsed.root[0]}/`)
    if (!host.hostname || host.username || host.password || host.port) return null
    return new URL(`${encodeURIComponent(parsed.root[1])}/${encoded}`, host).href
  } catch {
    return null
  }
}

function decodeSegments(url: URL, windows: boolean): string[] | null {
  try {
    const parts = url.pathname.slice(1).split('/').filter(Boolean).map(decodeURIComponent)
    if (
      parts.some(
        (part) => hasControl(part) || part.includes('/') || (windows && /[\\<>"|?*]/.test(part)),
      )
    )
      return null
    return parts
  } catch {
    return null
  }
}

export function fileURLToPath(value: string | URL, contextPath?: string | null): string | null {
  try {
    const url = new URL(value)
    if (url.protocol !== 'file:' || url.search || url.hash) return null
    const context = contextPath ? parsePath(contextPath) : null
    const windows = context
      ? context.kind !== 'posix'
      : Boolean(url.hostname || /^\/[a-z]:\//i.test(url.pathname))
    const parts = decodeSegments(url, windows)
    if (!parts) return null
    if (url.hostname) {
      if (context?.kind === 'posix' || !parts.length) return null
      const contextURL = context?.kind === 'unc' ? filePathToURL(contextPath!) : null
      const server =
        contextURL && new URL(contextURL).hostname === url.hostname
          ? context!.root[0]
          : url.hostname
      return localFilePath({
        kind: 'unc',
        root: [server, parts[0]],
        parts: parts.slice(1),
        extended: context?.extended ?? false,
      })
    }
    if (windows) {
      if (!/^[a-z]:$/i.test(parts[0] ?? '') || parts.slice(1).some((part) => part.includes(':')))
        return null
      return localFilePath({
        kind: 'drive',
        root: [parts[0].toUpperCase()],
        parts: parts.slice(1),
        extended: context?.extended ?? false,
      })
    }
    return formatPath({ kind: 'posix', root: [], parts, extended: false })
  } catch {
    return null
  }
}

export type LocalFileReference = { path: string; hash: string; anchor: string }

export function resolveLocalFileReference(
  reference: string,
  documentPath: string | null,
  options: { allowFileURL?: boolean; allowWindowsPath?: boolean } = {},
): LocalFileReference | null {
  if (!reference || hasControl(reference)) return null
  try {
    const native = parsePath(reference)
    if (options.allowWindowsPath && native && native.kind !== 'posix') {
      const path = localFilePath(native)
      return path === null ? null : { path, hash: '', anchor: '' }
    }
    const scheme = /^[a-z][\w+.-]*:/i.test(reference)
    if (scheme && !(options.allowFileURL && /^file:/i.test(reference))) return null
    if (!scheme && /^[\\/]{2}/.test(reference)) return null
    const base = documentPath ? parsePath(documentPath) : null
    if (documentPath && !base) return null
    if (!base && !scheme && !reference.startsWith('/')) return null
    // A UNC share is a filesystem root. Use URL's drive-root resolution on a
    // virtual drive so ../ cannot accidentally select another network share.
    const baseURL =
      base?.kind === 'unc'
        ? `file:///M:/${base.parts.map(encodeURIComponent).join('/')}`
        : documentPath
          ? filePathToURL(documentPath)
          : 'file:///document.md'
    if (!baseURL) return null
    const url = new URL(reference, baseURL)
    if (url.protocol !== 'file:' || url.search) return null
    const hash = url.hash
    const anchor = decodeURIComponent(hash.slice(1))
    if (hasControl(anchor)) return null
    url.hash = ''
    let path: string | null
    if (base?.kind === 'unc' && !scheme) {
      const parts = decodeSegments(url, true)
      if (
        url.hostname ||
        !parts ||
        parts[0] !== 'M:' ||
        parts.slice(1).some((part) => part.includes(':'))
      )
        return null
      path = localFilePath({ ...base, parts: parts.slice(1) })
    } else {
      if (!scheme && url.hostname) return null
      path = fileURLToPath(url, documentPath)
    }
    return path === null ? null : { path, hash, anchor }
  } catch {
    return null
  }
}

export function hasControl(value: string): boolean {
  return [...value].some((char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127)
}
