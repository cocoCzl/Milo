import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { OutlinePortal, type OutlineOptions } from '../milkdown/OutlinePortal'
import { sourceHeadings } from './sourceHeadings'
import { literalPattern } from '../milkdown/documentFindMatches'
import {
  disposeSourceMatchMirror,
  revealSourceMatch,
  sourceHeadingFromScroll,
} from './revealSourceMatch'
import { ChevronUp, ChevronDown, X } from 'lucide-react'
import type { EditorComposition } from '../milkdown/compositionSaveBoundary'
import { isNonCompositionInput } from '../inputBoundary'
import { defaultEditorCopy, type EditorCopy } from '../milkdown/editorCopy'
import { traceInput } from '../../diagnostics/inputTrace'
import { technicalMark, technicalMeasure } from '../../diagnostics/technicalProfile'

// Native textarea: no second parser, renderer, dependency, or editable model.
// It owns the source while active; every stable publication uses the ordinary
// session/save pipeline. Switching editor modes establishes an undo boundary.
export function SourceEditor({
  active,
  text,
  label,
  findLabel,
  copy = defaultEditorCopy,
  help,
  findHelp,
  checkpoint,
  checkpointLabel,
  onChange,
  onComposition,
  onRegisterFlush,
  frontMatterLength = 0,
  ...outline
}: OutlineOptions & {
  frontMatterLength?: number
  active: boolean
  text: string
  label: string
  findLabel: string
  copy?: EditorCopy
  help?: string
  findHelp?: string
  checkpoint?: string
  checkpointLabel?: string
  onChange: (text: string) => void
  onComposition: (state: EditorComposition) => void
  onRegisterFlush: (flush: (() => boolean) | null) => void
}) {
  technicalMark('source-render')
  const input = useRef<HTMLTextAreaElement>(null)
  const inputHost = useRef<HTMLDivElement>(null)
  const initialText = useRef(text)
  const findInput = useRef<HTMLInputElement>(null)
  const composing = useRef(false)
  const pending = useRef(false)
  const lastPublished = useRef<string | null>(null)
  const callbacks = useRef({ onChange, onComposition })
  callbacks.current = { onChange, onComposition }
  const timer = useRef<number | undefined>(undefined)
  const [query, setQuery] = useState<string | null>(null)
  const [matchCase, setMatchCase] = useState(true)
  const [searchText, setSearchText] = useState(text)
  const [selection, setSelection] = useState({ from: 0, to: 0 })
  const queryComposing = useRef(false)
  const index = useRef<ReturnType<typeof sourceHeadings> | undefined>(undefined)
  const [caret, setCaret] = useState(0)
  const jumpScroll = useRef<number | null>(null)
  const showOutline = active && !!outline.outlineMount
  const outlineIndex = useMemo(() => {
    if (!showOutline) return
    // Native offsets use LF even when the original file and front matter
    // contain CRLF. Our own textarea publications are already normalized.
    const normalize = lastPublished.current !== text && text.includes('\r')
    return sourceHeadings(
      normalize ? text.replace(/\r\n?/g, '\n') : text,
      normalize
        ? text.slice(0, frontMatterLength).replace(/\r\n?/g, '\n').length
        : frontMatterLength,
      input.current?.selectionStart ?? 0,
      index.current,
    )
  }, [showOutline, frontMatterLength, text])
  useLayoutEffect(() => {
    index.current = outlineIndex
    if (outlineIndex) setCaret(input.current?.selectionStart ?? 0)
  }, [outlineIndex])
  useEffect(() => {
    const field = input.current
    if (!showOutline || !field) return
    const scroll = () => {
      if (jumpScroll.current === field.scrollTop || composing.current || pending.current) return
      jumpScroll.current = null
      const current = index.current
      if (!current || current.text !== field.value) return
      const pos = sourceHeadingFromScroll(field, current.headings)
      if (pos !== undefined) setCaret(pos)
    }
    field.addEventListener('scroll', scroll, { passive: true })
    return () => {
      field.removeEventListener('scroll', scroll)
      jumpScroll.current = null
      disposeSourceMatchMirror(field)
    }
  }, [showOutline])
  let chapter = outlineIndex?.headings[0]?.pos ?? null
  if (outlineIndex) {
    for (const heading of outlineIndex.headings) {
      if (heading.pos > caret) break
      chapter = heading.pos
    }
  }
  const trackCaret = () => {
    if (showOutline && !composing.current) setCaret(input.current?.selectionStart ?? 0)
  }
  const matches = useMemo(() => {
    if (!query) return []
    return Array.from(searchText.matchAll(literalPattern(query, matchCase)), (m) => ({
      from: m.index,
      to: m.index + m[0].length,
    }))
  }, [query, matchCase, searchText])
  const current = Math.max(
    0,
    matches.findIndex((m) => m.from >= selection.from),
  )
  const [feedback, setFeedback] = useState<string | null>(null)
  const flush = useRef<() => boolean>(() => false)
  useLayoutEffect(() => {
    const host = inputHost.current!
    // React restores defaultValue after native input even for an uncontrolled
    // React textarea. That setter splits Chromium's undo groups. Keep the one
    // native field outside form restoration, without stopping event propagation.
    const field = document.createElement('textarea')
    field.defaultValue = initialText.current
    field.spellcheck = false
    field.setAttribute('autocapitalize', 'off')
    field.setAttribute('autocorrect', 'off')
    host.appendChild(field)
    input.current = field
    const selected = () => setSelection({ from: field.selectionStart, to: field.selectionEnd })
    field.addEventListener('select', selected)
    return () => {
      input.current = null
      field.removeEventListener('select', selected)
      disposeSourceMatchMirror(field)
      field.remove()
    }
  }, [])
  useLayoutEffect(() => {
    if (!input.current) return
    input.current.setAttribute('aria-label', label)
    input.current.readOnly = !active
  }, [active, label])
  flush.current = () => {
    if (composing.current || pending.current || !input.current) return false
    const value = input.current.value
    if (value !== lastPublished.current) {
      lastPublished.current = value
      technicalMeasure('source-publication', () => callbacks.current.onChange(value))
    }
    return true
  }
  useEffect(() => {
    onRegisterFlush(() => flush.current())
    return () => {
      onRegisterFlush(null)
      window.clearTimeout(timer.current)
    }
  }, [onRegisterFlush])
  useEffect(() => {
    if (!active || !input.current) return
    const normalized = text.replace(/\r\n?/g, '\n')
    if (input.current.value !== normalized) {
      input.current.value = normalized
    }
    lastPublished.current = normalized
    input.current.focus()
    // Only resynchronize at mode entry; own publications never reset the native
    // undo/selection or replace text during a composition.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active])
  useEffect(() => {
    if (!active) {
      setQuery(null)
      return
    }
    const find = (event: Event) => {
      if (composing.current || pending.current) return
      event.preventDefault()
      setSearchText(input.current?.value ?? '')
      setQuery((current) => current ?? '')
      // An already mounted bar does not run autoFocus again. Every accepted
      // command restores its focus and selects the retained query explicitly.
      findInput.current?.focus()
      findInput.current?.select()
    }
    const key = (event: KeyboardEvent) => {
      if (
        (event.metaKey || event.ctrlKey) &&
        event.key.toLowerCase() === 'f' &&
        !event.shiftKey &&
        !event.altKey &&
        !event.repeat &&
        !event.isComposing &&
        !composing.current &&
        !pending.current
      )
        find(event)
    }
    window.addEventListener('milo:find', find)
    window.addEventListener('keydown', key)
    return () => {
      window.removeEventListener('milo:find', find)
      window.removeEventListener('keydown', key)
    }
  }, [active])
  const settle = () => {
    let previous = input.current?.value
    let stable = 0
    const sample = () => {
      if (composing.current || !input.current) return
      if (input.current.value === previous) stable++
      else {
        previous = input.current.value
        stable = 0
      }
      if (stable >= 2) {
        traceInput('source:settled')
        pending.current = false
        flush.current()
        callbacks.current.onComposition({ phase: 'settled', markdown: input.current.value })
      } else timer.current = window.setTimeout(sample, 20)
    }
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(sample, 20)
  }
  const selectMatch = (from: number, to: number) => {
    const field = input.current!
    field.focus()
    field.setSelectionRange(from, to)
    revealSourceMatch(field, from, to)
    setSelection({ from, to })
  }
  useEffect(() => {
    if ((!active || query === null) && input.current) disposeSourceMatchMirror(input.current)
  }, [active, query])
  const findNext = (backward = false) => {
    if (
      !matches.length ||
      !input.current ||
      composing.current ||
      pending.current ||
      queryComposing.current
    )
      return
    const field = input.current
    const found = backward
      ? ([...matches].reverse().find((m) => m.from < field.selectionStart) ?? matches.at(-1)!)
      : (matches.find((m) => m.from >= field.selectionEnd) ?? matches[0])
    selectMatch(found.from, found.to)
  }
  return (
    <div className="source-editor" hidden={!active}>
      <OutlinePortal
        {...outline}
        copy={copy}
        headings={outlineIndex?.headings ?? []}
        activePosition={chapter}
        navigate={({ pos }) => {
          const field = input.current
          if (!field || composing.current || pending.current || field.value !== outlineIndex?.text)
            return false
          const end = field.value.indexOf('\n', pos)
          field.focus({ preventScroll: true })
          field.setSelectionRange(pos, end < 0 ? field.value.length : end)
          setCaret(pos)
          revealSourceMatch(field, pos, pos + 1)
          jumpScroll.current = field.scrollTop
          if (query === null) disposeSourceMatchMirror(field)
          return true
        }}
      />
      {help ? <p className="source-editor__help">{help}</p> : null}
      {checkpoint !== undefined ? (
        <button
          className="source-editor__checkpoint"
          type="button"
          onClick={() => {
            void navigator.clipboard.writeText(checkpoint).then(
              () => setFeedback(copy.copied),
              () => setFeedback(copy.copyFailed),
            )
          }}
        >
          {checkpointLabel}
        </button>
      ) : null}
      {feedback ? <p role="status">{feedback}</p> : null}
      {query !== null ? (
        <div
          className="source-find"
          role="search"
          onCompositionStart={() => {
            queryComposing.current = true
          }}
          onCompositionEnd={() => {
            queryComposing.current = false
          }}
        >
          <input
            ref={findInput}
            autoFocus
            aria-label={findLabel}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (
                event.nativeEvent.isComposing ||
                queryComposing.current ||
                event.keyCode === 229
              ) {
                if (event.key === 'Escape') event.stopPropagation()
                return
              }
              if (event.key === 'Enter') {
                event.preventDefault()
                findNext(event.shiftKey)
              }
              if (event.key === 'Escape') {
                event.stopPropagation()
                setQuery(null)
                input.current?.focus()
              }
            }}
          />
          <button
            type="button"
            aria-label={copy.matchCase}
            aria-pressed={matchCase}
            onClick={() => {
              if (!queryComposing.current) setMatchCase((value) => !value)
            }}
          >
            Aa
          </button>
          <output aria-live="polite">
            {query && !matches.length
              ? copy.findNoResults
              : `${matches.length ? current + 1 : 0} / ${matches.length}`}
          </output>
          <button
            type="button"
            disabled={!matches.length}
            aria-label={copy.findPrevious}
            onClick={() => findNext(true)}
          >
            <ChevronUp aria-hidden="true" size={15} />
          </button>
          <button
            type="button"
            disabled={!matches.length}
            aria-label={copy.findNext}
            onClick={() => findNext()}
          >
            <ChevronDown aria-hidden="true" size={15} />
          </button>
          <button
            type="button"
            aria-label={copy.closeFind}
            onClick={() => {
              setQuery(null)
              input.current?.focus()
            }}
          >
            <X aria-hidden="true" size={15} />
          </button>
          {findHelp ? <small className="source-find__help">{findHelp}</small> : null}
        </div>
      ) : null}
      <div
        ref={inputHost}
        onKeyUp={trackCaret}
        onPointerUp={trackCaret}
        onSelect={trackCaret}
        style={{ display: 'contents' }}
        onInput={(event) => {
          if (query !== null) setSearchText(input.current?.value ?? '')
          if (composing.current && isNonCompositionInput(event.nativeEvent as InputEvent)) {
            traceInput('source:reconcile-ended-input')
            composing.current = false
            settle()
          }
          if (!composing.current && !pending.current) flush.current()
        }}
        onCompositionStart={() => {
          traceInput('source:start')
          window.clearTimeout(timer.current)
          composing.current = true
          pending.current = true
          callbacks.current.onComposition({ phase: 'composing' })
        }}
        onCompositionEnd={() => {
          traceInput('source:end')
          composing.current = false
          settle()
        }}
      />
    </div>
  )
}
