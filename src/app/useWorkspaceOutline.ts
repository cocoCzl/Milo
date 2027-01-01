import { useCallback, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react'
import {
  OUTLINE_DEFAULT_WIDTH,
  OUTLINE_MAX_WIDTH,
  OUTLINE_MIN_WIDTH,
} from '../settings/applicationSettings'

// Measure the whole document area. Measuring the article alone would make
// docking change its own breakpoint.
export function outlineGeometry(available: number, zoom: number, preferred: number) {
  const minimumArticle = Math.ceil((420 * zoom) / 100)
  const maxWidth = Math.min(
    OUTLINE_MAX_WIDTH,
    Math.max(OUTLINE_MIN_WIDTH, available - minimumArticle),
  )
  const automatic = Math.max(OUTLINE_MIN_WIDTH, Math.min(198, Math.round(available * 0.177)))
  return {
    fits: available >= Math.max(576, minimumArticle + OUTLINE_MIN_WIDTH),
    maxWidth,
    width: Math.min(maxWidth, preferred || automatic),
  }
}

// The panel ends at the text column's right edge in all three document modes.
// Keep the normal overlay if the gutter can't fit a usable header and title.
function fitDrawer(layer: HTMLElement, stage: HTMLElement, panel: HTMLElement) {
  const scrollbar = stage.offsetWidth - stage.clientWidth
  const inset = Math.max(14, scrollbar)
  const gutter = stage.getBoundingClientRect().right - panel.getBoundingClientRect().right
  const room = Math.floor(gutter - inset - 8)
  layer.style.setProperty('--drawer-inset', `${inset}px`)
  layer.style.setProperty('--drawer-limit', room >= 180 ? `${room}px` : 'none')
}

export function useWorkspaceOutline(
  stage: RefObject<HTMLElement | null>,
  tab: number | null,
  focus: boolean,
  zoom: number,
  storedWidth: number,
  revealTab: () => void,
) {
  const [available, setAvailable] = useState(0)
  const [pin, setPin] = useState<'off' | 'open' | 'closed'>('off')
  const [peek, setPeek] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const focusPin = useRef(false)
  // 288 was the old default even when no width had been explicitly set.
  const [resized, setResized] = useState(false)
  const { fits, width, maxWidth } = outlineGeometry(
    available,
    zoom,
    resized || storedWidth !== OUTLINE_DEFAULT_WIDTH ? storedWidth : 0,
  )
  const inline = tab !== null && !focus && fits && pin === 'open'
  const open = tab !== null && (inline || peek)
  const drawer = open && !inline
  const previousWidth = useRef(0)

  useLayoutEffect(() => {
    const article = stage.current
    const area = article?.parentElement
    if (!article || !area) return
    const layer = drawer ? area.querySelector<HTMLElement>('.outline-drawer-layer') : null
    const panel = layer ? article.querySelector<HTMLElement>('.document-panel:not([hidden])') : null
    const measure = () => {
      const width = area.clientWidth || article.clientWidth
      if (layer && panel) fitDrawer(layer, article, panel)
      if (previousWidth.current === width) return
      previousWidth.current = width
      setAvailable(width)
      revealTab()
    }
    measure()
    const observer = window.ResizeObserver && new ResizeObserver(measure)
    observer?.observe(area)
    if (panel) {
      // Only while peeking, track changes to scrollbar and reading width too.
      observer?.observe(article)
      observer?.observe(panel)
    }
    return () => {
      observer?.disconnect()
      layer?.style.removeProperty('--drawer-inset')
      layer?.style.removeProperty('--drawer-limit')
    }
  }, [stage, revealTab, drawer])

  useLayoutEffect(() => {
    setPeek(false)
  }, [tab, focus])
  useLayoutEffect(() => {
    if (inline) setPeek(false)
  }, [inline])

  useLayoutEffect(() => {
    if (open && focusPin.current) {
      focusPin.current = false
      stage.current?.parentElement
        ?.querySelector<HTMLElement>('.editor-outline__pin, .editor-outline__close')
        ?.focus({ preventScroll: true })
    }
  }, [open, inline, pin, stage])

  const dismiss = useCallback(() => setPeek(false), [])
  const close = useCallback(() => {
    if (inline) setPin('closed')
    setPeek(false)
    trigger.current?.focus({ preventScroll: true })
  }, [inline])
  const toggle = useCallback(
    (keyboard = false) => {
      if (open) return close()
      focusPin.current = keyboard
      if (!focus && pin !== 'off') setPin('open')
      if (focus || pin === 'off' || !fits) setPeek(true)
    },
    [open, close, focus, pin, fits],
  )
  const controls = useMemo(
    () =>
      focus
        ? undefined
        : {
            pinned: pin !== 'off',
            toggle: () => {
              focusPin.current = true
              setPin(pin === 'off' ? 'open' : 'off')
              setPeek(pin !== 'off' || !fits)
            },
          },
    [pin, focus, fits],
  )
  return { trigger, inline, open, toggle, close, dismiss, controls, width, maxWidth, setResized }
}
