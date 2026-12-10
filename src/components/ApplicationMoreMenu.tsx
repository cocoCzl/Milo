import { shortcut } from '../lib/shortcut'
import { FolderOpen, FolderTree, Save, Settings2 } from 'lucide-react'
import { ActionMenu, type MenuAction } from './ActionMenu'

type ApplicationMoreMenuProps = {
  fileActions?: MenuAction[]
  layoutActions?: MenuAction[]
  dismissed?: boolean
  labels: {
    more: string
    open: string
    openFolder: string
    saveAs: string
    settings: string
  }
  onOpen: () => void
  onOpenFolder: () => void
  onOpenSettings: (trigger: HTMLButtonElement) => void
  onSaveAs: () => void
  saveAsDisabled?: boolean
  shortcuts: {
    open: string
    openFolder: string
    saveAs: string
  }
}

export function ApplicationMoreMenu({
  dismissed = false,
  fileActions = [],
  layoutActions = [],
  labels,
  onOpen,
  onOpenFolder,
  onOpenSettings,
  onSaveAs,
  saveAsDisabled = false,
  shortcuts,
}: ApplicationMoreMenuProps) {
  return (
    <ActionMenu
      label={labels.more}
      dismissed={dismissed}
      actions={[
        {
          label: labels.open,
          icon: <FolderOpen aria-hidden="true" size={15} />,
          shortcut: shortcuts.open,
          ariaShortcut: shortcut('O').aria,
          onSelect: onOpen,
        },
        {
          label: labels.openFolder,
          icon: <FolderTree aria-hidden="true" size={15} />,
          shortcut: shortcuts.openFolder,
          ariaShortcut: shortcut('O', { shift: true }).aria,
          onSelect: onOpenFolder,
        },
        {
          label: labels.saveAs,
          icon: <Save aria-hidden="true" size={15} />,
          shortcut: shortcuts.saveAs,
          ariaShortcut: shortcut('S', { shift: true }).aria,
          disabled: saveAsDisabled,
          onSelect: onSaveAs,
        },
        ...fileActions,
        ...layoutActions.map((action, index) => ({
          ...action,
          separatorBefore: index === 0,
        })),
        {
          label: labels.settings,
          icon: <Settings2 aria-hidden="true" size={15} />,
          separatorBefore: true,
          onSelect: onOpenSettings,
        },
      ]}
    />
  )
}
