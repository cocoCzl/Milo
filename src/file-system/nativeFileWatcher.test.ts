import { beforeEach, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  invoke: vi.fn(),
  close: vi.fn(),
  channels: [] as { onmessage: (e: { paths: string[] }) => void }[],
}))
vi.mock('@tauri-apps/api/core', () => ({
  isTauri: () => true,
  invoke: mocks.invoke,
  Channel: class {
    constructor(public onmessage: (e: { paths: string[] }) => void) {
      mocks.channels.push(this)
    }
  },
  Resource: class {
    constructor(public rid: number) {}
    close() {
      return mocks.close(this.rid)
    }
  },
}))
beforeEach(() => {
  vi.resetModules()
  vi.clearAllMocks()
  mocks.channels.length = 0
  mocks.invoke.mockResolvedValue(11)
  mocks.close.mockResolvedValue(undefined)
})

it('shares concurrent registrations by parent and delivers only relevant file/rename events', async () => {
  const { watchMarkdownFile } = await import('./nativeFileWatcher')
  const a = vi.fn(),
    b = vi.fn(),
    other = vi.fn()
  const [stopA, stopB, stopOther] = await Promise.all([
    watchMarkdownFile('/notes/a.md', a),
    watchMarkdownFile('/notes/b.md', b),
    watchMarkdownFile('/other/a.md', other),
  ])
  expect(mocks.invoke).toHaveBeenCalledTimes(2)
  expect(mocks.invoke).toHaveBeenCalledWith(
    'plugin:fs|watch',
    expect.objectContaining({ paths: ['/notes'], options: { delayMs: 120, recursive: false } }),
  )
  mocks.channels[0].onmessage({ paths: ['/notes/a.md', '/notes/replaced.md'] })
  expect(a).toHaveBeenCalledOnce()
  expect(b).not.toHaveBeenCalled()
  expect(other).not.toHaveBeenCalled()
  await stopA()
  expect(mocks.close).not.toHaveBeenCalled()
  mocks.channels[0].onmessage({ paths: ['/notes'] })
  expect(a).toHaveBeenCalledOnce()
  expect(b).toHaveBeenCalledOnce()
  await stopB()
  await stopB()
  expect(mocks.close).toHaveBeenCalledTimes(1)
  await stopOther()
  expect(mocks.close).toHaveBeenCalledTimes(2)
})

it('removes a failed pending watch, retries, and keeps distinct subscribers for one file', async () => {
  const { watchMarkdownFile } = await import('./nativeFileWatcher')
  mocks.invoke.mockRejectedValueOnce(new Error('watch denied'))
  await expect(
    Promise.all([
      watchMarkdownFile('/notes/a.md', vi.fn()),
      watchMarkdownFile('/notes/b.md', vi.fn()),
    ]),
  ).rejects.toThrow('watch denied')
  const a = vi.fn(),
    b = vi.fn()
  const [stopA, stopB] = await Promise.all([
    watchMarkdownFile('/notes/a.md', a),
    watchMarkdownFile('/notes/a.md', b),
  ])
  expect(mocks.invoke).toHaveBeenCalledTimes(2)
  mocks.channels[1].onmessage({ paths: ['/notes/a.md'] })
  expect(a).toHaveBeenCalledOnce()
  expect(b).toHaveBeenCalledOnce()
  await stopA()
  mocks.channels[1].onmessage({ paths: ['/notes/a.md'] })
  expect(a).toHaveBeenCalledOnce()
  expect(b).toHaveBeenCalledTimes(2)
  await stopB()
  expect(mocks.close).toHaveBeenCalledOnce()
})

