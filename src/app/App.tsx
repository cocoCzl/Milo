import { shortcut, shortcutBlocked } from '../lib/shortcut'
import { ExportLinkConfirmation } from '../export/ExportLinkConfirmation'
import { ExportProgress } from '../export/ExportProgress'
import { flushSync } from 'react-dom'
import type { ExportProgress as ExportProgressState } from '../export/exportTask'
import type { LostExportLink } from '../export/documentExport'
import { FileDown, Printer } from 'lucide-react'
import { invoke, isTauri } from '@tauri-apps/api/core'
import { SaveErrorMessage } from './SaveErrorMessage'
import { revealItemInDir } from '@tauri-apps/plugin-opener'
import { QuickOpen } from '../components/QuickOpen'
import { focusEditorElement } from '../editor/milkdown/editorFocus'
import { emitRuntimeSnapshot } from '../diagnostics/openProfile'
import { markLifecycle } from '../diagnostics/profileClock'
import { installInputTrace } from '../diagnostics/inputTrace'
import { resolveDocumentLink, type NavigationTarget } from '../file-system/documentLink'
import { openExternalLink } from '../file-system/externalLink'
import { listenForNativeClose, createNativeCloseHandler } from '../hooks/nativeClose'
import {
  FileText,
  Copy,
  Focus,
  FolderOpen,
  ArrowLeft,
  ChevronDown,
  History,
  ListTree,
  PanelLeft,
  Scan,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  X,
} from 'lucide-react'
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from 'react'

import { RecentDocuments } from '../components/RecentDocuments'
import { ThemeSwitch } from '../components/ThemeSwitch'
import { ActionMenu } from '../components/ActionMenu'
import { ApplicationMoreMenu } from '../components/ApplicationMoreMenu'
import { DocumentTabName } from '../components/DocumentTabName'
import { directoryBrowseError } from '../file-system/directoryBrowseError'
import { SidebarDrawer } from '../components/SidebarDrawer'
import { FileSidebar } from '../components/FileSidebar'
import { SidebarStateStore, directoryRootPreview } from '../components/sidebarState'
import { IconButton } from '../components/IconButton'
import { ModeSwitch } from '../components/ModeSwitch'
import { OutlineToggle } from '../components/OutlineToggle'
import { OutlineResizeHandle } from '../components/OutlineResizeHandle'
import { OUTLINE_DEFAULT_WIDTH, OUTLINE_MAX_WIDTH } from '../settings/applicationSettings'
import { PreferencesDialog } from '../components/PreferencesDialog'
import { Tooltip } from '../components/Tooltip'
import {
  browseMarkdownFolder,
  pickMarkdownFolder,
  type MarkdownTreeNode,
} from '../file-system/nativeMarkdownFile'
import { initialLaunchMarkdownFile } from '../file-system/launchFile'
import { useDocumentSession } from '../hooks/useDocumentSession'
import type { DocumentTab } from '../hooks/documentSessionModel'
import { useNativeFileOpenListener } from '../hooks/useNativeFileOpenListener'
import { useNativeCommandListener } from '../hooks/useNativeCommandListener'
import { useApplicationSettings } from '../settings/useApplicationSettings'
import { useEffectiveColorScheme } from '../settings/useEffectiveColorScheme'
import type { PresentationMode } from './presentationMode'
import { interfaceCopy, resolveLocale } from './interfaceCopy'
import { displayDocumentTitle, tabLabels } from './documentPresentation'
import { DocumentContext } from './DocumentContext'
import { DocumentPanel } from './DocumentPanel'
import { pruneTabState } from './tabViewState'

const exportFormats = /Win/i.test(navigator.platform)
  ? (['html', 'pdfFile', 'pdf'] as const)
  : (['html', 'pdf'] as const)

type DocumentViewState = {
  scrollTop: number
}

const SIDEBAR_RESPONSIVE_QUERY = '(max-width: 900px)'

function revealActiveTab() {
  // The close button is a sibling of the title. Reveal their entire row item.
  document
    .querySelector<HTMLElement>('.tab-strip .document-tab--active')
    ?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
}

