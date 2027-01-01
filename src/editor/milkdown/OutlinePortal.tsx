import { useLayoutEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { EditorOutline, type EditorHeading, type OutlinePin } from './EditorOutline'
import type { EditorCopy } from './editorCopy'

export type OutlineOptions = {
  outlineLayout?: 'inline' | 'drawer'
  outlineMount?: HTMLElement | null
  outlineOpen?: boolean
  outlinePin?: OutlinePin
  onCloseOutline?: () => void
}

export function OutlinePortal({
  outlineMount,
  outlineLayout,
  outlineOpen,
  outlinePin,
  onCloseOutline,
  copy,
  headings,
  activePosition,
  navigate,
}: OutlineOptions & {
  copy: EditorCopy
  headings: EditorHeading[]
  activePosition: number | null
  navigate: (heading: EditorHeading) => boolean
}) {
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() => new Set())
  const [depth, setDepth] = useState(3)
  const drawer = outlineLayout === 'drawer'
  const visible = !!outlineMount && (!drawer || outlineOpen)
  useLayoutEffect(() => {
    if (visible) setDepth(readDepth())
  }, [visible])
  if (!outlineMount || (drawer && !outlineOpen)) return null
  return createPortal(
    <>
      {drawer ? (
        <div aria-hidden="true" className="outline-backdrop" onMouseDown={onCloseOutline} />
      ) : null}
      <EditorOutline
        pin={outlinePin}
        pinTitle={outlinePin?.pinned ? copy.unpinOutline : copy.pinOutline}
        pinLabel={copy.pin}
        waitingLabel={copy.waitingForWidth}
        preferences={{ depth, collapsed }}
        depthLabel={copy.outlineDepth}
        depthOptionLabel={copy.outlineDepthOption}
        portalContainer={outlineMount}
        collapseLabel={copy.collapseSection}
        expandLabel={copy.expandSection}
        onPreferencesChange={(preferences) => {
          setCollapsed(preferences.collapsed)
          setDepth(preferences.depth)
          if (depth !== preferences.depth)
            localStorage.setItem('milo-outline-depth', String(preferences.depth))
        }}
        activePosition={activePosition}
        closeLabel={copy.closeOutline}
        drawer={drawer}
        emptyLabel={copy.noOutline}
        headings={headings}
        label={copy.outline}
        onClose={onCloseOutline}
        onSelect={(heading) => {
          if (navigate(heading) && drawer) onCloseOutline?.()
        }}
      />
    </>,
    outlineMount,
  )
}

function readDepth() {
  const stored = Number(localStorage.getItem('milo-outline-depth') ?? 3)
  return stored >= 1 && stored <= 6 ? stored : 3
}
