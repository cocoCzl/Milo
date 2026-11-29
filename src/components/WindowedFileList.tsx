import { FileText } from 'lucide-react'
import { useLayoutEffect, useMemo, useRef, useState, type ButtonHTMLAttributes } from 'react'
import type { MarkdownTreeNode } from '../file-system/nativeMarkdownFile'

type FileProps = {
  node: MarkdownTreeNode
  activeFile: string | null
  depth: number
  onOpenFile: (path: string) => void
} & Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'onClick'>

export function FileEntryButton({ node, activeFile, depth, onOpenFile, ...props }: FileProps) {
  return (
    <button
      aria-current={node.path === activeFile ? 'page' : undefined}
      className="file-sidebar__file"
      title={node.path}
      type="button"
      style={{ paddingLeft: 25 + depth * 16 }}
      onClick={() => onOpenFile(node.path)}
      {...props}
    >
      <FileText aria-hidden="true" size={15} strokeWidth={1.6} />
      <span>{node.name}</span>
    </button>
  )
}

// Only flat file listings use fixed-height rows. Expanded/mixed directory trees
// keep their existing recursive layout, pagination snapshots and error handling.
export function WindowedFileList({
  nodes,
  activeFile,
  depth,
  onOpenFile,
}: Omit<FileProps, 'node'> & { nodes: MarkdownTreeNode[] }) {
  const rootRef = useRef<HTMLDivElement>(null)
  const measureRef = useRef<(() => void) | null>(null)
  const [window, setWindow] = useState({ start: 0, end: 40, height: 32 })
  const [focusedPath, setFocusedPath] = useState(activeFile ?? nodes[0]?.path)
  const [hasFocus, setHasFocus] = useState(false)
  const pendingFocus = useRef<number | null>(null)
  const geometry = useRef<{ scroller: HTMLElement; offset: number; height: number } | null>(null)
  const indices = useMemo(() => new Map(nodes.map((node, index) => [node.path, index])), [nodes])
  const focusedIndex = indices.get(focusedPath ?? '') ?? 0
  useLayoutEffect(() => {
    const root = rootRef.current
    const scroller = root?.closest<HTMLElement>('.file-sidebar__body')
    if (!root || !scroller) return
    const update = () => {
      const height = root.querySelector('button')?.getBoundingClientRect().height || 32
      const offset =
        root.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop
      geometry.current = { scroller, offset, height }
      const start = Math.max(
        0,
        Math.min(nodes.length - 1, Math.floor((scroller.scrollTop - offset) / height) - 8),
      )
      const end = Math.min(
        nodes.length,
        start + Math.max(24, Math.ceil(scroller.clientHeight / height) + 16),
      )
      setWindow((previous) =>
        previous.start === start && previous.end === end && previous.height === height
          ? previous
          : { start, end, height },
      )
    }
    measureRef.current = update
    update()
    scroller.addEventListener('scroll', update, { passive: true })
    const resize = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(update)
    resize?.observe(scroller)
    const row = root.querySelector('button')
    if (row) resize?.observe(row)
    return () => {
      measureRef.current = null
      scroller.removeEventListener('scroll', update)
      resize?.disconnect()
    }
  }, [nodes.length])
  useLayoutEffect(() => {
    measureRef.current?.()
  })
  useLayoutEffect(() => {
    if (pendingFocus.current === null) return
    const button = rootRef.current?.querySelector<HTMLButtonElement>(
      `[data-file-index="${pendingFocus.current}"] button`,
    )
    if (button) {
      button.focus({ preventScroll: true })
      pendingFocus.current = null
    }
  })
  const focusRow = (index: number) => {
    const next = Math.max(0, Math.min(nodes.length - 1, index))
    pendingFocus.current = next
    setFocusedPath(nodes[next].path)
    const measured = geometry.current
    if (measured) {
      const top = measured.offset + next * measured.height
      if (top < measured.scroller.scrollTop) measured.scroller.scrollTop = top
      else if (top + measured.height > measured.scroller.scrollTop + measured.scroller.clientHeight)
        measured.scroller.scrollTop = top + measured.height - measured.scroller.clientHeight
    }
    setWindow((previous) => ({
      ...previous,
      start: Math.max(0, next - 8),
      end: Math.min(nodes.length, next + 32),
    }))
  }
  const visible = Array.from(
    { length: Math.max(0, window.end - window.start) },
    (_, index) => index + window.start,
  )
  // A focused row survives pointer scrolling outside the window, so focus never
  // drops to body when virtual rows disappear. There is only one tab stop.
  if (hasFocus && !visible.includes(focusedIndex)) visible.push(focusedIndex)
  const tabStop = visible.includes(focusedIndex) ? focusedIndex : window.start
  return (
    <div
      ref={rootRef}
      className="file-sidebar__windowed-files"
      role="list"
      style={{ position: 'relative', height: nodes.length * window.height }}
      onBlurCapture={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setHasFocus(false)
      }}
    >
      {visible.map((index) =>
        nodes[index] ? (
          <div
            key={nodes[index].path}
            role="listitem"
            aria-posinset={index + 1}
            aria-setsize={nodes.length}
            data-file-index={index}
            style={{
              position: 'absolute',
              top: index * window.height,
              left: 0,
              right: 0,
              height: window.height,
            }}
          >
            <FileEntryButton
              node={nodes[index]}
              activeFile={activeFile}
              depth={depth}
              onOpenFile={onOpenFile}
              tabIndex={index === tabStop ? 0 : -1}
              onFocus={() => {
                setFocusedPath(nodes[index].path)
                setHasFocus(true)
              }}
              onKeyDown={(event) => {
                if (
                  event.isDefaultPrevented() ||
                  event.nativeEvent.isComposing ||
                  event.metaKey ||
                  event.ctrlKey ||
                  event.altKey
                )
                  return
                const page = Math.max(
                  1,
                  Math.floor((geometry.current?.scroller.clientHeight ?? 320) / window.height),
                )
                const target =
                  event.key === 'ArrowDown'
                    ? index + 1
                    : event.key === 'ArrowUp'
                      ? index - 1
                      : event.key === 'Home'
                        ? 0
                        : event.key === 'End'
                          ? nodes.length - 1
                          : event.key === 'PageDown'
                            ? index + page
                            : event.key === 'PageUp'
                              ? index - page
                              : null
                if (target !== null) {
                  event.preventDefault()
                  focusRow(target)
                } else if (event.key === 'ArrowLeft') {
                  const parent = rootRef.current
                    ?.closest('.file-sidebar__directory')
                    ?.querySelector<HTMLButtonElement>('.file-sidebar__directory-toggle')
                  if (parent) {
                    event.preventDefault()
                    parent.focus()
                  }
                }
              }}
            />
          </div>
        ) : null,
      )}
    </div>
  )
}