export function App() {
  useEffect(installInputTrace, [])
  const {
    isLoading,
    flushSettings,
    setAppearance,
    setDocumentFontStyle,
    setDocumentZoom,
    setInterfaceZoom,
    setLineHeight,
    setLocale,
    setReadingWidth,
    setStartupSession,
    settings,
    settingsError,
    updateWorkspaceSettings,
  } = useApplicationSettings()
  const locale = resolveLocale(settings.locale)
  const copy = useMemo(() => interfaceCopy(locale), [locale])
  const session = useDocumentSession(copy.untitled)
  const {
    updateSource,
    markContentChanged,
    retryWatch,
    updateMarkdown,
    updateComposition,
    registerFlush,
    pasteImage,
    reloadExternalChange,
    retainLocalChanges,
    overwriteExternalChange,
    saveAsDocument,
    retrySave,
    retryOpen,
    captureDocument,
  } = session
  const panelActions = useMemo(
    () => ({
      updateSource,
      markContentChanged,
      retryWatch,
      updateMarkdown,
      updateComposition,
      registerFlush,
      pasteImage,
      reloadExternalChange,
      retainLocalChanges,
      overwriteExternalChange,
      saveAsDocument,
      retrySave,
      retryOpen,
      captureDocument,
    }),
    [
      updateSource,
      markContentChanged,
      retryWatch,
      updateMarkdown,
      updateComposition,
      registerFlush,
      pasteImage,
      reloadExternalChange,
      retainLocalChanges,
      overwriteExternalChange,
      saveAsDocument,
      retrySave,
      retryOpen,
      captureDocument,
    ],
  )
  const { restoreStartupSession } = session
  const closeSessionRef = useRef(session)
  const flushSettingsRef = useRef(flushSettings)
  closeSessionRef.current = session
  flushSettingsRef.current = flushSettings
  const nativeClose = useMemo(
    () =>
      createNativeCloseHandler(
        (complete, failed) => closeSessionRef.current.requestCloseAll(complete, failed),
        () => flushSettingsRef.current(),
      ),
    [],
  )
  useEffect(() => {
    let disposed = false
    let stop: (() => void) | undefined
    void listenForNativeClose((kind, traceId) => {
      if (!disposed) nativeClose.request(kind, traceId)
    })
      .then((unlisten) => {
        if (disposed) unlisten()
        else stop = unlisten
      })
      .catch(() => undefined)
    return () => {
      disposed = true
      stop?.()
    }
  }, [nativeClose])
  const colorScheme = useEffectiveColorScheme(settings.appearance)
  const [exportBusy, setExportBusy] = useState(false)
  const [exportProgress, setExportProgress] = useState<ExportProgressState | null>(null)
  const exportJob = useRef<{ controller: AbortController; committing: boolean } | null>(null)
  const [exportLinks, setExportLinks] = useState<LostExportLink[] | null>(null)
  const exportDecision = useRef<((confirmed: boolean) => void) | null>(null)
  useEffect(
    () => () => {
      exportJob.current?.controller.abort()
      exportJob.current = null
      exportDecision.current?.(false)
    },
    [],
  )
  const confirmExportLinks = (links: LostExportLink[]) =>
    new Promise<boolean>((resolve) => {
      exportDecision.current = resolve
      setExportLinks(links)
    })
  const resolveExportLinks = (confirmed: boolean) => {
    exportDecision.current?.(confirmed)
    exportDecision.current = null
    setExportLinks(null)
  }
  const [fileActionError, setFileActionError] = useState<string | null>(null)
  const [fileActionNotice, setFileActionNotice] = useState<string | null>(null)
  useEffect(() => {
    if (!fileActionNotice) return
    const timer = window.setTimeout(() => setFileActionNotice(null), 2400)
    return () => window.clearTimeout(timer)
  }, [fileActionNotice])
  const [quickOpen, setQuickOpen] = useState(false)
  const [navigationTarget, setNavigationTarget] = useState<{
    tabId: number
    target: NavigationTarget
  } | null>(null)
  const [navigationHistory, setNavigationHistory] = useState<
    { tabId: number; path: string | null; scrollTop: number }[]
  >([])
  const navigationToken = useRef(0)
  const quickReturnFocus = useRef<HTMLElement | null>(null)
  const quickOpenedFromSidebar = useRef(false)
  const [preferencesOpen, setPreferencesOpen] = useState(false)
  const [sidebarStateStore] = useState(() => new SidebarStateStore())
  const [folderTree, setFolderTree] = useState<MarkdownTreeNode | null>(null)
  const [folderReload, setFolderReload] = useState(0)
  const previousFolderReload = useRef(0)
  const [folderError, setFolderError] = useState<string | null>(null)
  const [startupSessionRestored, setStartupSessionRestored] = useState(false)
  const [homeRequested, setHomeRequested] = useState(false)
  const [homeCards, setHomeCards] = useState(true)
  const [focusMode, setFocusMode] = useState(false)
  const [presentationModes, setPresentationModes] = useState<
    Partial<Record<number, PresentationMode>>
  >({})
  const [documentViewStates, setDocumentViewStates] = useState<
    Partial<Record<DocumentTab['id'], DocumentViewState>>
  >({})
  const [outlineOpen, setOutlineOpen] = useState<Partial<Record<number, boolean>>>({})
  const [outlineLayout, setOutlineLayout] = useState<'inline' | 'drawer'>('drawer')
  const [outlineMaxWidth, setOutlineMaxWidth] = useState(OUTLINE_MAX_WIDTH)
  const [outlineWidthPreview, setOutlineWidthPreview] = useState<number | null>(null)
  const outlineWidth = Math.min(settings.outlineWidth, outlineMaxWidth)
  const [sidebarResponsiveHidden, setSidebarResponsiveHidden] = useState(
    () =>
      typeof window.matchMedia === 'function' &&
      window.matchMedia(SIDEBAR_RESPONSIVE_QUERY).matches,
  )
  const startupRestorePromiseRef = useRef<Promise<unknown> | null>(null)
  const initialLaunchFilePromiseRef = useRef<Promise<string | null> | null>(null)
  const lastRecordedRecentPathRef = useRef<string | null | undefined>(undefined)
  const preferencesReturnFocusRef = useRef<HTMLElement | null>(null)
  const documentStageRef = useRef<HTMLElement>(null)
  const previousActiveTabIdRef = useRef<DocumentTab['id'] | null>(null)
  const documentViewStatesRef = useRef<Partial<Record<DocumentTab['id'], DocumentViewState>>>({})
  const outlineToggleRef = useRef<HTMLButtonElement>(null)
  const focusOutlineTriggerRef = useRef<HTMLButtonElement>(null)
  const [outlineDrawerMount, setOutlineDrawerMount] = useState<HTMLElement | null>(null)
  const [outlineInlineMount, setOutlineInlineMount] = useState<HTMLElement | null>(null)
  const [preferencesDialogMount, setPreferencesDialogMount] = useState<HTMLElement | null>(null)
  const [contextualOverlayMount, setContextualOverlayMount] = useState<HTMLElement | null>(null)
  const [feedbackMount, setFeedbackMount] = useState<HTMLElement | null>(null)
  const closingTab = session.tabs.find((tab) => tab.id === session.closingTabId) ?? null
  const waitingForCloseComposition = session.closePending && session.closeWaiting === 'input'
  const closeBlocksWorkspace =
    (session.closePending && !waitingForCloseComposition) || Boolean(closingTab)
  const [recoveryError, setRecoveryError] = useState<string | null>(null)
  const draftsRecoveredRef = useRef(false)
  useEffect(() => {
    if (import.meta.env.VITE_MILO_PROFILE !== '1') return
    const snapshot = (event: KeyboardEvent) => {
      if (
        event.metaKey &&
        event.altKey &&
        event.shiftKey &&
        event.code === 'KeyD' &&
        !event.isComposing
      ) {
        event.preventDefault()
        void emitRuntimeSnapshot('manual').catch(console.error)
      }
    }
    window.addEventListener('keydown', snapshot)
    return () => window.removeEventListener('keydown', snapshot)
  }, [])
  useEffect(() => {
    if (import.meta.env.VITE_MILO_PROFILE !== '1' || !startupSessionRestored) return
    markLifecycle('session-restored')
    if (session.tabs.length === 0) markLifecycle('home-controls-ready')
  }, [startupSessionRestored, session.tabs.length])
  useEffect(() => {
    if (import.meta.env.VITE_MILO_PROFILE !== '1' || !startupSessionRestored) return
    const frame = requestAnimationFrame(() => {
      void emitRuntimeSnapshot('session-restored').catch(console.error)
    })
    return () => cancelAnimationFrame(frame)
  }, [startupSessionRestored])
  useEffect(() => {
    if (!startupSessionRestored || draftsRecoveredRef.current) return
    draftsRecoveredRef.current = true
    void session.recoverDrafts().catch((reason) => setRecoveryError(String(reason)))
  }, [session, startupSessionRestored])
  useEffect(() => {
    if (session.closingTabId !== null)
      document.querySelector<HTMLElement>('.close-confirmation button:last-child')?.focus()
  }, [session.closingTabId])
  const activeTabId = session.activeTabId
  useLayoutEffect(revealActiveTab, [activeTabId, homeRequested, focusMode, settings.interfaceZoom])
  const activeTab =
    activeTabId === null ? null : (session.tabs.find((tab) => tab.id === activeTabId) ?? null)
  const home = !activeTab || homeRequested
  const hasActiveDocument = !home
  const homeScroll = useRef<{ id: number; top: number } | null>(null)
  const showHome = () => {
    setSidebarDrawerOpen(false)
    if (home) return
    if (documentStageRef.current && activeTabId !== null) {
      homeScroll.current = { id: activeTabId, top: documentStageRef.current.scrollTop }
      saveDocumentScroll(activeTabId, homeScroll.current.top)
    }
    setHomeRequested(true)
  }
  const resumeDocument = () => setHomeRequested(false)
  useLayoutEffect(() => {
    if (home) return
    // WKWebView can reveal the caret while the editor regains focus. Restore
    // the reading position after the child's layout effects, only on return.
    const position = homeScroll.current
    homeScroll.current = null
    if (position && position.id === activeTabId && documentStageRef.current)
      documentStageRef.current.scrollTop = position.top
  }, [home, activeTabId])
  useLayoutEffect(() => {
    if (
      session.closePending ||
      activeTabId === null ||
      activeTab?.saveError ||
      activeTab?.externalChange
    ) {
      setHomeRequested(false)
    }
    if (activeTabId === null && startupSessionRestored) setFocusMode(false)
  }, [
    session.closePending,
    activeTabId,
    activeTab?.saveError,
    activeTab?.externalChange,
    startupSessionRestored,
  ])

  const activePresentationMode = session.document.sourceMode
    ? 'source'
    : activeTabId === null
      ? 'edit'
      : (presentationModes[activeTabId] ?? 'edit')
  const activeDocumentIsProtected =
    session.document.protectionReason !== null && !session.document.sourceMode
  const [sidebarDrawerOpen, setSidebarDrawerOpen] = useState(false)
  const sidebarVisible = sidebarResponsiveHidden ? sidebarDrawerOpen : settings.sidebarVisible
  const toggleSidebar = useCallback(() => {
    if (sidebarResponsiveHidden) setSidebarDrawerOpen((open) => !open)
    else updateWorkspaceSettings((current) => ({ sidebarVisible: !current.sidebarVisible }))
  }, [sidebarResponsiveHidden, updateWorkspaceSettings])
  const [nativeTextControlFocused, setNativeTextControlFocused] = useState(false)
  useEffect(() => {
    const update = () =>
      setNativeTextControlFocused(
        Boolean(
          document.activeElement instanceof Element &&
          document.activeElement.closest('input, textarea, [role="dialog"]'),
        ),
      )
    update()
    document.addEventListener('focusin', update)
    document.addEventListener('focusout', update)
    return () => {
      document.removeEventListener('focusin', update)
      document.removeEventListener('focusout', update)
    }
  }, [])
  const commandModalOpen =
    preferencesOpen ||
    quickOpen ||
    closeBlocksWorkspace ||
    (sidebarResponsiveHidden && sidebarDrawerOpen)
  const canFormat = Boolean(
    !home &&
    !commandModalOpen &&
    !nativeTextControlFocused &&
    activeTab &&
    activeTab.activity !== 'opening' &&
    activeTab.activity !== 'unloaded' &&
    activePresentationMode === 'edit' &&
    !activeDocumentIsProtected &&
    !activeTab.isComposing,
  )
  const canFind = Boolean(
    !home &&
    !commandModalOpen &&
    activeTab &&
    activeTab.activity !== 'opening' &&
    activeTab.activity !== 'unloaded' &&
    !activeTab.isComposing &&
    !activeDocumentIsProtected,
  )
  useEffect(() => {
    if (isTauri())
      void invoke('update_native_menu', { locale, canFormat, canFind }).catch(console.error)
  }, [locale, canFormat, canFind])
  const activeOutlineOpen =
    !home &&
    activeTabId !== null &&
    (outlineOpen[activeTabId] ?? (outlineLayout === 'inline' && !focusMode))

  const tabIdsSignature = session.tabs.map((tab) => tab.id).join(',')
  useEffect(() => {
    const openTabIds = new Set(tabIdsSignature.split(',').filter(Boolean).map(Number))
    documentViewStatesRef.current = pruneTabState(documentViewStatesRef.current, openTabIds)
    setPresentationModes((current) => pruneTabState(current, openTabIds))
    setDocumentViewStates((current) => pruneTabState(current, openTabIds))
    setOutlineOpen((current) => pruneTabState(current, openTabIds))
  }, [tabIdsSignature])

  const closePanelOutline = useCallback(
    (id: number) => {
      setOutlineOpen((current) => ({ ...current, [id]: false }))
      queueMicrotask(() => (focusMode ? focusOutlineTriggerRef : outlineToggleRef).current?.focus())
    },
    [focusMode],
  )

  const closeActiveOutline = useCallback(() => {
    if (activeTabId === null) return
    setOutlineOpen((current) =>
      current[activeTabId] ? { ...current, [activeTabId]: false } : current,
    )
  }, [activeTabId])

  const toggleFocusMode = useCallback(() => {
    closeActiveOutline()
    setFocusMode((active) => !active)
  }, [closeActiveOutline])

  const exitFocusMode = useCallback(() => {
    closeActiveOutline()
    setFocusMode(false)
  }, [closeActiveOutline])

  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return undefined
    const mediaQuery = window.matchMedia(SIDEBAR_RESPONSIVE_QUERY)
    const update = () => setSidebarResponsiveHidden(mediaQuery.matches)
    update()
    mediaQuery.addEventListener('change', update)
    return () => mediaQuery.removeEventListener('change', update)
  }, [])

  const saveDocumentScroll = useCallback(
    (tabId: DocumentTab['id'], scrollTop: number, publish = false) => {
      const viewState = { scrollTop: Math.max(0, scrollTop) }
      documentViewStatesRef.current = {
        ...documentViewStatesRef.current,
        [tabId]: viewState,
      }
      if (!publish) return
      setDocumentViewStates((current) =>
        current[tabId]?.scrollTop === viewState.scrollTop
          ? current
          : { ...current, [tabId]: viewState },
      )
    },
    [],
  )

  const selectTab = useCallback(
    (tabId: DocumentTab['id']) => {
      const stage = documentStageRef.current
      const currentTabId = previousActiveTabIdRef.current ?? session.activeTabId
      if (stage && currentTabId !== null && !homeScroll.current)
        saveDocumentScroll(currentTabId, stage.scrollTop, true)
      setHomeRequested(false)
      session.selectTab(tabId)
    },
    [saveDocumentScroll, session],
  )

  useEffect(() => {
    const documentStage = documentStageRef.current
    if (!documentStage) return
    const update = () => {
      revealActiveTab()
      // Reserve a readable article and its existing block-control rail. Larger
      // interface text needs more space before navigation becomes an inline rail.
      const available =
        documentStage.clientWidth - Math.max(760, (640 * settings.interfaceZoom) / 100) - 102
      setOutlineMaxWidth(
        Math.min(OUTLINE_MAX_WIDTH, Math.max(OUTLINE_DEFAULT_WIDTH, Math.floor(available))),
      )
      setOutlineLayout((current) => {
        // This is the actual column left after the resizable sidebar, rather
        // than the browser viewport.  It needs room for the editor rail, a
        // readable article and the inline navigation column.
        const next = available >= OUTLINE_DEFAULT_WIDTH ? 'inline' : 'drawer'
        return current === next ? current : next
      })
    }
    update()
    if (!window.ResizeObserver) return undefined
    const observer = new ResizeObserver(update)
    observer.observe(documentStage)
    return () => observer.disconnect()
  }, [settings.interfaceZoom])

  useEffect(() => {
    const stage = documentStageRef.current
    if (!stage) return undefined
    const rememberScroll = () => {
      const tabId = previousActiveTabIdRef.current
      if (tabId !== null && !homeScroll.current) saveDocumentScroll(tabId, stage.scrollTop)
    }
    stage.addEventListener('scroll', rememberScroll, { passive: true })
    return () => stage.removeEventListener('scroll', rememberScroll)
  }, [saveDocumentScroll])

  // All document panels deliberately share one physical scroll root so the
  // workspace has one stable scrollbar.  Its offset, however, is view state:
  // it belongs to the active tab and must never leak to the next document.
  // A layout effect observes the previous tab id after React has swapped the
  // visible panel, but before paint.  At that point the stage still contains
  // the previous offset, so it can be saved under the correct tab id and the
  // incoming tab's offset can be restored without a visible jump.
  useLayoutEffect(() => {
    const stage = documentStageRef.current
    const nextTabId = session.activeTabId
    const previousTabId = previousActiveTabIdRef.current

    if (nextTabId === null) {
      previousActiveTabIdRef.current = null
      if (stage) stage.scrollTop = 0
      return
    }

    if (!stage) {
      previousActiveTabIdRef.current = nextTabId
      return
    }

    if (previousTabId === null) {
      previousActiveTabIdRef.current = nextTabId
      return
    }

    if (previousTabId === nextTabId) return

    // Prefer the value cached by the passive scroll listener.  React may have
    // already hidden a much taller outgoing document, in which case the
    // browser can clamp the shared stage before this layout effect runs.
    const previousScrollTop =
      documentViewStatesRef.current[previousTabId]?.scrollTop ?? stage.scrollTop
    saveDocumentScroll(previousTabId, previousScrollTop, true)

    const nextScrollTop =
      documentViewStatesRef.current[nextTabId]?.scrollTop ??
      documentViewStates[nextTabId]?.scrollTop ??
      0
    const maxScrollTop = Math.max(0, stage.scrollHeight - stage.clientHeight)
    stage.scrollTop = Math.min(maxScrollTop, Math.max(0, nextScrollTop))
    previousActiveTabIdRef.current = nextTabId
  }, [documentViewStates, saveDocumentScroll, session.activeTabId])
  const appStyle = {
    '--editor-font-size': `${Number((15.5 * (settings.documentZoom / 100)).toFixed(2))}px`,
    '--ui-font-lg': `${Number((13 * (settings.interfaceZoom / 100)).toFixed(2))}px`,
    '--ui-font-mark': `${Number((12.5 * (settings.interfaceZoom / 100)).toFixed(2))}px`,
    '--ui-font-md': `${Number((12 * (settings.interfaceZoom / 100)).toFixed(2))}px`,
    '--ui-font-sm': `${Number((11 * (settings.interfaceZoom / 100)).toFixed(2))}px`,
    '--ui-font-xs': `${Number((10 * (settings.interfaceZoom / 100)).toFixed(2))}px`,
    '--sidebar-width': `${settings.sidebarWidth}px`,
    '--outline-width': `${outlineLayout === 'inline' ? (outlineWidthPreview ?? outlineWidth) : settings.outlineWidth}px`,
  } as CSSProperties

  useEffect(() => {
    initialLaunchFilePromiseRef.current ??= initialLaunchMarkdownFile().catch(() => null)
  }, [])

  useEffect(() => {
    if (isLoading) return
    let disposed = false
    const launchFilePromise =
      initialLaunchFilePromiseRef.current ?? initialLaunchMarkdownFile().catch(() => null)
    initialLaunchFilePromiseRef.current = launchFilePromise
    startupRestorePromiseRef.current ??= launchFilePromise.then((launchPath) =>
      restoreStartupSession(settings.startupSession, launchPath),
    )
    void startupRestorePromiseRef.current
      .then(() => {
        if (!disposed) setStartupSessionRestored(true)
      })
      .catch((reason) => {
        if (!disposed) {
          setRecoveryError(String(reason))
          setStartupSessionRestored(true)
        }
      })
    return () => {
      disposed = true
    }
  }, [isLoading, restoreStartupSession, settings.startupSession])

  useEffect(() => {
    if (!startupSessionRestored) return
    const openDocumentPaths = session.tabs.flatMap((tab) =>
      tab.document.path ? [tab.document.path] : [],
    )
    const activeDocumentPath = session.document.path
    const currentSession = settings.startupSession
    const samePaths =
      openDocumentPaths.length === currentSession.openDocumentPaths.length &&
      openDocumentPaths.every((path, index) => path === currentSession.openDocumentPaths[index])
    if (activeDocumentPath === currentSession.activeDocumentPath && samePaths) return
    setStartupSession({ activeDocumentPath, openDocumentPaths })
  }, [
    session.activeTabId,
    session.document.path,
    session.tabs,
    setStartupSession,
    settings.startupSession,
    startupSessionRestored,
  ])

  useEffect(() => {
    if (!settings.currentFolder) {
      setFolderTree(null)
      return
    }
    let disposed = false
    const force = previousFolderReload.current !== folderReload
    previousFolderReload.current = folderReload
    const viewState = sidebarStateStore.folder(settings.currentFolder)
    const showExcluded = viewState.showExcluded
    const cached = sidebarStateStore.listing(
      viewState,
      settings.currentFolder,
      viewState.showExcluded,
    )
    setFolderError(null)
    if (cached && !force) {
      setFolderTree((current) =>
        current?.path === settings.currentFolder ? current : directoryRootPreview(cached.page),
      )
      return
    }
    setFolderTree(null)
    void browseMarkdownFolder(settings.currentFolder, ...(showExcluded ? [true] : []))
      .then((tree) => {
        if (!disposed) {
          setFolderTree(tree)
          sidebarStateStore.remember(viewState, tree.path, showExcluded, {
            page: tree,
            error: null,
            failedOffset: null,
          })
          setFolderError(null)
        }
      })
      .catch((reason) => {
        if (!disposed) {
          setFolderError(
            reason instanceof Error ? reason.message : String(reason ?? copy.folderBrowseFailed),
          )
        }
      })
    return () => {
      disposed = true
    }
  }, [copy.folderBrowseFailed, folderReload, settings.currentFolder, sidebarStateStore])

  useEffect(() => {
    const path = session.document.path
    if (lastRecordedRecentPathRef.current === path) return
    lastRecordedRecentPathRef.current = path
    if (!path || settings.recentFiles[0] === path) return
    updateWorkspaceSettings((current) => ({
      recentFiles: [path, ...current.recentFiles.filter((item) => item !== path)].slice(0, 12),
    }))
  }, [session.document.path, settings, updateWorkspaceSettings])

  const clearRecent = () =>
    updateWorkspaceSettings({
      recentFiles: [],
      recentFolders: [],
    })

  const removeRecentFile = (path: string) =>
    updateWorkspaceSettings((current) => ({
      recentFiles: current.recentFiles.filter((file) => file !== path),
    }))

  const removeRecentFolder = (path: string) =>
    updateWorkspaceSettings((current) => ({
      recentFolders: current.recentFolders.filter((folder) => folder !== path),
    }))

  const fileChoosing = useRef(false)
  const chooseCurrentFolder = async () => {
    const folder = await pickMarkdownFolder()
    if (!folder) return
    setCurrentFolder(folder)
  }

  const createNewDocument = () => {
    resumeDocument()
    session.createNewDocument()
  }
  // Windows WebView focus does not always deliver O accelerators to the
  // native menu. Both entry points share one pending picker, not a time debounce.
  const chooseFileAction = async (action: () => Promise<unknown>) => {
    if (fileChoosing.current || quickChoosing.current) return
    fileChoosing.current = true
    try {
      await action()
    } finally {
      fileChoosing.current = false
    }
  }
  const openDocument = () => {
    void chooseFileAction(async () => {
      if (await session.openDocument()) {
        setSidebarDrawerOpen(false)
        resumeDocument()
      }
    })
  }
  const openFolder = () => {
    void chooseFileAction(chooseCurrentFolder)
  }
  const saveActiveDocument = () => {
    if (activeTabId !== null) void session.saveDocument(activeTabId)
  }
  const saveActiveDocumentAs = () => {
    if (activeTabId !== null) void session.saveAsDocument(activeTabId)
  }
  const openPreferences = (returnFocusTarget?: HTMLElement | null) => {
    const activeElement =
      document.activeElement instanceof HTMLElement ? document.activeElement : null
    preferencesReturnFocusRef.current =
      returnFocusTarget ??
      activeElement
        ?.closest('.application-more-menu')
        ?.querySelector<HTMLElement>('.application-more-menu__trigger') ??
      activeElement
    setPreferencesOpen(true)
  }

  const setCurrentFolder = (folder: string) => {
    updateWorkspaceSettings((current) => ({
      currentFolder: folder,
      recentFolders: [folder, ...current.recentFolders.filter((item) => item !== folder)].slice(
        0,
        8,
      ),
      sidebarVisible: true,
    }))
  }

  const openSidebarFile = async (path: string) => {
    setSidebarDrawerOpen(false)
    if (await session.openDocumentAtPath(path)) resumeDocument()
  }

  const navigateLink = useCallback(async (id: number, href: string) => {
    const session = closeSessionRef.current
    const tab = session.tabs.find((tab) => tab.id === id)
    if (!tab) return
    const link = resolveDocumentLink(href, tab.document.path)
    if (!link) return
    if (link.kind === 'external') {
      await openExternalLink(link.url)
      return
    }
    const location = {
      tabId: id,
      path: tab.document.path,
      scrollTop: documentStageRef.current?.scrollTop ?? 0,
    }
    if (link.path && !(await session.openDocumentAtPath(link.path))) return
    setNavigationHistory((history) => [...history.slice(-49), location])
    // A canonicalized native read may change the spelling of a relative path.
    const targetId = link.path ? session.getActiveTabId() : tab.id
    if (targetId !== null)
      setNavigationTarget({
        tabId: targetId,
        target: { token: ++navigationToken.current, anchor: link.anchor },
      })
  }, [])
  const navigatePanelLink = useCallback(
    (id: number, href: string) => {
      void navigateLink(id, href)
    },
    [navigateLink],
  )

  const navigateBack = async () => {
    const previous = navigationHistory.at(-1)
    if (!previous) return
    if (session.tabs.some((tab) => tab.id === previous.tabId)) session.selectTab(previous.tabId)
    else if (!previous.path || !(await session.openDocumentAtPath(previous.path))) return
    setNavigationHistory((history) => history.slice(0, -1))
    const id = session.tabs.some((tab) => tab.id === previous.tabId)
      ? previous.tabId
      : session.getActiveTabId()
    if (id !== null)
      setNavigationTarget({
        tabId: id,
        target: { token: ++navigationToken.current, scrollTop: previous.scrollTop },
      })
  }
  const quickChoosing = useRef(false)
  const focusActiveDocument = () => {
    const panel = document.getElementById(`document-panel-${session.getActiveTabId()}`)
    panel
      ?.querySelector<HTMLElement>(
        '.source-editor:not([hidden]) textarea, .document-view-host:not([hidden]) .ProseMirror',
      )
      ?.focus()
  }
  const openQuick = async () => {
    if (
      quickOpen ||
      quickChoosing.current ||
      fileChoosing.current ||
      preferencesOpen ||
      session.closePending
    )
      return
    quickChoosing.current = true
    quickReturnFocus.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null
    try {
      if (!settings.currentFolder) {
        const folder = await pickMarkdownFolder()
        if (!folder) {
          quickReturnFocus.current?.focus()
          return
        }
        setCurrentFolder(folder)
      }
      setQuickOpen(true)
    } catch (reason) {
      setFileActionError(String(reason))
      quickReturnFocus.current?.focus()
    } finally {
      quickChoosing.current = false
    }
  }
  useEffect(() => {
    const shortcuts = (event: KeyboardEvent) => {
      if (
        shortcutBlocked(event) ||
        activeTab?.isComposing ||
        preferencesOpen ||
        session.closePending
      )
        return
      if (
        (event.metaKey || event.ctrlKey) &&
        !event.altKey &&
        !event.shiftKey &&
        event.key.toLowerCase() === 'p'
      ) {
        event.preventDefault()
        void openQuick()
      }
      if (
        /Win/i.test(navigator.platform) &&
        event.ctrlKey &&
        !event.metaKey &&
        !event.altKey &&
        event.key.toLowerCase() === 'o'
      ) {
        event.preventDefault()
        if (event.shiftKey) openFolder()
        else openDocument()
      }
      if (event.ctrlKey && event.key === 'Tab' && session.tabs.length) {
        if (quickOpen) return
        event.preventDefault()
        const index = session.tabs.findIndex((tab) => tab.id === session.getActiveTabId())
        selectTab(
          session.tabs[
            (index + (event.shiftKey ? -1 : 1) + session.tabs.length) % session.tabs.length
          ].id,
        )
      }
    }
    window.addEventListener('keydown', shortcuts)
    return () => window.removeEventListener('keydown', shortcuts)
  })

  useNativeCommandListener((command) => {
    if (
      shortcutBlocked() ||
      activeTab?.isComposing ||
      preferencesOpen ||
      session.closePending ||
      fileChoosing.current ||
      quickChoosing.current
    )
      return
    switch (command) {
      case 'quick-open':
        void openQuick()
        break
      case 'new-document':
        createNewDocument()
        break
      case 'open-document':
        openDocument()
        break
      case 'save-document':
        saveActiveDocument()
        break
      case 'save-as':
        saveActiveDocumentAs()
        break
      case 'open-folder':
        openFolder()
        break
      case 'toggle-sidebar':
        toggleSidebar()
        break
      case 'toggle-focus-mode':
        toggleFocusMode()
        break
      case 'zoom-in':
        setDocumentZoom(settings.documentZoom + 10)
        break
      case 'zoom-out':
        setDocumentZoom(settings.documentZoom - 10)
        break
      case 'zoom-reset':
        setDocumentZoom(100)
        break
      case 'find-document':
        if (canFind) window.dispatchEvent(new Event('milo:find'))
        break
      case 'format-bold':
        if (canFormat) window.dispatchEvent(new CustomEvent('milo:format', { detail: 'bold' }))
        break
      case 'format-italic':
        if (canFormat) window.dispatchEvent(new CustomEvent('milo:format', { detail: 'italic' }))
        break
    }
  })

  const nativeOpenError = useNativeFileOpenListener(
    async (path) => {
      const result = await session.openNativeDocumentAtPath(path)
      if (result === true) resumeDocument()
      return result
    },
    startupSessionRestored &&
      !session.closePending &&
      session.closingTabId === null &&
      !session.saveTargetPending,
  )

  useEffect(() => {
    const handleZoomShortcut = (event: KeyboardEvent) => {
      if (
        shortcutBlocked(event) ||
        activeTab?.isComposing ||
        session.closePending ||
        !(event.metaKey || event.ctrlKey) ||
        event.altKey
      )
        return
      if (event.key === '0') {
        event.preventDefault()
        setDocumentZoom(100)
      } else if (event.key === '+' || event.key === '=') {
        event.preventDefault()
        setDocumentZoom(settings.documentZoom + 10)
      } else if (event.key === '-') {
        event.preventDefault()
        setDocumentZoom(settings.documentZoom - 10)
      }
    }
    window.addEventListener('keydown', handleZoomShortcut)
    return () => window.removeEventListener('keydown', handleZoomShortcut)
  }, [activeTab?.isComposing, session.closePending, setDocumentZoom, settings.documentZoom])

  useEffect(() => {
    const handleFocusShortcut = (event: KeyboardEvent) => {
      if (
        shortcutBlocked(event) ||
        activeTab?.isComposing ||
        session.closePending ||
        preferencesOpen
      )
        return
      if (event.key === 'Escape' && focusMode) {
        event.preventDefault()
        if (activeOutlineOpen) {
          closeActiveOutline()
          queueMicrotask(() => focusOutlineTriggerRef.current?.focus())
          return
        }
        exitFocusMode()
      }
      if (
        (event.metaKey || event.ctrlKey) &&
        !event.altKey &&
        event.shiftKey &&
        event.key.toLowerCase() === 'f'
      ) {
        event.preventDefault()
        toggleFocusMode()
      }
    }
    window.addEventListener('keydown', handleFocusShortcut)
    return () => window.removeEventListener('keydown', handleFocusShortcut)
  }, [
    activeOutlineOpen,
    activeTab?.isComposing,
    session.closePending,
    closeActiveOutline,
    exitFocusMode,
    focusMode,
    preferencesOpen,
    toggleFocusMode,
  ])

  useEffect(() => {
    const closeOutlineOnEscape = (event: KeyboardEvent) => {
      if (
        activeTabId === null ||
        event.key !== 'Escape' ||
        focusMode ||
        preferencesOpen ||
        outlineLayout !== 'drawer' ||
        !outlineOpen[activeTabId]
      )
        return
      setOutlineOpen((current) => ({ ...current, [activeTabId]: false }))
      queueMicrotask(() => outlineToggleRef.current?.focus())
    }
    window.addEventListener('keydown', closeOutlineOnEscape)
    return () => window.removeEventListener('keydown', closeOutlineOnEscape)
  }, [activeTabId, focusMode, outlineLayout, outlineOpen, preferencesOpen])

  const sidebarDocked = sidebarVisible && !sidebarResponsiveHidden
  const themes = <ThemeSwitch copy={copy} theme={colorScheme} onChange={setAppearance} />
  const sidebarToggle = (
    <IconButton
      className="application-bar__sidebar-toggle"
      aria-pressed={sidebarVisible}
      aria-expanded={sidebarResponsiveHidden ? sidebarDrawerOpen : undefined}
      aria-haspopup={sidebarResponsiveHidden ? 'dialog' : undefined}
      label={sidebarVisible ? copy.hideSidebar : copy.showSidebar}
      title={`${sidebarVisible ? copy.hideSidebar : copy.showSidebar} (${shortcut('\\').label})`}
      aria-keyshortcuts={shortcut('\\').aria}
      onClick={toggleSidebar}
    >
      <PanelLeft aria-hidden="true" size={16} strokeWidth={1.65} />
    </IconButton>
  )
  const sidebarContent = (
    <FileSidebar
      stateStore={sidebarStateStore}
      copy={copy.sidebar}
      folder={settings.currentFolder}
      activeFile={home ? null : session.document.path}
      navigation={{
        home,
        dark: colorScheme === 'dark',
        homeLabel: copy.home,
        openLabel: copy.openFile,
        settingsLabel: copy.sidebar.settings,
        toggle: sidebarDocked ? sidebarToggle : null,
        themes: !home && sidebarDocked ? themes : null,
        onHome: showHome,
        onOpen: openDocument,
        onSettings: (trigger) => {
          setSidebarDrawerOpen(false)
          openPreferences(
            sidebarResponsiveHidden
              ? (document.querySelector<HTMLButtonElement>('.application-bar__sidebar-toggle') ??
                  trigger)
              : trigger,
          )
        },
      }}
      tree={folderTree}
      folderError={folderError}
      width={settings.sidebarWidth}
      quickOpenLabel={copy.quickOpen}
      onQuickOpen={() => void openQuick()}
      onChooseFolder={openFolder}
      onRetryFolder={() => setFolderReload((version) => version + 1)}
      onClearRecent={clearRecent}
      onOpenFile={(path) => void openSidebarFile(path)}
      onOpenFolder={setCurrentFolder}
      onRemoveRecentFile={removeRecentFile}
      onRemoveRecentFolder={removeRecentFolder}
      onWidthChange={(sidebarWidth) => updateWorkspaceSettings({ sidebarWidth })}
      recentFiles={settings.recentFiles}
      recentFolders={settings.recentFolders}
    />
  )

  return (
    <main
      className={`app-shell${sidebarDocked && !focusMode ? ' app-shell--with-sidebar' : ''}${focusMode ? ' app-shell--focus-mode' : ''}${outlineLayout === 'inline' && activeOutlineOpen ? ' app-shell--inline-outline' : ''}${preferencesOpen ? ' app-shell--dialog-open' : ''}`}
      aria-label={copy.appLabel}
      data-appearance={settings.appearance}
      data-theme={colorScheme}
      data-color-scheme={colorScheme}
      data-document-font-style={settings.documentFontStyle}
      data-line-height={settings.lineHeight}
      data-reading-width={settings.readingWidth}
      lang={locale}
      style={appStyle}
    >
      {quickOpen && settings.currentFolder ? (
        <QuickOpen
          key={settings.currentFolder}
          folder={settings.currentFolder}
          label={copy.quickOpen}
          placeholder={copy.quickOpenHint}
          loading={copy.quickSearching}
          limited={copy.quickOpenLimited}
          retry={copy.retryAction}
          noResults={copy.quickOpenEmpty}
          rootLabel={copy.sidebar.currentFolder}
          keyboardHint={copy.quickOpenKeys}
          openFailed={copy.quickOpeningFailed}
          scanFailed={copy.quickScanFailed}
          formatScanError={(reason) => directoryBrowseError(reason, copy.sidebar)}
          partialSearch={copy.quickPartialSearch}
          cancelLabel={copy.editor.cancel}
          onOpen={session.openDocumentAtPath}
          onClose={() => setQuickOpen(false)}
          onClosed={(opened) => {
            if (opened) {
              resumeDocument()
              if (sidebarResponsiveHidden && sidebarDrawerOpen) {
                quickOpenedFromSidebar.current = true
                setSidebarDrawerOpen(false)
                return
              }
              if (document.querySelector('[role="dialog"], [role="alertdialog"]')) return
              focusActiveDocument()
            } else {
              const target = quickReturnFocus.current
              if (target?.isConnected) focusEditorElement(target)
              else document.querySelector<HTMLElement>('.application-bar__new-document')?.focus()
            }
          }}
        />
      ) : null}
      <header
        inert={closeBlocksWorkspace}
        className={`application-bar window-bar${hasActiveDocument ? '' : ' application-bar--home'}`}
      >
        {!sidebarDocked && sidebarToggle}
        {!activeTab && !startupSessionRestored && (
          <IconButton
            className="application-bar__new-document"
            label={copy.newDocument}
            onClick={createNewDocument}
          >
            <Plus size={16} aria-hidden="true" />
          </IconButton>
        )}
        {!home && (
          <div className="application-bar__tabs">
            {navigationHistory.length ? (
              <button
                className="navigation-back"
                type="button"
                aria-label={copy.navigateBack}
                title={copy.navigateBack}
                onClick={() => void navigateBack()}
              >
                ←
              </button>
            ) : null}
            {session.tabs.length > 0 ? (
              <nav className="tab-strip" aria-label={copy.openDocuments} role="tablist">
                {tabLabels(session.tabs, copy).map(({ tab, title, name, folder }) => (
                  <div
                    key={tab.id}
                    className={`document-tab${tab.id === session.activeTabId ? ' document-tab--active' : ''}`}
                  >
                    <button
                      type="button"
                      role="tab"
                      tabIndex={tab.id === session.activeTabId ? 0 : -1}
                      aria-selected={tab.id === session.activeTabId}
                      aria-controls={`document-panel-${tab.id}`}
                      aria-label={folder ? `${title} ${folder}` : title}
                      title={tab.document.path ?? copy.untitled}
                      onClick={() => selectTab(tab.id)}
                      onKeyDown={(event) => {
                        if (event.nativeEvent.isComposing || event.keyCode === 229) return
                        if (event.key === 'Delete' || event.key === 'Backspace') {
                          event.preventDefault()
                          session.requestCloseTab(tab.id)
                          return
                        }
                        if (
                          event.key === 'ArrowRight' ||
                          event.key === 'ArrowLeft' ||
                          event.key === 'Home' ||
                          event.key === 'End'
                        ) {
                          event.preventDefault()
                          const index = session.tabs.findIndex((item) => item.id === tab.id)
                          const target =
                            event.key === 'Home'
                              ? 0
                              : event.key === 'End'
                                ? session.tabs.length - 1
                                : (index +
                                    (event.key === 'ArrowRight' ? 1 : -1) +
                                    session.tabs.length) %
                                  session.tabs.length
                          selectTab(session.tabs[target].id)
                          document
                            .querySelector<HTMLButtonElement>(
                              `[aria-controls="document-panel-${session.tabs[target].id}"]`,
                            )
                            ?.focus()
                        }
                      }}
                    >
                      <FileText
                        aria-hidden="true"
                        className="document-tab__icon"
                        size={14}
                        strokeWidth={1.7}
                      />
                      <span className="document-tab__dirty" aria-hidden="true">
                        {tab.document.isDirty ? '•' : ''}
                      </span>
                      <span className="document-tab__title">
                        <DocumentTabName title={name} />
                        {folder && <small className="document-tab__path">{folder}</small>}
                      </span>
                      {tab.saveError || tab.externalChange ? (
                        <span
                          className="document-tab__warning"
                          aria-label={tab.saveError ? copy.saveFailed : copy.externalChange}
                        >
                          !
                        </span>
                      ) : null}
                    </button>
                    <button
                      className="document-tab__close"
                      tabIndex={tab.id === session.activeTabId ? 0 : -1}
                      type="button"
                      aria-label={copy.closeDocument(title)}
                      onClick={() => session.requestCloseTab(tab.id)}
                    >
                      <X aria-hidden="true" size={13} strokeWidth={1.8} />
                    </button>
                  </div>
                ))}
              </nav>
            ) : null}
            {session.tabs.length > 1 && (
              <div className="tab-switcher" data-many={session.tabs.length > 3}>
                <ActionMenu
                  label={copy.openDocuments}
                  icon={<ChevronDown size={15} aria-hidden="true" />}
                  actions={() =>
                    session.tabs.map((tab) => ({
                      label: tab.document.path ?? `${copy.untitled} · ${tab.id}`,
                      checked: tab.id === activeTabId,
                      onSelect: () => selectTab(tab.id),
                    }))
                  }
                />
              </div>
            )}
            <IconButton
              className="application-bar__new-document"
              label={copy.newDocument}
              onClick={createNewDocument}
            >
              <Plus aria-hidden="true" size={16} strokeWidth={1.8} />
            </IconButton>
          </div>
        )}
        <div className="window-bar__actions">
          {home && (
            <>
              {activeTab && (
                <button className="resume-document" type="button" onClick={resumeDocument}>
                  <ArrowLeft size={15} aria-hidden="true" />
                  {copy.resume}
                </button>
              )}
              {themes}
            </>
          )}
          {hasActiveDocument ? (
            <div className="application-bar__group application-bar__group--primary">
              <ModeSwitch
                disabled={!hasActiveDocument}
                sourceLabel={copy.source}
                editLabel={copy.edit}
                mode={activePresentationMode}
                readLabel={copy.read}
                onChange={(mode) => {
                  if (activeTabId === null) return
                  const id = activeTabId
                  if (Boolean(activeTab?.document.sourceMode) === (mode === 'source')) {
                    setPresentationModes((current) => ({ ...current, [id]: mode }))
                    return
                  }
                  void session.setSourceMode(id, mode === 'source').then((changed) => {
                    if (changed)
                      setPresentationModes((current) => ({
                        ...current,
                        [id]: mode === 'source' ? 'edit' : mode,
                      }))
                  })
                }}
              />
            </div>
          ) : null}
          <div className="application-bar__group application-bar__group--layout">
            {!home && activeTabId !== null && !focusMode && !activeDocumentIsProtected ? (
              <OutlineToggle
                buttonRef={outlineToggleRef}
                expanded={activeOutlineOpen}
                label={copy.editor.outline}
                tooltipLabel={activeOutlineOpen ? copy.editor.closeOutline : copy.openOutline}
                onClick={() =>
                  setOutlineOpen((current) => ({
                    ...current,
                    [activeTabId]: !(
                      current[activeTabId] ??
                      (!focusMode && outlineLayout === 'inline')
                    ),
                  }))
                }
              />
            ) : null}
            {hasActiveDocument ? (
              <IconButton
                aria-pressed={focusMode}
                className="application-bar__focus-toggle"
                label={focusMode ? copy.exitFocusMode : copy.enterFocusMode}
                title={`${focusMode ? copy.exitFocusMode : copy.enterFocusMode} (${shortcut('F', { shift: true }).label})`}
                aria-keyshortcuts={shortcut('F', { shift: true }).aria}
                onClick={toggleFocusMode}
              >
                <Scan aria-hidden="true" size={16} strokeWidth={1.65} />
              </IconButton>
            ) : null}
          </div>
          <div className="preferences-menu application-bar__group application-bar__group--overflow">
            <ApplicationMoreMenu
              fileActions={[
                ...(hasActiveDocument
                  ? exportFormats.map((format) => ({
                      label: {
                        html: copy.exportHTML,
                        pdfFile: copy.exportPDFFile,
                        pdf: copy.exportPDF,
                      }[format],
                      icon:
                        format !== 'pdf' ? (
                          <FileDown aria-hidden="true" size={15} />
                        ) : (
                          <Printer aria-hidden="true" size={15} />
                        ),
                      disabled: activeTab?.isComposing || exportBusy,
                      onSelect: () => {
                        try {
                          const snapshot = session.captureDocument(activeTab!.id)
                          if (exportJob.current) return
                          const job = { controller: new AbortController(), committing: false }
                          exportJob.current = job
                          setExportBusy(true)
                          setFileActionError(null)
                          setFileActionNotice(null)
                          setExportProgress({ stage: 'check', cancellable: true })
                          void import('../export/exportActions')
                            .then(({ exportSnapshot }) =>
                              exportSnapshot(snapshot, format, confirmExportLinks, {
                                locale,
                                signal: job.controller.signal,
                                onProgress: (progress) => {
                                  if (exportJob.current !== job) return
                                  job.committing = !progress.cancellable
                                  // Commit actual phase/count changes before the next
                                  // task boundary; WebKit can otherwise coalesce them.
                                  flushSync(() => setExportProgress(progress))
                                },
                              }),
                            )
                            .then((result) => {
                              if (exportJob.current === job && result === 'cancelled')
                                setFileActionNotice(copy.exportCancelled)
                            })
                            .catch((reason) => {
                              if (exportJob.current === job) setFileActionError(String(reason))
                            })
                            .finally(() => {
                              if (exportJob.current !== job) return
                              exportJob.current = null
                              setExportBusy(false)
                              setExportProgress(null)
                            })
                        } catch (reason) {
                          setFileActionError(String(reason))
                        }
                      },
                    }))
                  : []),
                ...(!home && activeTab?.document.path
                  ? [
                      {
                        label: copy.revealInFinder,
                        icon: <FolderOpen aria-hidden="true" size={15} />,
                        onSelect: () => {
                          const path = activeTab.document.path!
                          void revealItemInDir(path).catch((reason) =>
                            setFileActionError(`${copy.revealInFinder}: ${String(reason)}`),
                          )
                        },
                      },
                      {
                        label: copy.copyFilePath,
                        icon: <Copy aria-hidden="true" size={15} />,
                        onSelect: () => {
                          const path = activeTab.document.path!
                          void (
                            navigator.clipboard
                              ? navigator.clipboard.writeText(path)
                              : Promise.reject(new Error(copy.editor.copyFailed))
                          )
                            .then(() => setFileActionNotice(copy.editor.copied))
                            .catch(() => setFileActionError(copy.editor.copyFailed))
                        },
                      },
                    ]
                  : []),
              ]}
              layoutActions={[
                ...(!home
                  ? [
                      {
                        label: copy.home,
                        icon: <History size={15} aria-hidden="true" />,
                        onSelect: showHome,
                      },
                    ]
                  : []),
                {
                  label: sidebarVisible ? copy.hideSidebar : copy.showSidebar,
                  icon: sidebarVisible ? (
                    <PanelLeftClose aria-hidden="true" size={15} />
                  ) : (
                    <PanelLeftOpen aria-hidden="true" size={15} />
                  ),
                  onSelect: toggleSidebar,
                },
                ...(!home && activeTabId !== null && !activeDocumentIsProtected
                  ? [
                      {
                        label: activeOutlineOpen ? copy.editor.closeOutline : copy.openOutline,
                        icon: <ListTree aria-hidden="true" size={15} />,
                        onSelect: () =>
                          setOutlineOpen((current) => ({
                            ...current,
                            [activeTabId]: !activeOutlineOpen,
                          })),
                      },
                    ]
                  : []),
                ...(hasActiveDocument
                  ? [
                      {
                        label: focusMode ? copy.exitFocusMode : copy.enterFocusMode,
                        icon: <Focus aria-hidden="true" size={15} />,
                        shortcut: shortcut('F', { shift: true }).label,
                        ariaShortcut: shortcut('F', { shift: true }).aria,
                        onSelect: toggleFocusMode,
                      },
                    ]
                  : []),
              ]}
              dismissed={focusMode}
              labels={{
                more: copy.moreActions,
                open: `${copy.openDocument}…`,
                openFolder: `${copy.openFolder}…`,
                saveAs: `${copy.saveAs}…`,
                settings: `${copy.sidebar.settings}…`,
              }}
              onOpen={openDocument}
              onOpenFolder={openFolder}
              onOpenSettings={(trigger) => openPreferences(trigger)}
              onSaveAs={saveActiveDocumentAs}
              saveAsDisabled={
                !hasActiveDocument || session.activity !== 'idle' || activeDocumentIsProtected
              }
              shortcuts={{
                open: shortcut('O').label,
                openFolder: shortcut('O', { shift: true }).label,
                saveAs: shortcut('S', { shift: true }).label,
              }}
            />
          </div>
        </div>
      </header>
      <section inert={closeBlocksWorkspace} className="app-workspace">
        {sidebarDocked ? sidebarContent : null}
        <SidebarDrawer
          open={sidebarResponsiveHidden && sidebarDrawerOpen && !focusMode && !closeBlocksWorkspace}
          onOpenChange={setSidebarDrawerOpen}
          label={copy.sidebar.currentFolder}
          closeLabel={copy.hideSidebar}
          container={preferencesDialogMount}
          onClosed={() => {
            if (!quickOpenedFromSidebar.current) return false
            quickOpenedFromSidebar.current = false
            if (!document.querySelector('[role="dialog"], [role="alertdialog"]'))
              focusActiveDocument()
            return true
          }}
        >
          {sidebarContent}
        </SidebarDrawer>
        {folderError && !sidebarVisible ? (
          <div className="folder-error" role="status">
            {directoryBrowseError(folderError, copy.sidebar)}
            <button
              className="action-button"
              type="button"
              onClick={() => setFolderReload((version) => version + 1)}
            >
              {copy.sidebar.retry}
            </button>
          </div>
        ) : null}
        <section
          className={`document-area${home ? ' document-area--home' : ''}${activeTab || !startupSessionRestored ? '' : ' document-area--empty'}${startupSessionRestored ? '' : ' document-area--restoring'}`}
          aria-busy={!startupSessionRestored}
          aria-label={copy.currentDocument}
        >
          {focusMode ? (
            <button className="focus-mode-exit" type="button" onClick={exitFocusMode}>
              {copy.exitFocusMode} · Esc
            </button>
          ) : null}
          {focusMode && activeTabId !== null && !activeDocumentIsProtected ? (
            <Tooltip content={copy.openOutline} disabled={activeOutlineOpen}>
              <button
                ref={focusOutlineTriggerRef}
                aria-controls="outline-drawer"
                aria-expanded={activeOutlineOpen}
                aria-label={copy.openOutline}
                className="focus-mode-outline-trigger"
                type="button"
                onClick={() =>
                  setOutlineOpen((current) => ({
                    ...current,
                    [activeTabId]: !(
                      current[activeTabId] ??
                      (!focusMode && outlineLayout === 'inline')
                    ),
                  }))
                }
              >
                <ListTree aria-hidden="true" size={16} strokeWidth={1.8} />
              </button>
            </Tooltip>
          ) : null}
          {home && startupSessionRestored && (
            <RecentDocuments
              copy={copy}
              paths={settings.recentFiles}
              tabs={session.tabs}
              cards={homeCards}
              onShowList={() => setHomeCards(false)}
              onCreate={createNewDocument}
              onChooseFile={openDocument}
              onChooseFolder={openFolder}
              onOpen={(path) => void openSidebarFile(path)}
            />
          )}
          <section className="document-stage" ref={documentStageRef} tabIndex={-1} inert={home}>
            {session.tabs.map((tab) => (
              <DocumentPanel
                onNavigateLink={navigatePanelLink}
                navigationTarget={
                  navigationTarget?.tabId === tab.id ? navigationTarget.target : undefined
                }
                key={tab.id}
                tab={tab}
                errorInDialog={tab.id === session.closingTabId}
                feedbackMount={feedbackMount}
                actions={panelActions}
                copy={copy}
                title={displayDocumentTitle(tab, copy)}
                active={tab.id === session.activeTabId}
                suspended={home && tab.id === activeTabId}
                outlineLayout={focusMode || !activeOutlineOpen ? 'drawer' : outlineLayout}
                outlineOpen={tab.id === activeTabId && activeOutlineOpen}
                presentationMode={
                  tab.document.sourceMode ? 'source' : (presentationModes[tab.id] ?? 'edit')
                }
                onCloseOutline={closePanelOutline}
                outlineDrawerMount={outlineDrawerMount}
                outlineInlineMount={outlineInlineMount}
                contextualOverlayMount={contextualOverlayMount}
              />
            ))}
          </section>
          <div className="document-feedback-layer" ref={setFeedbackMount} />
          {/* Share the stage's grid tracks, but not its scrolling coordinate
              space. The available grid row bounds the outline at every size. */}
          <div
            ref={setOutlineInlineMount}
            className="outline-inline-layer"
            hidden={focusMode || outlineLayout !== 'inline' || !activeTab || !activeOutlineOpen}
          >
            <OutlineResizeHandle
              label={copy.outlineWidth}
              width={outlineWidthPreview ?? outlineWidth}
              maxWidth={outlineMaxWidth}
              onPreview={setOutlineWidthPreview}
              onCommit={(outlineWidth) => updateWorkspaceSettings({ outlineWidth })}
            />
          </div>
          {/* Keep the drawer portal in the non-scrolling document-area layer.
              WKWebView can expose a root-grid overlay in the AX tree without
              reliably painting it above the document-stage compositor. */}
          <div ref={setOutlineDrawerMount} className="outline-drawer-layer" />
          <div ref={setPreferencesDialogMount} className="preferences-dialog-layer" />
        </section>
        {!home && activeTab ? (
          <DocumentContext
            copy={copy}
            themes={sidebarDocked ? null : themes}
            zoom={settings.documentZoom}
            onPreferences={openPreferences}
            document={activeTab.document}
            folder={settings.currentFolder}
            onSave={saveActiveDocument}
            saveDisabled={
              activeTab.activity !== 'idle' ||
              (activeTab.document.protectionReason !== null && !activeTab.document.sourceMode)
            }
            tab={activeTab}
          />
        ) : null}
      </section>
      <div ref={setContextualOverlayMount} className="contextual-overlay-layer" />
      <ExportLinkConfirmation links={exportLinks} copy={copy} onDecision={resolveExportLinks} />
      {exportProgress ? (
        <ExportProgress
          progress={exportProgress}
          copy={copy}
          onCancel={() => {
            const job = exportJob.current
            if (!job || job.committing) return
            job.controller.abort()
            resolveExportLinks(false)
          }}
        />
      ) : null}
      <PreferencesDialog
        homeView={{
          cards: homeCards,
          cardsLabel: copy.cards,
          listLabel: copy.list,
          label: copy.homePreview,
          onChange: setHomeCards,
        }}
        appearance={settings.appearance}
        copy={{
          appearance: copy.appearance,
          appearanceSection: copy.preferencesAppearance,
          close: copy.closePreferences,
          dark: copy.dark,
          documentFont: copy.documentFont,
          editingSection: copy.preferencesReading,
          decreaseDocumentSize: copy.decreaseZoom,
          decreaseInterfaceSize: copy.decreaseInterfaceSize,
          displaySection: copy.preferencesDisplay,
          documentSize: copy.zoom,
          increaseDocumentSize: copy.increaseZoom,
          increaseInterfaceSize: copy.increaseInterfaceSize,
          interfaceSize: copy.interfaceSize,
          language: copy.language,
          lineHeight: copy.lineHeight,
          lineHeightCompact: copy.lineHeightCompact,
          lineHeightRelaxed: copy.lineHeightRelaxed,
          lineHeightStandard: copy.lineHeightStandard,
          light: copy.light,
          system: copy.system,
          readingSerif: copy.readingSerif,
          readingWidth: copy.readingWidth,
          readingWidthNarrow: copy.readingWidthNarrow,
          readingWidthStandard: copy.readingWidthStandard,
          readingWidthWide: copy.readingWidthWide,
          systemSans: copy.systemSans,
          title: copy.preferences,
          warm: copy.warm,
        }}
        documentZoom={settings.documentZoom}
        documentFontStyle={settings.documentFontStyle}
        error={settingsError}
        interfaceZoom={settings.interfaceZoom}
        lineHeight={settings.lineHeight}
        locale={settings.locale}
        onAppearanceChange={setAppearance}
        onDocumentZoomChange={setDocumentZoom}
        onDocumentFontStyleChange={setDocumentFontStyle}
        onInterfaceZoomChange={setInterfaceZoom}
        onLocaleChange={setLocale}
        onLineHeightChange={setLineHeight}
        onOpenChange={setPreferencesOpen}
        onReadingWidthChange={setReadingWidth}
        open={preferencesOpen}
        portalContainer={preferencesDialogMount}
        readingWidth={settings.readingWidth}
        returnFocusRef={preferencesReturnFocusRef}
        theme={colorScheme}
      />
      {session.closePending && session.closeWaiting ? (
        <div className="document-notice document-close-wait" role="status">
          <span>
            {waitingForCloseComposition ? copy.finishInputBeforeClose : copy.savingBeforeClose}
          </span>
          <button
            type="button"
            onClick={() => {
              session.cancelCloseTab()
              void nativeClose.cancel().catch(() => undefined)
            }}
          >
            {copy.keepEditing}
          </button>
        </div>
      ) : fileActionNotice ? (
        <div className="document-notice" role="status">
          {fileActionNotice}
        </div>
      ) : null}
      {fileActionError ? (
        <div className="document-error" role="alert">
          <span>{fileActionError}</span>
          <button type="button" onClick={() => setFileActionError(null)}>
            {copy.editor.cancel}
          </button>
        </div>
      ) : null}
      {session.openError ? (
        <div className="document-error" role="alert">
          {session.openError}
        </div>
      ) : null}
      {recoveryError || nativeOpenError ? (
        <div className="document-error" role="alert">
          {recoveryError ?? nativeOpenError}
        </div>
      ) : null}
      {closingTab ? (
        <section
          className="close-confirmation"
          role="alertdialog"
          aria-modal="true"
          onKeyDown={(event) => {
            if (event.key === 'Escape' && !session.discardPending) {
              session.cancelCloseTab()
              void nativeClose.cancel().catch(() => undefined)
            }
            if (event.key === 'Tab') {
              const buttons = [
                ...event.currentTarget.querySelectorAll<HTMLElement>(
                  'button:not(:disabled), summary',
                ),
              ]
              const index = buttons.indexOf(document.activeElement as HTMLElement)
              event.preventDefault()
              buttons[
                (index + (event.shiftKey ? -1 : 1) + buttons.length) % buttons.length
              ]?.focus()
            }
          }}
          aria-labelledby="close-confirmation-title"
        >
          <strong id="close-confirmation-title">
            {copy.closeConfirmation(displayDocumentTitle(closingTab, copy))}
          </strong>
          {closingTab.saveError ? (
            <SaveErrorMessage error={closingTab.saveError} copy={copy} />
          ) : (
            <span>{closingTab.error ?? copy.unsavedChanges}</span>
          )}
          {session.closePending ? (
            <small role="status">
              {copy.closeRemainingDocuments(
                session.tabs.filter(
                  (tab) =>
                    tab.document.isDirty ||
                    tab.isComposing ||
                    tab.saveError ||
                    Boolean(tab.error && tab.document.recoveryId) ||
                    tab.activity === 'saving',
                ).length,
              )}
            </small>
          ) : null}
          {closingTab.saveError ? (
            <button
              className="action-button"
              type="button"
              disabled={session.closeSavePending}
              onClick={() => void session.saveAsDocument(closingTab.id)}
            >
              {copy.saveAs}
            </button>
          ) : null}
          <div className="close-confirmation__actions">
            <button
              className="action-button action-button--danger"
              type="button"
              disabled={closingTab.activity === 'saving' || session.closeSavePending}
              onClick={() => void session.discardAndCloseTab()}
            >
              {copy.discardChanges}
            </button>
            <button
              className="action-button action-button--primary"
              type="button"
              disabled={
                closingTab.isComposing ||
                closingTab.activity === 'saving' ||
                session.closeSavePending
              }
              onClick={() => void session.saveAndCloseTab()}
            >
              {closingTab.saveError ? copy.retryAction : copy.saveAndClose}
            </button>
            <button
              className="action-button"
              type="button"
              disabled={session.discardPending}
              onClick={() => {
                session.cancelCloseTab()
                void nativeClose.cancel().catch(() => undefined)
              }}
            >
              {copy.keepEditing}
            </button>
          </div>
        </section>
      ) : null}
    </main>
  )
}
