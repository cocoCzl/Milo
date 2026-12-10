import { afterEach, describe, expect, it, vi } from 'vitest'
import { shortcut, shortcutBlocked } from './shortcut'

afterEach(() => {
  document.body.innerHTML = ''
  vi.restoreAllMocks()
})

describe('platform shortcut notation', () => {
  it.each([
    ['MacIntel', '⌘P', '⇧⌘S', '⌥⇧⌘K', 'Meta+P'],
    ['Win32', 'Ctrl+P', 'Ctrl+Shift+S', 'Ctrl+Alt+Shift+K', 'Control+P'],
    ['Linux x86_64', 'Ctrl+P', 'Ctrl+Shift+S', 'Ctrl+Alt+Shift+K', 'Control+P'],
    ['', 'Ctrl+P', 'Ctrl+Shift+S', 'Ctrl+Alt+Shift+K', 'Control+P'],
  ])('formats %s without rewriting other platforms', (platform, quick, saveAs, link, aria) => {
    expect(shortcut('P', {}, platform)).toEqual({ label: quick, aria })
    expect(shortcut('S', { shift: true }, platform).label).toBe(saveAs)
    expect(shortcut('K', { alt: true, shift: true }, platform).label).toBe(link)
    expect(shortcut('+', {}, platform).aria).toBe(`${aria.split('+')[0]}+Plus`)
  })

  it('reads the actual host at use time and exposes one platform aria shortcut', () => {
    const platform = vi.spyOn(navigator, 'platform', 'get')
    platform.mockReturnValue('MacIntel')
    expect(shortcut('O', { shift: true })).toEqual({ label: '⇧⌘O', aria: 'Meta+Shift+O' })
    platform.mockReturnValue('Win32')
    expect(shortcut('O', { shift: true })).toEqual({
      label: 'Ctrl+Shift+O',
      aria: 'Control+Shift+O',
    })
  })
})

it('blocks composition, repeated/consumed events and workspace commands behind dialogs', () => {
  for (const flags of [{ isComposing: true }, { keyCode: 229 }, { repeat: true }]) {
    expect(shortcutBlocked(new KeyboardEvent('keydown', flags))).toBe(true)
  }
  const consumed = new KeyboardEvent('keydown', { cancelable: true })
  consumed.preventDefault()
  expect(shortcutBlocked(consumed)).toBe(true)
  expect(shortcutBlocked()).toBe(false)
  for (const role of ['dialog', 'alertdialog']) {
    document.body.innerHTML = `<section role="${role}"></section>`
    expect(shortcutBlocked()).toBe(true)
  }
})
