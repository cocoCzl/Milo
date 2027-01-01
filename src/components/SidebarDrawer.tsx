import * as Dialog from '@radix-ui/react-dialog'
import { X } from 'lucide-react'
import type { ReactNode } from 'react'

export function SidebarDrawer({
  open,
  onOpenChange,
  label,
  closeLabel,
  container,
  children,
  onClosed,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  label: string
  closeLabel: string
  container: HTMLElement | null
  children: ReactNode
  onClosed?: () => boolean
}) {
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal container={container ?? undefined}>
        <Dialog.Overlay className="sidebar-drawer__backdrop" />
        <Dialog.Content
          className="sidebar-drawer"
          aria-describedby={undefined}
          onCloseAutoFocus={(event) => {
            event.preventDefault()
            if (onClosed?.()) return
            // Radix restores focus after detaching the drawer. A subsequent
            // keyboard action may already have focused a menu or dialog.
            const focused = document.activeElement
            if (focused && focused !== document.body && focused !== document.documentElement) return
            document.querySelector<HTMLButtonElement>('.application-bar__sidebar-toggle')?.focus()
          }}
        >
          <div className="sidebar-drawer__header">
            <Dialog.Title>{label}</Dialog.Title>
            <Dialog.Close className="icon-button" aria-label={closeLabel}>
              <X size={16} />
            </Dialog.Close>
          </div>
          {children}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
