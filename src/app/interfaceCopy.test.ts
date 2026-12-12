import { afterEach, expect, it, vi } from 'vitest'
import { interfaceCopy } from './interfaceCopy'
afterEach(() => vi.restoreAllMocks())
it.each([
  ['Win32', '在文件资源管理器中显示', 'Show in File Explorer'],
  ['MacIntel', '在 Finder 中显示', 'Show in Finder'],
  ['Linux x86_64', '在文件管理器中显示', 'Show in file manager'],
])('uses the %s reveal wording without changing the action', (platform, zh, en) => {
  vi.spyOn(navigator, 'platform', 'get').mockReturnValue(platform)
  expect(interfaceCopy('zh-CN').revealInFinder).toBe(zh)
  expect(interfaceCopy('en').revealInFinder).toBe(en)
})
