import { useRef } from 'react'
import { OUTLINE_MIN_WIDTH } from '../settings/applicationSettings'

export function OutlineResizeHandle({
  label,
  width,
  maxWidth,
  onPreview,
  onCommit,
}: {
  label: string
  width: number
  maxWidth: number
  onPreview: (width: number | null) => void
  onCommit: (width: number) => void
}) {
  const drag = useRef<{ x: number; width: number; next: number } | null>(null)
  const clamp = (value: number) =>
    Math.round(Math.max(OUTLINE_MIN_WIDTH, Math.min(maxWidth, value)))
  return (
    <div className="outline-resize-frame">
      <div
        className="outline-resize-handle"
        role="separator"
        tabIndex={0}
        aria-label={label}
        aria-orientation="vertical"
        aria-valuemin={OUTLINE_MIN_WIDTH}
        aria-valuemax={maxWidth}
        aria-valuenow={width}
        title={label}
        onPointerDown={(event) => {
          if (event.button !== 0) return
          event.preventDefault()
          event.currentTarget.focus()
          event.currentTarget.setPointerCapture(event.pointerId)
          drag.current = { x: event.clientX, width, next: width }
        }}
        onPointerMove={(event) => {
          if (!drag.current) return
          drag.current.next = clamp(drag.current.width + drag.current.x - event.clientX)
          onPreview(drag.current.next)
        }}
        onPointerUp={() => {
          if (!drag.current) return
          onCommit(drag.current.next)
          drag.current = null
          onPreview(null)
        }}
        onLostPointerCapture={() => {
          drag.current = null
          onPreview(null)
        }}
        onKeyDown={(event) => {
          if (event.key === 'Escape' && drag.current) {
            drag.current = null
            onPreview(null)
            return
          }
          const delta = event.shiftKey ? 32 : 8
          const next =
            event.key === 'ArrowLeft'
              ? width + delta
              : event.key === 'ArrowRight'
                ? width - delta
                : event.key === 'Home'
                  ? OUTLINE_MIN_WIDTH
                  : event.key === 'End'
                    ? maxWidth
                    : null
          if (next === null) return
          event.preventDefault()
          onCommit(clamp(next))
        }}
      />
    </div>
  )
}
