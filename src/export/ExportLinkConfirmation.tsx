import * as Dialog from '@radix-ui/react-dialog'
import type { InterfaceCopy } from '../app/interfaceCopy'
import type { LostExportLink } from './documentExport'

export function ExportLinkConfirmation({
  links,
  copy,
  onDecision,
}: {
  links: LostExportLink[] | null
  copy: InterfaceCopy
  onDecision: (confirmed: boolean) => void
}) {
  return (
    <Dialog.Root
      open={links !== null}
      onOpenChange={(open) => {
        if (!open) onDecision(false)
      }}
    >
      <Dialog.Portal container={document.querySelector<HTMLElement>('.app-shell')}>
        <Dialog.Overlay className="quick-open-backdrop" />
        <Dialog.Content className="conflict-diff export-link-confirmation">
          <Dialog.Title>{copy.exportLinkTitle}</Dialog.Title>
          <Dialog.Description>{copy.exportLinkImpact(links?.length ?? 0)}</Dialog.Description>
          <ul>
            {links?.map((link, index) => (
              <li key={index}>
                <span>{link.text}</span> — <code>{link.href}</code>
              </li>
            ))}
          </ul>
          <button type="button" onClick={() => onDecision(false)}>
            {copy.editor.cancel}
          </button>
          <button type="button" onClick={() => onDecision(true)}>
            {copy.exportLinkContinue}
          </button>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
