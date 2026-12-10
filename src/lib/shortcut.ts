export type Shortcut = { label: string; aria: string }

type Modifiers = { shift?: boolean; alt?: boolean }

// Display follows the host; it does not rewrite native accelerators or keymaps.
// Linux/unknown hosts use Control notation, while macOS keeps its symbols.
export function shortcut(
  key: string,
  { shift = false, alt = false }: Modifiers = {},
  platform = typeof navigator === 'undefined' ? '' : navigator.platform,
): Shortcut {
  const mac = /Mac|iPhone|iPad|iPod/i.test(platform)
  return {
    label: mac
      ? `${alt ? '⌥' : ''}${shift ? '⇧' : ''}⌘${key === '-' ? '−' : key}`
      : ['Ctrl', ...(alt ? ['Alt'] : []), ...(shift ? ['Shift'] : []), key].join('+'),
    aria: [
      mac ? 'Meta' : 'Control',
      ...(alt ? ['Alt'] : []),
      ...(shift ? ['Shift'] : []),
      key === '+' ? 'Plus' : key,
    ].join('+'),
  }
}

// Do not route workspace shortcuts through dialogs or composition. Native
// menu commands have no KeyboardEvent, so the caller also checks session state.
export function shortcutBlocked(event?: KeyboardEvent): boolean {
  return Boolean(
    event?.defaultPrevented ||
    event?.repeat ||
    event?.isComposing ||
    event?.keyCode === 229 ||
    document.querySelector('[role="dialog"], [role="alertdialog"]'),
  )
}