it.each([
  [String.raw`C:\中文 空格\a#100%.md`, String.raw`C:\中文 空格`, 'c:/中文 空格/A#100%.MD'],
  ['C:\\root.md', 'C:\\', 'c:/ROOT.MD'],
  [
    String.raw`\\server\share\中文\a.md`,
    String.raw`\\server\share\中文`,
    String.raw`\\SERVER\SHARE\中文\A.MD`,
  ],
  [String.raw`\\?\C:\Notes\a.md`, String.raw`\\?\C:\Notes`, 'c:/NOTES/A.MD'],
  [
    String.raw`\\?\UNC\server\share\Notes\a.md`,
    String.raw`\\?\UNC\server\share\Notes`,
    String.raw`\\SERVER\share\NOTES\A.MD`,
  ],
])(
  'watches the native parent of %s and invalidates Windows case variants',
  async (path, directory, event) => {
    const { watchMarkdownFile, watchResourceCounts } = await import('./nativeFileWatcher')
    const changed = vi.fn()
    const stop = await watchMarkdownFile(path, changed)
    expect(mocks.invoke).toHaveBeenCalledWith(
      'plugin:fs|watch',
      expect.objectContaining({ paths: [directory] }),
    )
    mocks.channels[0].onmessage({ paths: [event] })
    expect(changed).toHaveBeenCalledOnce()
    mocks.channels[0].onmessage({ paths: [directory + '\\unrelated.md'] })
    expect(changed).toHaveBeenCalledOnce()
    mocks.channels[0].onmessage({ paths: [directory] })
    expect(changed).toHaveBeenCalledTimes(2)
    await stop()
    expect(watchResourceCounts()).toEqual({ directories: 0, subscriptions: 0 })
  },
)

it('retains case-sensitive Windows directories and files as distinct subscriptions', async () => {
  const { watchMarkdownFile, watchResourceCounts } = await import('./nativeFileWatcher')
  const upper = vi.fn(),
    lower = vi.fn(),
    otherDirectory = vi.fn()
  const stops = await Promise.all([
    watchMarkdownFile('C:/Notes/A.md', upper),
    watchMarkdownFile('C:/Notes/a.md', lower),
    watchMarkdownFile('C:/notes/A.md', otherDirectory),
  ])
  expect(watchResourceCounts()).toEqual({ directories: 2, subscriptions: 3 })
  expect(mocks.invoke).toHaveBeenCalledTimes(2)
  // Without native case metadata both candidates may need a disk read, but
  // neither the subscriptions nor the two directory resources are merged.
  mocks.channels[0].onmessage({ paths: ['C:/Notes/a.md'] })
  expect(upper).toHaveBeenCalledOnce()
  expect(lower).toHaveBeenCalledOnce()
  expect(otherDirectory).not.toHaveBeenCalled()
  await stops[0]()
  expect(watchResourceCounts()).toEqual({ directories: 2, subscriptions: 2 })
  mocks.channels[0].onmessage({ paths: ['C:/Notes/A.md'] })
  expect(upper).toHaveBeenCalledOnce()
  expect(lower).toHaveBeenCalledTimes(2)
  await stops[1]()
  await stops[2]()
  expect(watchResourceCounts()).toEqual({ directories: 0, subscriptions: 0 })
})

it('preserves POSIX case sensitivity and literal backslashes and rejects relative watch paths', async () => {
  const { watchMarkdownFile } = await import('./nativeFileWatcher')
  const changed = vi.fn()
  const stop = await watchMarkdownFile('/notes/A\\B.md', changed)
  expect(mocks.invoke).toHaveBeenCalledWith(
    'plugin:fs|watch',
    expect.objectContaining({ paths: ['/notes'] }),
  )
  mocks.channels[0].onmessage({ paths: ['/notes/a\\b.md', '/notes/A/B.md'] })
  expect(changed).not.toHaveBeenCalled()
  mocks.channels[0].onmessage({ paths: ['/notes/A\\B.md'] })
  expect(changed).toHaveBeenCalledOnce()
  await stop()
  await expect(watchMarkdownFile('relative.md', changed)).rejects.toThrow(
    'absolute filesystem path',
  )
})
