// Shared real App/Milkdown harness. Only native IPC is stubbed; no user files or preferences are touched.
import { mkdir, readFile, writeFile } from 'node:fs/promises'

import { chromium, webkit } from 'playwright'
const output = process.env.MILO_OUTLINE_ARTIFACTS || '.tmp/milo-outline-regression'
const url = process.env.MILO_TEST_URL || 'http://127.0.0.1:1420'
const markdown = await readFile(
  new URL('../tests/fixtures/outline-long.md', import.meta.url),
  'utf8',
)
await mkdir(output, { recursive: true })
const browser = await (process.env.MILO_BROWSER === 'webkit' ? webkit : chromium).launch({
  headless: true,
  ...(process.env.MILO_BROWSER === 'msedge' ? { channel: 'msedge' } : {}),
})
const core = process.env.MILO_BROWSER_CORE === '1'
const errors = []

async function settle(page) {
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
  )
}

async function open({
  width = 1440,
  height = 900,
  theme = 'light',
  locale = 'zh-CN',
  uiZoom = 100,
  docZoom = 100,
  sidebar = false,
  content = markdown,
  home = false,
  tabs = 1,
  instrument = false,
  folder = null,
  recentFiles = [],
  recentFolders = [],
  platform,
} = {}) {
  const page = await browser.newPage({ viewport: { width, height } })
  if (platform)
    await page.addInitScript(
      (host) =>
        Object.defineProperty(navigator, 'platform', { configurable: true, get: () => host }),
      platform,
    )
  if (instrument)
    await page.addInitScript(() => {
      const registrations = new Map()
      // StrictMode may detach the textarea before passive effect cleanup.
      // Remember its owner without keeping the removed field alive.
      const sourceFields = new WeakSet()
      const add = EventTarget.prototype.addEventListener
      const remove = EventTarget.prototype.removeEventListener
      function keyFor(target, type, options) {
        if (target instanceof HTMLTextAreaElement && target.closest('.source-editor'))
          sourceFields.add(target)
        const owner =
          target === document
            ? 'document'
            : target === window
              ? 'window'
              : target instanceof HTMLElement && target.classList.contains('document-stage')
                ? 'stage'
                : sourceFields.has(target)
                  ? 'source'
                  : null
        return (
          owner && `${owner}:${type}:${typeof options === 'boolean' ? options : !!options?.capture}`
        )
      }
      EventTarget.prototype.addEventListener = function (type, callback, options) {
        const key = keyFor(this, type, options)
        if (key) {
          let group = registrations.get(key)
          if (!group) registrations.set(key, (group = new Set()))
          group.add(callback)
        }
        return add.call(this, type, callback, options)
      }
      EventTarget.prototype.removeEventListener = function (type, callback, options) {
        registrations.get(keyFor(this, type, options))?.delete(callback)
        return remove.call(this, type, callback, options)
      }
      window.__miloListenerCounts = () =>
        Object.fromEntries([...registrations].map(([key, values]) => [key, values.size]))
      // Optional benchmark-only observer: distinguish candidate publications
      // from text-input rerenders and visible-list changes after ranking.
      window.__miloQuickCommits = []
      window.__miloPanelCommits = []
      let previousCandidates
      window.__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
        supportsFiber: true,
        renderers: new Map(),
        inject(renderer) {
          this.renderers.set(1, renderer)
          return 1
        },
        onCommitFiberUnmount() {},
        onCommitFiberRoot(_id, root) {
          const visit = (fiber) => {
            if (!fiber) return
            const name = fiber.type?.name ?? fiber.type?.type?.name
            if (
              name?.includes('DocumentPanel') &&
              fiber.memoizedProps !== fiber.alternate?.memoizedProps
            ) {
              window.__miloPanelCommits.push({
                id: fiber.memoizedProps.tab.id,
                at: performance.now(),
              })
            }
            if (fiber.type?.name === 'QuickOpen') {
              const candidates = fiber.memoizedState?.next?.memoizedState
              if (candidates?.length && candidates !== previousCandidates) {
                window.__miloQuickCommits.push(performance.now())
                previousCandidates = candidates
              }
            }
            visit(fiber.child)
            visit(fiber.sibling)
          }
          visit(root.current)
        },
      }
    })
  page.on('pageerror', (error) => {
    errors.push(error.message)
    console.error(error.stack)
  })
  await page.addInitScript(
    ({
      content,
      theme,
      locale,
      uiZoom,
      docZoom,
      sidebar,
      home,
      tabs,
      folder,
      recentFiles,
      recentFolders,
    }) => {
      const callbacks = new Map()
      const listeners = new Map()
      const files = new Map([
        ['/test/outline-long.md', content],
        ['/test/short.md', '# 短文档\n\n短文档正文。'],
      ])
      for (let i = 2; i <= tabs; i++) files.set(`/test/tab-${i}.md`, content)
      const paths = [...files.keys()].filter((path) => path !== '/test/short.md')
      const openRequests = []
      let openId = 0
      let id = 0
      const test = {
        setFile: (path, content) => files.set(path, content),
        writeAttempts: [],
        writes: [],
        exports: [],
        printRequests: [],
        pdfRequests: [],
        exportImageReads: [],
        reads: [],
        browseCalls: [],
        settingsWrites: [],
        pickCalls: 0,
        pickedFolder: '/test',
        profiles: [],
        commands: [],
        command: (payload) => emit('milo://command', payload),
        requestClose: (kind = 'quit') => emit('milo://request-close', kind),
        pendingOpenRequests: () => openRequests.map((request) => ({ ...request })),
        open: (path) => {
          openRequests.push({ id: ++openId, path })
          emit('milo://open-file', null)
        },
      }
      function emit(event, payload) {
        for (const [eventId, listener] of listeners) {
          if (listener.event === event)
            callbacks.get(listener.handler)?.({ event, id: eventId, payload })
        }
      }
      window.__miloOutlineTest = test
      window.isTauri = true
      window.__TAURI_EVENT_PLUGIN_INTERNALS__ = {
        unregisterListener(_event, eventId) {
          listeners.delete(eventId)
        },
      }
      window.__TAURI_INTERNALS__ = {
        convertFileSrc: () =>
          'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a0ZkAAAAASUVORK5CYII=',
        metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } },
        transformCallback(fn) {
          callbacks.set(++id, fn)
          return id
        },
        unregisterCallback(callbackId) {
          callbacks.delete(callbackId)
        },
        async invoke(cmd, args = {}) {
          test.commands.push(cmd)
          if (cmd === 'load_application_settings')
            return {
              settingsVersion: 5,
              appearance: theme,
              locale,
              documentZoom: docZoom,
              interfaceZoom: uiZoom,
              documentFontStyle: 'sans',
              readingWidth: 'standard',
              lineHeight: 'standard',
              currentFolder: folder,
              recentFiles,
              recentFolders,
              sidebarVisible: sidebar,
              sidebarWidth: 224,
              startupSession: {
                activeDocumentPath: home ? null : '/test/outline-long.md',
                openDocumentPaths: home ? [] : paths,
              },
            }
          if (cmd === 'record_open_profile') {
            test.profiles.push(args.record)
            return null
          }
          if (cmd === 'plugin:dialog|open') {
            test.pickCalls++
            return test.pickedFolder
          }
          if (cmd === 'plugin:dialog|save')
            return test.exportSave ? test.exportSave(args) : (test.savePath ?? null)
          if (cmd === 'plugin:dialog|message') {
            test.confirmations ??= []
            test.confirmations.push(args)
            const accepted = test.confirmReplacement ? await test.confirmReplacement(args) : true
            return args.buttons.OkCancelCustom[accepted ? 0 : 1]
          }
          if (cmd === 'inspect_markdown_save_target')
            return {
              path: args.path,
              expectedDisk: files.has(args.path)
                ? {
                    path: args.path,
                    markdown: files.get(args.path),
                    hasBom: false,
                    lineEnding: 'lf',
                  }
                : null,
            }
          if (cmd === 'browse_markdown_folder') {
            test.browseCalls.push(args)
            if (test.browse) return test.browse(args)
            if (test.browseError) throw new Error('Synthetic folder read failure')
            return {
              path: args.path,
              name: args.path.split('/').at(-1),
              isDirectory: true,
              nextOffset: null,
              children: [...files.keys()]
                .filter((path) => path.startsWith(`${args.path}/`))
                .map((path) => ({
                  path,
                  name: path.split('/').at(-1),
                  isDirectory: false,
                  children: [],
                })),
            }
          }
          if (cmd === 'read_draft_recovery') return { drafts: [], errors: [] }
          if (
            cmd === 'write_draft_recovery' ||
            cmd === 'close_coordinator_ready' ||
            cmd === 'cancel_close' ||
            cmd === 'complete_close'
          )
            return null
          if (cmd === 'write_document_export') {
            if (test.exportOutput) await test.exportOutput(args)
            test.exports.push(args)
            return null
          }
          if (cmd === 'export_document_pdf') {
            test.pdfRequests.push(args)
            return test.pdfResult ?? true
          }
          if (cmd === 'print_document_export') {
            if (test.exportOutput) await test.exportOutput(args)
            test.printRequests.push(args)
            return null
          }
          if (cmd === 'read_document_export_image') {
            test.exportImageReads.push(args.path)
            if (test.readExportImage) return test.readExportImage(args)
            return Array.from(
              atob(
                'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a0ZkAAAAASUVORK5CYII=',
              ),
              (c) => c.charCodeAt(0),
            )
          }
          if (cmd === 'save_application_settings') {
            test.settingsWrites.push(args.settings)
            return test.saveSettings ? test.saveSettings(args.settings) : args.settings
          }
          if (cmd === 'read_markdown_document') {
            test.reads.push(args.path)
            if (test.read) return test.read(args.path)
            if (!files.has(args.path)) throw new Error('Test file does not exist')
            return {
              path: args.path,
              markdown: files.get(args.path),
              hasBom: false,
              lineEnding: 'lf',
            }
          }
          if (cmd.startsWith('write_markdown_document')) {
            test.writeAttempts.push(structuredClone(args.request))
            test.onWriteAttempt?.()
            if (test.writeError)
              throw new Error(
                typeof test.writeError === 'string'
                  ? test.writeError
                  : 'Synthetic disk write failure',
              )
            files.set(args.request.path, args.request.markdown)
            test.writes.push(args.request)
            return args.request
          }
          if (cmd === 'plugin:event|listen') {
            listeners.set(++id, args)
            return id
          }
          if (
            cmd === 'plugin:event|unlisten' ||
            cmd === 'plugin:resources|close' ||
            cmd === 'recover_markdown_document_safe_v2' ||
            cmd === 'update_native_menu'
          )
            return null
          if (cmd === 'plugin:fs|watch') {
            test.onWatch?.(args)
            return ++id
          }
          if (cmd === 'pending_markdown_open_requests') return [...openRequests]
          if (cmd === 'acknowledge_markdown_open_request') {
            const index = openRequests.findIndex((request) => request.id === args.id)
            if (index >= 0) openRequests.splice(index, 1)
            return null
          }
          if (cmd === 'initial_launch_markdown_file') return null
          throw new Error(`Unexpected test IPC: ${cmd}`)
        },
      }
    },
    {
      content,
      theme,
      locale,
      uiZoom,
      docZoom,
      sidebar,
      home,
      tabs,
      folder,
      recentFiles,
      recentFolders,
    },
  )
  await page.goto(url)
  try {
    await page
      .locator(home ? '.document-empty-state' : '.milkdown-editor[aria-busy="false"] .ProseMirror')
      .first()
      .waitFor({ timeout: 60000 })
  } catch (reason) {
    await page.screenshot({ path: `${output}/failed-open.png` })
    console.error(await page.locator('body').innerText())
    throw reason
  }
  await settle(page)
  return page
}

export { open, settle, browser, errors, output, markdown, core }
