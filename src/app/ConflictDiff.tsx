import * as Dialog from '@radix-ui/react-dialog'
import { memo, useEffect, useMemo, useRef, useState } from 'react'
import type { InterfaceCopy } from './interfaceCopy'
import type { DocumentSnapshot } from '../export/documentExport'
import { readMarkdownFile, type MarkdownFile } from '../file-system/nativeMarkdownFile'
import { watchMarkdownFile } from '../file-system/nativeFileWatcher'
import { diffLines, type LineDiff } from './conflictDiffRange'

type Comparison = { local: DocumentSnapshot; disk: MarkdownFile }
const sameDisk = (a: MarkdownFile, b: MarkdownFile) =>
  a.path === b.path &&
  a.markdown === b.markdown &&
  a.lineEnding === b.lineEnding &&
  a.hasBom === b.hasBom
const sameLocal = (a: DocumentSnapshot, b: DocumentSnapshot) =>
  a.path === b.path &&
  a.source === b.source &&
  a.lineEnding === b.lineEnding &&
  a.hasBom === b.hasBom

const DiffContents = memo(function DiffContents({
  diff,
  comparison,
  copy,
}: {
  diff: LineDiff
  comparison: Comparison
  copy: InterfaceCopy
}) {
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set())
  const [current, setCurrent] = useState(-1)
  const root = useRef<HTMLDivElement>(null)
  const changes = diff.parts.filter((part) => part.changed)
  const navigate = (direction: number) => {
    const index =
      current < 0
        ? direction < 0
          ? changes.length - 1
          : 0
        : (current + direction + changes.length) % changes.length
    setCurrent(index)
    root.current
      ?.querySelector(`[data-diff-index="${index}"]`)
      ?.scrollIntoView({ block: 'nearest' })
  }
  const formatOnly =
    !changes.length &&
    ((comparison.local.lineEnding ?? 'lf') !== comparison.disk.lineEnding ||
      (comparison.local.hasBom ?? false) !== comparison.disk.hasBom)
  return (
    <div ref={root}>
      {diff.simplified ? <p role="status">{copy.diffSimplified}</p> : null}
      {!changes.length ? (
        <p role="status">{formatOnly ? copy.diffFormatOnly : copy.diffIdentical}</p>
      ) : null}
      <div className="conflict-diff__navigation">
        <button type="button" disabled={!changes.length} onClick={() => navigate(-1)}>
          {copy.diffPrevious}
        </button>
        <span aria-live="polite">
          {changes.length ? Math.max(0, Math.min(current + 1, changes.length)) : 0} /{' '}
          {changes.length}
        </span>
        <button type="button" disabled={!changes.length} onClick={() => navigate(1)}>
          {copy.diffNext}
        </button>
      </div>
      <div className="conflict-diff__columns">
        {(['left', 'right'] as const).map((side) => {
          const lines = diff[side]
          const format = side === 'left' ? comparison.local : comparison.disk
          let changeIndex = 0
          return (
            <section key={side} aria-label={side === 'left' ? copy.localVersion : copy.diskVersion}>
              <h3>{side === 'left' ? copy.localVersion : copy.diskVersion}</h3>
              <p>
                {(format.lineEnding ?? 'lf').toUpperCase()} · BOM {format.hasBom ? '✓' : '—'}
              </p>
              {!lines.length ? <p>{copy.diffEmpty}</p> : null}
              {diff.parts.map((part) => {
                const from = side === 'left' ? part.leftFrom : part.rightFrom
                const to = side === 'left' ? part.leftTo : part.rightTo
                const key = `${part.leftFrom}:${part.rightFrom}:${part.leftTo}:${part.rightTo}`
                const folded = !part.changed && to - from > 10 && !expanded.has(key)
                const index = part.changed ? changeIndex++ : undefined
                const renderLines = (start: number, end: number) => (
                  <pre>
                    {lines.slice(start, end).map((line, i) => (
                      <span className="conflict-diff__line" key={start + i}>
                        <span className="conflict-diff__number" aria-hidden="true">
                          {start + i + 1}
                        </span>
                        {part.changed ? <mark>{line}</mark> : <span>{line}</span>}
                      </span>
                    ))}
                  </pre>
                )
                return (
                  <div
                    key={key}
                    data-diff-index={side === 'left' ? index : undefined}
                    className={part.changed ? 'conflict-diff__change' : undefined}
                  >
                    {folded ? (
                      <>
                        {renderLines(from, from + 3)}
                        <button
                          type="button"
                          aria-expanded={false}
                          onClick={() => setExpanded((old) => new Set(old).add(key))}
                        >
                          {copy.diffExpand(to - from - 6)}
                        </button>
                        {renderLines(to - 3, to)}
                      </>
                    ) : (
                      <>
                        {renderLines(from, to)}
                        {!part.changed && to - from > 10 ? (
                          <button
                            type="button"
                            aria-expanded={true}
                            onClick={() =>
                              setExpanded((old) => {
                                const next = new Set(old)
                                next.delete(key)
                                return next
                              })
                            }
                          >
                            {copy.diffCollapse}
                          </button>
                        ) : null}
                      </>
                    )}
                  </div>
                )
              })}
              {lines.length && !lines.at(-1)!.endsWith('\n') ? (
                <p>{copy.diffNoFinalNewline}</p>
              ) : null}
            </section>
          )
        })}
      </div>
    </div>
  )
})

