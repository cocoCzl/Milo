import * as Dialog from '@radix-ui/react-dialog'
import { useEffect, useRef, useState } from 'react'
import type { InterfaceCopy } from './interfaceCopy'
import type { DocumentSnapshot } from '../export/documentExport'
import { readMarkdownFile, type MarkdownFile } from '../file-system/nativeMarkdownFile'

import { changedRange } from './conflictDiffRange'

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
  const [local, setLocal] = useState<DocumentSnapshot | null>(null)
  const [disk, setDisk] = useState<MarkdownFile | null>(null)
  const [message, setMessage] = useState('')
  const captureRef = useRef(capture)
  captureRef.current = capture
  const diskRef = useRef<MarkdownFile | null>(null)
  const refresh = useRef<() => void>(() => {})
  useEffect(() => {
    if (!open || !active) return
    let disposed = false
    let request = 0
    const read = async () => {
      const token = ++request
      try {
        const snapshot = captureRef.current()
        if (!snapshot.path) throw new Error('This document has no disk path.')
        const file = await readMarkdownFile(snapshot.path)
        if (disposed || token !== request) return
        const previous = diskRef.current
        setMessage(
          previous &&
            (previous.markdown !== file.markdown ||
              previous.hasBom !== file.hasBom ||
              previous.lineEnding !== file.lineEnding)
            ? copy.diffChanged
            : '',
        )
        diskRef.current = file
        setDisk(file)
        setLocal(snapshot)
      } catch (error) {
        if (!disposed && token === request) {
          setMessage(String(error))
          setDisk(null)
        }
      }
    }
    refresh.current = () => {
      void read()
    }
    void read()
    const timer = window.setInterval(() => void read(), 2000)
    window.addEventListener('focus', refresh.current)
    const focused = refresh.current
    return () => {
      disposed = true
      request++
      clearInterval(timer)
      window.removeEventListener('focus', focused)
      diskRef.current = null
    }
  }, [open, active, copy.diffChanged])
  const range = local && disk ? changedRange(local.source, disk.markdown) : null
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
          {message ? <p role="status">{message}</p> : null}
          {range && disk ? (
            <div className="conflict-diff__columns">
              {[
                { label: copy.localVersion, text: range.left, side: 'local' },
                { label: copy.diskVersion, text: range.right, side: 'disk' },
              ].map(({ label, text, side }) => (
                <section key={side} aria-label={label}>
                  <h3>{label}</h3>
                  <pre tabIndex={0}>
                    {text[0]}
                    <mark>{text[1]}</mark>
                    {text[2]}
                  </pre>
                </section>
              ))}
              <p>
                {disk.lineEnding.toUpperCase()} · BOM {disk.hasBom ? '✓' : '—'}
              </p>
            </div>
          ) : null}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
