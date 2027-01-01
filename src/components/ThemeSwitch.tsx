import { Leaf, Moon, Sun } from 'lucide-react'
import type { InterfaceCopy } from '../app/interfaceCopy'
import type { ResolvedTheme } from '../settings/applicationSettings'
import { Tooltip } from './Tooltip'

const themes = [
  ['light', Sun],
  ['warm', Leaf],
  ['dark', Moon],
] as const

export function ThemeSwitch({
  copy,
  theme,
  onChange,
}: {
  copy: InterfaceCopy
  theme: ResolvedTheme
  onChange: (value: ResolvedTheme) => void
}) {
  return (
    <div className="theme-switch" role="group" aria-label={copy.appearance}>
      {themes.map(([value, Icon]) => (
        <Tooltip key={value} content={copy[value]}>
          <button
            type="button"
            aria-pressed={theme === value}
            aria-label={copy[value]}
            onClick={() => onChange(value)}
          >
            <Icon size={14} strokeWidth={1.6} aria-hidden="true" />
          </button>
        </Tooltip>
      ))}
    </div>
  )
}
