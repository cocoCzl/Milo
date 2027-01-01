import { shortcut } from '../lib/shortcut'
import * as Dialog from '@radix-ui/react-dialog'
import { Minus, Plus, X } from 'lucide-react'
import { useRef, type CSSProperties, type RefObject } from 'react'

import type {
  AppearancePreference,
  DocumentFontStyle,
  InterfaceLocale,
  LineHeightPreference,
  ReadingWidthPreference,
  ResolvedTheme,
} from '../settings/applicationSettings'
import { Select } from './Select'

type PreferencesDialogCopy = {
  appearance: string
  appearanceSection: string
  close: string
  dark: string
  documentFont: string
  editingSection: string
  displaySection: string
  documentSize: string
  interfaceSize: string
  language: string
  lineHeight: string
  lineHeightCompact: string
  lineHeightRelaxed: string
  lineHeightStandard: string
  light: string
  system: string
  readingSerif: string
  readingWidth: string
  readingWidthNarrow: string
  readingWidthStandard: string
  readingWidthWide: string
  systemSans: string
  title: string
  warm: string
  decreaseInterfaceSize: string
  decreaseDocumentSize: string
  increaseInterfaceSize: string
  increaseDocumentSize: string
}

type PreferencesDialogProps = {
  homeView?: {
    cards: boolean
    label: string
    cardsLabel: string
    listLabel: string
    onChange: (value: boolean) => void
  }
  appearance: AppearancePreference
  copy: PreferencesDialogCopy
  documentZoom: number
  documentFontStyle: DocumentFontStyle
  error: string | null
  interfaceZoom: number
  locale: InterfaceLocale
  lineHeight: LineHeightPreference
  readingWidth: ReadingWidthPreference
  onAppearanceChange: (appearance: AppearancePreference) => void
  onDocumentZoomChange: (zoom: number) => void
  onDocumentFontStyleChange: (style: DocumentFontStyle) => void
  onInterfaceZoomChange: (zoom: number) => void
  onLocaleChange: (locale: InterfaceLocale) => void
  onLineHeightChange: (lineHeight: LineHeightPreference) => void
  onOpenChange: (open: boolean) => void
  onReadingWidthChange: (width: ReadingWidthPreference) => void
  open: boolean
  portalContainer: HTMLElement | null
  returnFocusRef: RefObject<HTMLElement | null>
  theme: ResolvedTheme
}

