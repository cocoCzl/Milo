import { ChevronRight, Folder, RefreshCw } from 'lucide-react'
import { useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { directoryBrowseError } from '../file-system/directoryBrowseError'
import type { InterfaceCopy } from '../app/interfaceCopy'
import { FileEntryButton } from './FileEntryButton'
import { IconButton } from './IconButton'
import type { DirectoryRows, DirectoryRow } from './directoryRows'

type Props = {
  model: DirectoryRows
  activeFile: string | null
  onOpenFile: (path: string) => void
  copy: Pick<
    InterfaceCopy['sidebar'],
    | 'currentFolder'
    | 'refreshDirectory'
    | 'retry'
    | 'loadMore'
    | 'loadingFolder'
    | 'emptyDirectory'
    | 'pageExpired'
    | 'entryLimit'
    | 'byteLimit'
  >
  initialScrollTop: number
}
const actionable = (row: DirectoryRow) =>
  row.kind === 'entry' || row.kind === 'error' || row.kind === 'more'
function indexAt(tops: number[], offset: number) {
  let low = 0,
    high = tops.length - 2
  while (low < high) {
    const mid = Math.ceil((low + high) / 2)
    if (tops[mid] <= offset) low = mid
    else high = mid - 1
  }
  return Math.max(0, low)
}

export function WindowedDirectoryTree({
  model,
  activeFile,
  onOpenFile,
  copy,
  initialScrollTop,
}: Props) {
  const rows = useSyncExternalStore(model.subscribe, model.getSnapshot)
  const root = useRef<HTMLDivElement>(null)
  const scroller = useRef<HTMLElement | null>(null)
  const offset = useRef(0)
  const heights = useRef(new Map<string, number>())
  const [baseHeight, setBaseHeight] = useState(33)
  const [measurement, setMeasurement] = useState(0)
  const [viewport, setViewport] = useState({ top: 0, height: 640 })
  const [focusedKey, setFocusedKey] = useState<string | null>(null)
  const [hasFocus, setHasFocus] = useState(false)
  const focusWithin = useRef(false)
  const pendingFocus = useRef<string | null>(null)
  const observer = useRef<ResizeObserver | null>(null)
  const mounted = useRef(new Map<string, HTMLElement>())
  const initialScroll = useRef(initialScrollTop)
  const restored = useRef(false)
  const anchor = useRef<{ key: string | null; delta: number; index: number } | null>(null)
  const previousRows = useRef<DirectoryRow[]>([])
  const indices = useMemo(() => new Map(rows.map((row, i) => [row.key, i])), [rows])
  const tops = useMemo(() => {
    const values = [0]
    for (const row of rows)
      values.push(
        values.at(-1)! +
          (row.kind === 'entry'
            ? baseHeight
            : (heights.current.get(row.key) ?? (row.kind === 'error' ? 96 : baseHeight))),
      )
    return values
    // Auxiliary heights are measured outside React and signalled by this revision.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, baseHeight, measurement])
  const layout = useRef({ rows, tops })
  const rememberAnchor = () => {
    const field = scroller.current
    if (
      !field ||
      !field.clientHeight ||
      !layout.current.rows.length ||
      field.scrollTop < offset.current
    ) {
      anchor.current = null
      return
    }
    const afterTree = field.scrollTop - offset.current - layout.current.tops.at(-1)!
    if (afterTree >= 0) {
      // Recent items share this scroller. Preserve their offset below the tree
      // rather than clamping a footer anchor into the last directory row.
      anchor.current = { key: null, index: layout.current.rows.length, delta: afterTree }
      return
    }
    const index = indexAt(layout.current.tops, field.scrollTop - offset.current)
    anchor.current = {
      key: layout.current.rows[index].key,
      index,
      delta: field.scrollTop - offset.current - layout.current.tops[index],
    }
  }
  const updateViewport = () => {
    const field = scroller.current,
      element = root.current
    if (!field || !element) return
    offset.current =
      element.getBoundingClientRect().top - field.getBoundingClientRect().top + field.scrollTop
    const top = field.scrollTop - offset.current,
      height = field.clientHeight || 640
    setViewport((old) => (old.top === top && old.height === height ? old : { top, height }))
  }
  const focusRow = (index: number) => {
    const row = rows[index],
      field = scroller.current
    if (!row) return
    pendingFocus.current = row.key
    focusWithin.current = true
    setHasFocus(true)
    setFocusedKey(row.key)
    anchor.current = null
    if (field) {
      const top = offset.current + tops[index],
        bottom = offset.current + tops[index + 1]
      if (top < field.scrollTop) field.scrollTop = top
      else if (bottom > field.scrollTop + field.clientHeight)
        field.scrollTop = bottom - field.clientHeight
    }
    updateViewport()
  }
  useLayoutEffect(() => {
    const element = root.current,
      field = element?.closest<HTMLElement>('.file-sidebar__body')
    if (!element || !field) return
    scroller.current = field
    const scroll = () => {
      rememberAnchor()
      updateViewport()
    }
    const outside = (event: FocusEvent) => {
      if (event.target instanceof Node && !element.contains(event.target)) {
        focusWithin.current = false
        setHasFocus(false)
      }
    }
    const measure = (elements: HTMLElement[]) => {
      let changed = false
      for (const row of elements) {
        const key = row.dataset.treeKey,
          kind = row.dataset.treeKind
        const height = row.getBoundingClientRect().height
        if (!key || height <= 0) continue
        if (kind === 'entry') setBaseHeight((old) => (Math.abs(old - height) > 0.5 ? height : old))
        else if (Math.abs((heights.current.get(key) ?? 0) - height) > 0.5) {
          heights.current.set(key, height)
          changed = true
        }
      }
      if (changed) setMeasurement((value) => value + 1)
      updateViewport()
    }
    if (typeof ResizeObserver !== 'undefined') {
      observer.current = new ResizeObserver((entries) =>
        measure(
          entries
            .map((entry) => entry.target)
            .filter(
              (entry): entry is HTMLElement => entry instanceof HTMLElement && entry !== field,
            ),
        ),
      )
      observer.current.observe(field)
      for (const row of mounted.current.values()) observer.current.observe(row)
    }
    measure([...mounted.current.values()])
    field.addEventListener('scroll', scroll, { passive: true })
    element.ownerDocument.addEventListener('focusin', outside)
    updateViewport()
    return () => {
      observer.current?.disconnect()
      observer.current = null
      field.removeEventListener('scroll', scroll)
      element.ownerDocument.removeEventListener('focusin', outside)
    }
  }, [])
  useLayoutEffect(() => {
    const field = scroller.current
    if (!field) return
    if (!restored.current && rows.length) {
      restored.current = true
      field.scrollTop = initialScroll.current
    } else if (anchor.current) {
      const saved = anchor.current
      if (saved.key === null) field.scrollTop = offset.current + tops.at(-1)! + saved.delta
      else {
        let index = indices.get(saved.key)
        if (index === undefined) {
          let old = previousRows.current.find((row) => row.key === saved.key)
          while (old?.parent && index === undefined) {
            index = indices.get(old.parent)
            old = previousRows.current.find((row) => row.key === old?.parent)
          }
        }
        index ??= Math.min(saved.index, rows.length - 1)
        if (index >= 0)
          field.scrollTop =
            offset.current + tops[index] + Math.min(saved.delta, tops[index + 1] - tops[index] - 1)
      }
    }
    if (focusedKey && !indices.has(focusedKey)) {
      let old = previousRows.current.find((row) => row.key === focusedKey)
      let next: string | null = null
      while (old?.parent && !next) {
        if (indices.has(old.parent)) next = old.parent
        old = previousRows.current.find((row) => row.key === old?.parent)
      }
      next ??= rows.find(actionable)?.key ?? null
      setFocusedKey(next)
      if (focusWithin.current) pendingFocus.current = next
    }
    layout.current = { rows, tops }
    previousRows.current = rows
    for (const key of heights.current.keys()) if (!indices.has(key)) heights.current.delete(key)
    updateViewport()
    rememberAnchor()
  }, [rows, tops, indices, focusedKey])
  useLayoutEffect(() => {
    const key =
      pendingFocus.current ??
      (focusWithin.current &&
      root.current?.ownerDocument.activeElement === root.current?.ownerDocument.body
        ? focusedKey
        : null)
    const index = key ? indices.get(key) : undefined
    if (index === undefined) return
    const row = root.current?.querySelector<HTMLElement>(`[data-tree-index="${index}"]`)
    const target = row?.querySelector<HTMLElement>('[data-tree-primary]:not(:disabled)') ?? row
    if (target) {
      target.focus({ preventScroll: true })
      pendingFocus.current = null
    }
  })
  const start = Math.max(0, indexAt(tops, viewport.top) - 8)
  const end = Math.min(rows.length, indexAt(tops, viewport.top + viewport.height) + 10)
  const visible = Array.from({ length: Math.max(0, end - start) }, (_, i) => start + i)
  const focusedIndex = focusedKey ? indices.get(focusedKey) : undefined
  if (hasFocus && focusedIndex !== undefined && !visible.includes(focusedIndex))
    visible.push(focusedIndex)
  visible.sort((a, b) => a - b)
  const tabStop =
    focusedIndex !== undefined && visible.includes(focusedIndex)
      ? focusedIndex
      : visible.find((index) => actionable(rows[index]))
  const navigate = (event: React.KeyboardEvent, index: number) => {
    if (
      event.isDefaultPrevented() ||
      event.nativeEvent.isComposing ||
      event.keyCode === 229 ||
      event.metaKey ||
      event.ctrlKey ||
      event.altKey
    )
      return
    const row = rows[index]
    let target: number | undefined
    if (event.key === 'ArrowRight' && row.kind === 'entry' && row.branch) {
      if (!row.branch.expanded) row.branch.expand(true)
      else if (rows[index + 1]?.parent === row.key) target = index + 1
    } else if (event.key === 'ArrowLeft') {
      if (row.kind === 'entry' && row.branch?.expanded) row.branch.expand(false)
      else if (row.parent) target = indices.get(row.parent)
    } else if (event.key === 'Home') target = rows.findIndex(actionable)
    else if (event.key === 'End') {
      for (let last = rows.length - 1; last >= 0; last--)
        if (actionable(rows[last])) {
          target = last
          break
        }
    } else if (event.key === 'PageDown' || event.key === 'PageUp') {
      const direction = event.key === 'PageDown' ? 1 : -1
      target = Math.min(rows.length - 1, indexAt(tops, tops[index] + direction * viewport.height))
      while (target > 0 && !actionable(rows[target])) target--
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      const direction = event.key === 'ArrowDown' ? 1 : -1
      for (let next = index + direction; next >= 0 && next < rows.length; next += direction)
        if (actionable(rows[next])) {
          target = next
          break
        }
    } else return
    event.preventDefault()
    if (target !== undefined && target >= 0) focusRow(target)
  }
  return (
    <div
      ref={root}
      className="file-sidebar__listing file-sidebar__windowed-tree"
      role="tree"
      aria-label={copy.currentFolder}
      aria-busy={rows.some((row) => row.kind === 'loading')}
      data-row-count={rows.length}
      style={{ position: 'relative', height: tops.at(-1), overflowAnchor: 'none' }}
    >
      {visible.map((index) => {
        const row = rows[index]
        const node = row.kind === 'entry' ? row.node : null
        const controls = { 'data-tree-primary': true, tabIndex: index === tabStop ? 0 : -1 }
        return (
          <div
            key={row.key}
            ref={(element) => {
              const previous = mounted.current.get(row.key)
              if (previous) observer.current?.unobserve(previous)
              if (element) {
                mounted.current.set(row.key, element)
                observer.current?.observe(element)
              } else mounted.current.delete(row.key)
            }}
            data-tree-key={row.key.replaceAll('\0', '|')}
            data-tree-kind={row.kind}
            data-tree-index={index}
            role="treeitem"
            aria-label={
              node?.name ??
              (row.kind === 'error'
                ? `${directoryBrowseError(row.text, copy)} — ${copy.retry}`
                : row.kind === 'more'
                  ? copy.loadMore
                  : row.kind === 'loading'
                    ? copy.loadingFolder
                    : copy.emptyDirectory)
            }
            aria-level={row.depth + 1}
            aria-posinset={row.position}
            aria-setsize={row.size}
            aria-disabled={row.kind === 'more' ? row.disabled : undefined}
            aria-expanded={
              row.kind === 'entry' && node?.isDirectory
                ? (row.branch?.expanded ?? false)
                : undefined
            }
            tabIndex={-1}
            style={{ position: 'absolute', top: tops[index], left: 0, right: 0, paddingBottom: 1 }}
            onFocusCapture={() => {
              focusWithin.current = true
              setHasFocus(true)
              setFocusedKey(row.key)
            }}
            onKeyDown={(event) => navigate(event, index)}
          >
            {row.kind === 'entry' ? (
              row.node.isDirectory ? (
                <div className="file-sidebar__directory-row">
                  <button
                    {...controls}
                    className="file-sidebar__directory-toggle"
                    aria-expanded={row.branch?.expanded ?? false}
                    title={row.node.path}
                    type="button"
                    style={{ paddingLeft: 7 + row.depth * 16 }}
                    onClick={() => row.branch?.expand(!row.branch.expanded)}
                  >
                    <ChevronRight
                      className="file-sidebar__chevron"
                      aria-hidden="true"
                      size={13}
                      strokeWidth={1.8}
                    />
                    <Folder aria-hidden="true" size={15} strokeWidth={1.6} />
                    <span>{row.node.name}</span>
                  </button>
                  <IconButton
                    className="file-sidebar__directory-refresh"
                    tabIndex={index === tabStop ? 0 : -1}
                    label={copy.refreshDirectory(row.node.name)}
                    title={`${copy.refreshDirectory(row.node.name)} — ${row.node.path}`}
                    onClick={() => row.branch?.refresh()}
                  >
                    <RefreshCw aria-hidden="true" size={14} />
                  </IconButton>
                </div>
              ) : (
                <FileEntryButton
                  {...controls}
                  node={row.node}
                  activeFile={activeFile}
                  depth={row.depth}
                  onOpenFile={onOpenFile}
                />
              )
            ) : row.kind === 'error' ? (
              <div className="file-sidebar__load-error" role="alert">
                <span>{directoryBrowseError(row.text, copy)}</span>
                <button
                  {...controls}
                  className="action-button"
                  type="button"
                  onClick={() => row.action()}
                >
                  {copy.retry}
                </button>
              </div>
            ) : row.kind === 'more' ? (
              <button
                {...controls}
                className="file-sidebar__load-more action-button"
                type="button"
                disabled={row.disabled}
                onClick={() => row.action()}
              >
                {copy.loadMore}
              </button>
            ) : (
              <p
                className="file-sidebar__empty-note"
                role={row.kind === 'loading' ? 'status' : undefined}
              >
                {row.kind === 'loading' ? copy.loadingFolder : copy.emptyDirectory}
              </p>
            )}
          </div>
        )
      })}
    </div>
  )
}
