import { ListTree } from 'lucide-react'
import type { MouseEventHandler, Ref } from 'react'

import { Tooltip } from './Tooltip'

type OutlineToggleProps = {
  expanded: boolean
  inline: boolean
  label: string
  tooltipLabel: string
  onClick: MouseEventHandler<HTMLButtonElement>
  buttonRef?: Ref<HTMLButtonElement>
}

export function OutlineToggle({
  buttonRef,
  expanded,
  inline,
  label,
  onClick,
  tooltipLabel,
}: OutlineToggleProps) {
  return (
    <Tooltip content={tooltipLabel}>
      <button
        ref={buttonRef}
        tabIndex={0}
        aria-controls={expanded ? (inline ? 'outline-inline' : 'outline-drawer') : undefined}
        aria-expanded={expanded}
        aria-label={tooltipLabel}
        className="outline-toggle"
        type="button"
        onClick={onClick}
      >
        <ListTree aria-hidden="true" size={16} strokeWidth={1.8} />
        <span>{label}</span>
      </button>
    </Tooltip>
  )
}