export function PreferencesDialog({
  appearance,
  homeView,
  copy,
  documentFontStyle,
  documentZoom,
  error,
  interfaceZoom,
  lineHeight,
  locale,
  onAppearanceChange,
  onDocumentFontStyleChange,
  onDocumentZoomChange,
  onInterfaceZoomChange,
  onLineHeightChange,
  onLocaleChange,
  onOpenChange,
  onReadingWidthChange,
  open,
  portalContainer,
  readingWidth,
  returnFocusRef,
  theme,
}: PreferencesDialogProps) {
  const closeRef = useRef<HTMLButtonElement>(null)
  const portalStyle = {
    '--ui-font-lg': `${Number((13 * (interfaceZoom / 100)).toFixed(2))}px`,
    '--ui-font-md': `${Number((12 * (interfaceZoom / 100)).toFixed(2))}px`,
    '--ui-font-sm': `${Number((11 * (interfaceZoom / 100)).toFixed(2))}px`,
    '--ui-font-xs': `${Number((10 * (interfaceZoom / 100)).toFixed(2))}px`,
  } as CSSProperties

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal container={portalContainer ?? undefined}>
        <div
          className="preferences-dialog__portal dialog-overlay-layer"
          data-theme={theme}
          style={portalStyle}
        >
          <Dialog.Overlay
            className="preferences-dialog__backdrop"
            onClick={() => onOpenChange(false)}
          />
          <Dialog.Content
            className="preferences-dialog"
            aria-describedby={undefined}
            aria-modal="true"
            onEscapeKeyDown={(event) => event.stopPropagation()}
            onCloseAutoFocus={(event) => {
              event.preventDefault()
              queueMicrotask(() => returnFocusRef.current?.focus())
            }}
            onOpenAutoFocus={(event) => {
              event.preventDefault()
              closeRef.current?.focus()
            }}
          >
            <header className="preferences-dialog__header">
              <Dialog.Title>{copy.title}</Dialog.Title>
              <Dialog.Close
                ref={closeRef}
                className="preferences-dialog__close"
                aria-label={copy.close}
              >
                <X aria-hidden="true" size={16} strokeWidth={1.8} />
              </Dialog.Close>
            </header>
            <div className="preferences-dialog__body">
              <section
                className="preferences-dialog__section"
                aria-labelledby="preferences-appearance-heading"
              >
                <h3 id="preferences-appearance-heading">{copy.appearanceSection}</h3>
                <div className="preferences-dialog__rows">
                  <label className="preferences-dialog__row">
                    <span>{copy.appearance}</span>
                    <Select
                      aria-label={copy.appearance}
                      options={[
                        { label: copy.system, value: 'system' },
                        { label: copy.light, value: 'light' },
                        { label: copy.dark, value: 'dark' },
                        { label: copy.warm, value: 'warm' },
                      ]}
                      portalContainer={portalContainer}
                      value={appearance}
                      onValueChange={(value) => onAppearanceChange(value as AppearancePreference)}
                    />
                  </label>
                  <label className="preferences-dialog__row">
                    <span>{copy.language}</span>
                    <Select
                      aria-label={copy.language}
                      options={[
                        { label: copy.system, value: 'system' },
                        { label: 'English', value: 'en' },
                        { label: '简体中文', value: 'zh-CN' },
                      ]}
                      portalContainer={portalContainer}
                      value={locale}
                      onValueChange={(value) => onLocaleChange(value as InterfaceLocale)}
                    />
                  </label>
                  {homeView && (
                    <label className="preferences-dialog__row">
                      <span>{homeView.label}</span>
                      <Select
                        aria-label={homeView.label}
                        options={[
                          { label: homeView.cardsLabel, value: 'cards' },
                          { label: homeView.listLabel, value: 'list' },
                        ]}
                        portalContainer={portalContainer}
                        value={homeView.cards ? 'cards' : 'list'}
                        onValueChange={(value) => homeView.onChange(value === 'cards')}
                      />
                    </label>
                  )}
                </div>
              </section>
              <section
                className="preferences-dialog__section"
                aria-labelledby="preferences-reading-heading"
              >
                <h3 id="preferences-reading-heading">{copy.editingSection}</h3>
                <div className="preferences-dialog__rows">
                  <label className="preferences-dialog__row">
                    <span>{copy.documentFont}</span>
                    <Select
                      aria-label={copy.documentFont}
                      options={[
                        { label: copy.systemSans, value: 'sans' },
                        { label: copy.readingSerif, value: 'serif' },
                      ]}
                      portalContainer={portalContainer}
                      value={documentFontStyle}
                      onValueChange={(value) =>
                        onDocumentFontStyleChange(value as DocumentFontStyle)
                      }
                    />
                  </label>
                  <label className="preferences-dialog__row">
                    <span>{copy.readingWidth}</span>
                    <Select
                      aria-label={copy.readingWidth}
                      options={[
                        { label: copy.readingWidthNarrow, value: 'narrow' },
                        { label: copy.readingWidthStandard, value: 'standard' },
                        { label: copy.readingWidthWide, value: 'wide' },
                      ]}
                      portalContainer={portalContainer}
                      value={readingWidth}
                      onValueChange={(value) =>
                        onReadingWidthChange(value as ReadingWidthPreference)
                      }
                    />
                  </label>
                  <label className="preferences-dialog__row">
                    <span>{copy.lineHeight}</span>
                    <Select
                      aria-label={copy.lineHeight}
                      options={[
                        { label: copy.lineHeightCompact, value: 'compact' },
                        { label: copy.lineHeightStandard, value: 'standard' },
                        { label: copy.lineHeightRelaxed, value: 'relaxed' },
                      ]}
                      portalContainer={portalContainer}
                      value={lineHeight}
                      onValueChange={(value) => onLineHeightChange(value as LineHeightPreference)}
                    />
                  </label>
                </div>
              </section>
              <section
                className="preferences-dialog__section"
                aria-labelledby="preferences-display-heading"
              >
                <h3 id="preferences-display-heading">{copy.displaySection}</h3>
                <div className="preferences-dialog__rows">
                  <ZoomPreference
                    decreaseLabel={copy.decreaseInterfaceSize}
                    increaseLabel={copy.increaseInterfaceSize}
                    label={copy.interfaceSize}
                    onChange={onInterfaceZoomChange}
                    value={interfaceZoom}
                  />
                  <ZoomPreference
                    decreaseLabel={copy.decreaseDocumentSize}
                    increaseLabel={copy.increaseDocumentSize}
                    label={copy.documentSize}
                    onChange={onDocumentZoomChange}
                    value={documentZoom}
                  />
                </div>
              </section>
              <footer className="preferences-dialog__footer">
                <span className="preferences-dialog__shortcut">
                  {shortcut('+').label} · {shortcut('-').label} · {shortcut('0').label}
                </span>
                {error ? (
                  <span className="preferences-dialog__error" role="status">
                    {error}
                  </span>
                ) : null}
              </footer>
            </div>
          </Dialog.Content>
        </div>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

function ZoomPreference({
  decreaseLabel,
  increaseLabel,
  label,
  onChange,
  value,
}: {
  decreaseLabel: string
  increaseLabel: string
  label: string
  onChange: (value: number) => void
  value: number
}) {
  return (
    <div className="preferences-dialog__row preferences-dialog__zoom">
      <span>{label}</span>
      <div>
        <button type="button" aria-label={decreaseLabel} onClick={() => onChange(value - 10)}>
          <Minus aria-hidden="true" size={13} strokeWidth={1.8} />
        </button>
        <output aria-label={label}>{value}%</output>
        <button type="button" aria-label={increaseLabel} onClick={() => onChange(value + 10)}>
          <Plus aria-hidden="true" size={13} strokeWidth={1.8} />
        </button>
      </div>
    </div>
  )
}