export function ConflictDiff({
  active,
  copy,
  capture,
}: {
  active: boolean
  copy: InterfaceCopy
  capture: () => DocumentSnapshot
}) {
  const [open, setOpen] = useState(false)
  const [comparison, setComparison] = useState<Comparison | null>(null)
  const [message, setMessage] = useState('')
  const captureRef = useRef(capture)
  captureRef.current = capture
  const previous = useRef<Comparison | null>(null)
  const refresh = useRef<() => void>(() => {})
  useEffect(() => {
    if (!open || !active) return
    let disposed = false,
      request = 0,
      watchGeneration = 0
    let watchedPath: string | null = null
    let stopWatching: (() => Promise<void>) | null = null
    const read = async () => {
      if (disposed) return
      const token = ++request
      try {
        const snapshot = captureRef.current()
        if (!snapshot.path) throw new Error('This document has no disk path.')
        if (watchedPath !== snapshot.path) {
          const watchToken = ++watchGeneration
          watchedPath = snapshot.path
          void stopWatching?.().catch(() => undefined)
          stopWatching = null
          const path = snapshot.path
          // Reuse the shared exact-file watcher; polling also covers local
          // snapshot changes and unavailable watchers without a new architecture.
          void watchMarkdownFile(path, () => void read())
            .then((stop) => {
              if (disposed || watchToken !== watchGeneration) void stop().catch(() => undefined)
              else stopWatching = stop
            })
            .catch(() => undefined)
        }
        const file = await readMarkdownFile(snapshot.path)
        if (disposed || token !== request) return
        const old = previous.current
        if (old && sameDisk(old.disk, file) && sameLocal(old.local, snapshot)) {
          setMessage('')
          return
        }
        setMessage(old && !sameDisk(old.disk, file) ? copy.diffChanged : '')
        const next = { local: snapshot, disk: file }
        previous.current = next
        setComparison(next)
      } catch (error) {
        if (!disposed && token === request) {
          setMessage(String(error))
          previous.current = null
          setComparison(null)
        }
      }
    }
    refresh.current = () => {
      void read()
    }
    void read()
    const timer = window.setInterval(() => void read(), 2000)
    const focused = refresh.current
    window.addEventListener('focus', focused)
    return () => {
      disposed = true
      request++
      clearInterval(timer)
      window.removeEventListener('focus', focused)
      void stopWatching?.().catch(() => undefined)
      previous.current = null
    }
  }, [open, active, copy.diffChanged])
  const left = comparison?.local.source,
    right = comparison?.disk.markdown
  const diff = useMemo(
    // The local editor may publish LF while its saved-file preference is CRLF.
    // Compare logical lines; display both encoding preferences separately.
    () =>
      left !== undefined && right !== undefined
        ? diffLines(left.replace(/\r\n/g, '\n'), right.replace(/\r\n/g, '\n'))
        : null,
    [left, right],
  )
  return (
    <Dialog.Root open={open && active} onOpenChange={setOpen}>
      <Dialog.Trigger asChild>
        <button type="button">{copy.viewDiff}</button>
      </Dialog.Trigger>
      <Dialog.Portal container={document.querySelector<HTMLElement>('.app-shell')}>
        <Dialog.Overlay className="quick-open-backdrop" />
        <Dialog.Content className="conflict-diff" aria-describedby={undefined}>
          <Dialog.Title>{copy.viewDiff}</Dialog.Title>
          <button type="button" onClick={() => refresh.current()}>
            {copy.refreshDiff}
          </button>
          <Dialog.Close asChild>
            <button type="button">{copy.editor.cancel}</button>
          </Dialog.Close>
          <p className="conflict-diff__message" role="status">
            {message}
          </p>
          {diff && comparison ? (
            <DiffContents diff={diff} comparison={comparison} copy={copy} />
          ) : null}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
