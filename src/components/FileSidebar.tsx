import lightPenguin from '../assets/penguin-light.png?no-inline'
import darkPenguin from '../assets/penguin-dark.png?no-inline'
import { shortcut } from '../lib/shortcut'
import { DirectoryRows } from './directoryRows'
import { fileName } from '../file-system/filePath'
import { WindowedDirectoryTree } from './WindowedDirectoryTree'
import { appendDirectoryChildren } from './mergeDirectoryPage'
import {
  ChevronRight,
  Eraser,
  FileText,
  Folder,
  FolderOpen,
  RefreshCw,
  Search,
  History,
  Settings,
  X,
} from 'lucide-react'
import {
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
  useEffect,
  type ReactNode,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react'

import { directoryBrowseError } from '../file-system/directoryBrowseError'
import { ActionMenu } from './ActionMenu'
import { IconButton } from './IconButton'
import { SidebarStateStore, type FolderViewState } from './sidebarState'
import {
  browseMarkdownFolder,
  validateMarkdownDirectory,
  type MarkdownTreeNode,
} from '../file-system/nativeMarkdownFile'
import { SIDEBAR_MAX_WIDTH, SIDEBAR_MIN_WIDTH } from '../settings/applicationSettings'

type FileSidebarProps = {
  navigation?: {
    home: boolean
    dark: boolean
    homeLabel: string
    settingsLabel: string
    openLabel: string
    toggle: ReactNode
    themes: ReactNode
    onHome: () => void
    onOpen: () => void
    onSettings: (trigger: HTMLButtonElement) => void
  }
  activeFile: string | null
  stateStore?: SidebarStateStore
  copy: {
    changeFolder: string
    chooseFolder: string
    currentFolder: string
    empty: string
    pageExpired: string
    entryLimit: string
    byteLimit: string
    emptyDirectory: string
    showExcluded: string
    folderActions: string
    filterDescription: string
    refreshDirectory: (name: string) => string
    loadMore: string
    retry: string
    refresh?: string
    loadingFolder: string
    folderWidth: string
    emptyRecent: string
    clearRecent: string
    clearRecentHint: string
    recent: string
    recentLabel: string
    removeRecent: (name: string) => string
    workspace: string
  }
  folder: string | null
  folderError?: string | null
  onRetryFolder?: () => void
  onChooseFolder: () => void
  onClearRecent: () => void
  onOpenFile: (path: string) => void
  onOpenFolder: (path: string) => void
  onRemoveRecentFile: (path: string) => void
  onRemoveRecentFolder: (path: string) => void
  onWidthChange: (width: number) => void
  recentFiles: string[]
  recentFolders: string[]
  tree: MarkdownTreeNode | null
  width: number
  quickOpenLabel?: string
  onQuickOpen?: () => void
}

export function FileSidebar(props: FileSidebarProps) {
  const [localStore] = useState(() => new SidebarStateStore())
  return (
    <FileSidebarView
      key={props.folder ?? ''}
      {...props}
      stateStore={props.stateStore ?? localStore}
    />
  )
}

function FileSidebarView({
  activeFile,
  navigation,
  copy,
  stateStore,
  folder,
  folderError = null,
  onChooseFolder,
  onRetryFolder,
  onClearRecent,
  onOpenFile,
  onOpenFolder,
  onRemoveRecentFile,
  onRemoveRecentFolder,
  onWidthChange,
  recentFiles,
  recentFolders,
  tree,
  width,
  quickOpenLabel,
  onQuickOpen,
}: FileSidebarProps & { stateStore: SidebarStateStore }) {
  const [viewState] = useState(() => stateStore.folder(folder))
  const [rows] = useState(() => new DirectoryRows(folder ?? ''))
  const [collapsed, setCollapsed] = useState(false)
  const [showExcluded, setShowExcluded] = useState(viewState.showExcluded)
  const [refreshVersion, setRefreshVersion] = useState(0)
  const sidebarRef = useRef<HTMLElement>(null)
  const cancelResize = useRef<(() => void) | null>(null)
  useLayoutEffect(() => () => cancelResize.current?.(), [])
  const recentSummaryRef = useRef<HTMLElement>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const ready = !folder || tree?.path === folder
  useLayoutEffect(() => {
    if (ready && scrollRef.current) scrollRef.current.scrollTop = viewState.scrollTop
  }, [viewState, ready])

  const commitVisualWidth = (nextWidth: number) => {
    const clampedWidth = Math.min(
      SIDEBAR_MAX_WIDTH,
      Math.max(SIDEBAR_MIN_WIDTH, Math.round(nextWidth)),
    )
    sidebarRef.current?.style.setProperty('width', `${clampedWidth}px`)
    document
      .querySelector<HTMLElement>('.app-shell')
      ?.style.setProperty('--sidebar-width', `${clampedWidth}px`)
    return clampedWidth
  }

  const startResize = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return
    cancelResize.current?.()
    event.preventDefault()
    event.currentTarget.focus()

    const measuredWidth = sidebarRef.current?.getBoundingClientRect().width ?? 0
    const initialWidth = measuredWidth > 0 ? measuredWidth : width
    const initialX = event.clientX
    let nextWidth = initialWidth

    const applyWidth = (clientX: number) => {
      nextWidth = commitVisualWidth(initialWidth + clientX - initialX)
    }
    const pointer = event.pointerId
    const onPointerMove = (moveEvent: PointerEvent) => {
      if (moveEvent.pointerId === pointer) applyWidth(moveEvent.clientX)
    }
    const cleanup = () => {
      window.removeEventListener('pointermove', onPointerMove)
      window.removeEventListener('pointerup', stopResize)
      window.removeEventListener('pointercancel', cancel)
      window.removeEventListener('blur', cancel)
      cancelResize.current = null
    }
    const cancel = () => {
      cleanup()
      commitVisualWidth(width)
    }
    const stopResize = (up: PointerEvent) => {
      if (up.pointerId !== pointer) return
      cleanup()
      onWidthChange(nextWidth)
    }

    cancelResize.current = cancel
    window.addEventListener('pointermove', onPointerMove)
    window.addEventListener('pointerup', stopResize)
    window.addEventListener('pointercancel', cancel)
    window.addEventListener('blur', cancel)
  }

  const resizeWithKeyboard = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
    event.preventDefault()
    const direction = event.key === 'ArrowLeft' ? -1 : 1
    const nextWidth = commitVisualWidth(width + direction * (event.shiftKey ? 32 : 8))
    onWidthChange(nextWidth)
  }

  return (
    <aside
      ref={sidebarRef}
      className={`file-sidebar${onQuickOpen ? ' file-sidebar--quick-open' : ''}`}
      aria-label={copy.currentFolder}
      style={{ width }}
    >
      <div className="file-sidebar__navigation">
        <div className="file-sidebar__top">{navigation?.toggle}</div>
        <button
          type="button"
          className="file-sidebar__brand"
          title={navigation?.homeLabel}
          onClick={navigation?.onHome}
        >
          <img
            className="file-sidebar__brand-mark"
            src={navigation?.dark ? darkPenguin : lightPenguin}
            width={38}
            height={23}
            alt=""
            aria-hidden="true"
            draggable={false}
          />
          Milo
        </button>
        {onQuickOpen ? (
          <button
            type="button"
            tabIndex={0}
            className="file-sidebar__quick-open"
            aria-label={quickOpenLabel}
            aria-keyshortcuts={shortcut('P').aria}
            title={`${quickOpenLabel} (${shortcut('P').label})`}
            onClick={onQuickOpen}
          >
            <Search aria-hidden="true" size={14} />
            <span>{quickOpenLabel}</span>
            <kbd aria-hidden="true">{shortcut('P').label}</kbd>
          </button>
        ) : null}
        <section
          className="file-sidebar__section file-sidebar__recent"
          aria-label={copy.recentLabel}
        >
          <div className="file-sidebar__recent-header">
            {navigation && (
              <button
                className="file-sidebar__home"
                type="button"
                aria-current={navigation.home ? 'page' : undefined}
                onClick={navigation.onHome}
              >
                <History size={15} aria-hidden="true" />
                {navigation.homeLabel}
              </button>
            )}
            <details
              open={viewState.recentOpen}
              onToggle={(event) => {
                viewState.recentOpen = event.currentTarget.open
              }}
            >
              <summary
                aria-label={copy.recentLabel}
                title={copy.recentLabel}
                ref={recentSummaryRef}
                className="file-sidebar__section-header"
              >
                <ChevronRight aria-hidden="true" size={13} />
              </summary>
              {recentFiles.length === 0 && recentFolders.length === 0 ? (
                <p className="file-sidebar__empty-note">{copy.emptyRecent}</p>
              ) : null}
              {recentFiles.map((path) => (
                <div className="file-sidebar__recent-item" key={path}>
                  <button
                    aria-current={path === activeFile ? 'page' : undefined}
                    className="file-sidebar__recent-open"
                    title={path}
                    type="button"
                    onClick={() => onOpenFile(path)}
                  >
                    <FileText aria-hidden="true" size={14} strokeWidth={1.6} />
                    <span>{fileName(path)}</span>
                  </button>
                  <button
                    aria-label={copy.removeRecent(fileName(path))}
                    className="file-sidebar__recent-remove"
                    title={copy.removeRecent(fileName(path))}
                    type="button"
                    onClick={() => onRemoveRecentFile(path)}
                  >
                    <X aria-hidden="true" size={12} strokeWidth={1.8} />
                  </button>
                </div>
              ))}
              {recentFolders.map((path) => (
                <div className="file-sidebar__recent-item" key={path}>
                  <button
                    className="file-sidebar__recent-open"
                    title={path}
                    type="button"
                    onClick={() => onOpenFolder(path)}
                  >
                    <Folder aria-hidden="true" size={14} strokeWidth={1.6} />
                    <span>{fileName(path)}</span>
                  </button>
                  <button
                    aria-label={copy.removeRecent(fileName(path))}
                    className="file-sidebar__recent-remove"
                    title={copy.removeRecent(fileName(path))}
                    type="button"
                    onClick={() => onRemoveRecentFolder(path)}
                  >
                    <X aria-hidden="true" size={12} strokeWidth={1.8} />
                  </button>
                </div>
              ))}
              {recentFiles.length > 0 || recentFolders.length > 0 ? (
                <div className="file-sidebar__clear-recent">
                  <IconButton
                    label={copy.clearRecent}
                    title={`${copy.clearRecent} · ${copy.clearRecentHint}`}
                    onClick={() => {
                      onClearRecent()
                      recentSummaryRef.current?.focus()
                    }}
                  >
                    <Eraser aria-hidden="true" size={15} />
                  </IconButton>
                </div>
              ) : null}
            </details>
          </div>
        </section>
        {navigation && (
          <button
            className="file-sidebar__open"
            type="button"
            aria-keyshortcuts={shortcut('O').aria}
            onClick={navigation.onOpen}
          >
            <FileText size={15} aria-hidden="true" />
            {navigation.openLabel}
            <kbd aria-hidden="true">{shortcut('O').label}</kbd>
          </button>
        )}
      </div>
      <div
        className="file-sidebar__body"
        ref={scrollRef}
        onScroll={(event) => {
          if (ready) viewState.scrollTop = event.currentTarget.scrollTop
        }}
      >
        <section
          className="file-sidebar__section file-sidebar__workspace"
          aria-label={copy.workspace}
        >
          <header className="file-sidebar__section-header">
            <span>{copy.workspace}</span>
            <IconButton
              label={copy.chooseFolder}
              title={`${copy.chooseFolder} (${shortcut('O', { shift: true }).label})`}
              aria-keyshortcuts={shortcut('O', { shift: true }).aria}
              onClick={onChooseFolder}
            >
              <FolderOpen aria-hidden="true" size={15} strokeWidth={1.65} />
            </IconButton>
          </header>
          {folder ? (
            <div className="file-sidebar__workspace-row">
              <button
                className="file-sidebar__folder-link"
                type="button"
                title={folder}
                aria-expanded={!collapsed}
                onClick={() => setCollapsed((value) => !value)}
              >
                <ChevronRight aria-hidden="true" size={13} />
                <FolderOpen aria-hidden="true" size={15} strokeWidth={1.65} />
                <strong title={folder}>{fileName(folder)}</strong>
              </button>
              <div className="file-sidebar__folder-actions">
                <IconButton
                  label={copy.refresh ?? 'Refresh folder'}
                  onClick={() => {
                    if (tree?.path === folder) setRefreshVersion((version) => version + 1)
                    else onRetryFolder?.()
                  }}
                >
                  <RefreshCw aria-hidden="true" size={15} />
                </IconButton>
                <ActionMenu
                  label={copy.folderActions}
                  actions={[
                    {
                      label: copy.showExcluded,
                      checked: showExcluded,
                      description: copy.filterDescription,
                      onSelect: () => {
                        viewState.showExcluded = !showExcluded
                        setShowExcluded(!showExcluded)
                      },
                    },
                  ]}
                />
              </div>
            </div>
          ) : null}
          {folderError ? (
            <p className="file-sidebar__empty-note" role="status">
              {directoryBrowseError(folderError, copy)}
              {onRetryFolder ? (
                <button className="action-button" type="button" onClick={onRetryFolder}>
                  {copy.retry}
                </button>
              ) : null}
            </p>
          ) : !folder ? (
            <div className="file-sidebar__empty">
              <p>{copy.empty}</p>
            </div>
          ) : tree?.path === folder ? (
            <div className="file-sidebar__tree" hidden={collapsed}>
              <DirectoryListing
                key={folder}
                rows={rows}
                node={tree}
                activeFile={activeFile}
                showExcluded={showExcluded}
                refreshVersion={refreshVersion}
                reload={showExcluded}
                viewState={viewState}
                stateStore={stateStore}
              />
              <WindowedDirectoryTree
                model={rows}
                copy={copy}
                onOpenFile={onOpenFile}
                activeFile={activeFile}
                initialScrollTop={viewState.scrollTop}
              />
            </div>
          ) : (
            <p className="file-sidebar__empty-note" role="status">
              {copy.loadingFolder}
            </p>
          )}
        </section>
        {recentFolders
          .filter((path) => path !== folder)
          .map((path) => (
            <button
              key={path}
              type="button"
              className="file-sidebar__folder-link"
              title={path}
              onClick={() => onOpenFolder(path)}
            >
              <ChevronRight size={13} aria-hidden="true" />
              <Folder size={15} aria-hidden="true" />
              <span>{fileName(path)}</span>
            </button>
          ))}
      </div>
      {navigation && (
        <footer className="file-sidebar__footer">
          <button
            type="button"
            aria-haspopup="dialog"
            onClick={(event) => navigation.onSettings(event.currentTarget)}
          >
            <Settings size={15} aria-hidden="true" />
            <span>{navigation.settingsLabel}</span>
          </button>
          {navigation.themes}
        </footer>
      )}
      <div
        aria-label={copy.folderWidth}
        aria-orientation="vertical"
        aria-valuemax={SIDEBAR_MAX_WIDTH}
        aria-valuemin={SIDEBAR_MIN_WIDTH}
        aria-valuenow={width}
        className="file-sidebar__resize-handle"
        role="separator"
        tabIndex={0}
        onKeyDown={resizeWithKeyboard}
        onPointerDown={startResize}
      />
    </aside>
  )
}

type TreeProps = {
  rows: DirectoryRows
  activeFile: string | null
  node: MarkdownTreeNode
  showExcluded: boolean
  viewState: FolderViewState
  stateStore: SidebarStateStore
}

function DirectoryListing({
  rows,
  node,
  activeFile,
  showExcluded,
  viewState,
  stateStore,
  reload = false,
  refreshVersion = 0,
}: TreeProps & { reload?: boolean; refreshVersion?: number }) {
  const initial = useRef(stateStore.listing(viewState, node.path, showExcluded))
  const initialContext = useRef({ node, showExcluded, refreshVersion })
  const [page, setPage] = useState(initial.current?.page ?? node)
  const pageRef = useRef(page)
  const showPage = useCallback((next: MarkdownTreeNode) => {
    pageRef.current = next
    setPage(next)
  }, [])
  const [retryVersion, setRetryVersion] = useState(0)
  const [error, setError] = useState<string | null>(initial.current?.error ?? null)
  const [loading, setLoading] = useState(false)
  const failedPage = useRef<number | null>(initial.current?.failedOffset ?? null)
  const generation = useRef({ value: 0 })
  const previousFilter = useRef(showExcluded)
  const verify = useCallback(async () => {
    const current = pageRef.current
    if (!current.directoryVersion) return
    const request = generation.current.value
    try {
      const valid = await validateMarkdownDirectory(node.path, current.directoryVersion)
      if (valid || request !== generation.current.value) return
      throw new Error('DIRECTORY_SNAPSHOT_STALE: Directory changed')
    } catch (reason) {
      if (request !== generation.current.value) return
      // An invalid listing cannot keep deleted/changed rows looking current.
      generation.current.value++
      const empty = {
        ...current,
        children: [],
        nextOffset: null,
        snapshotId: null,
        directoryVersion: null,
      }
      showPage(empty)
      const message = String(reason)
      failedPage.current = null
      setError(message)
      setLoading(false)
      stateStore.remember(viewState, node.path, showExcluded, {
        page: empty,
        error: message,
        failedOffset: null,
      })
    }
  }, [node.path, showExcluded, showPage, stateStore, viewState])
  useEffect(() => {
    const focus = () => {
      void verify()
    }
    window.addEventListener('focus', focus)
    return () => window.removeEventListener('focus', focus)
  }, [verify])
  useEffect(() => {
    const lifetime = generation.current
    const request = ++lifetime.value
    const filterChanged = previousFilter.current !== showExcluded
    previousFilter.current = showExcluded
    if (
      initial.current &&
      node === initialContext.current.node &&
      showExcluded === initialContext.current.showExcluded &&
      refreshVersion === initialContext.current.refreshVersion &&
      retryVersion === 0
    ) {
      void verify()
      return () => {
        lifetime.value++
      }
    }
    initial.current = undefined
    setError(null)
    failedPage.current = null
    // The root request can finish after the user changed the filter while it
    // was loading. Its data stays bound to the filter captured by App.
    const wrongFilter = stateStore.listing(viewState, node.path, !showExcluded)?.page === node
    if (reload || refreshVersion || retryVersion || filterChanged || wrongFilter) {
      setLoading(true)
      void browseMarkdownFolder(
        node.path,
        showExcluded,
        ...(refreshVersion || retryVersion || filterChanged || wrongFilter ? [0] : []),
      )
        .then((result) => {
          if (lifetime.value === request) {
            showPage(result)
            stateStore.remember(viewState, node.path, showExcluded, {
              page: result,
              error: null,
              failedOffset: null,
            })
          }
        })
        .catch((reason) => {
          if (lifetime.value === request) {
            const message = String(reason)
            setError(message)
            stateStore.remember(viewState, node.path, showExcluded, {
              page: pageRef.current,
              error: message,
              failedOffset: null,
            })
          }
        })
        .finally(() => {
          if (lifetime.value === request) setLoading(false)
        })
    } else {
      showPage(node)
      stateStore.remember(viewState, node.path, showExcluded, {
        page: node,
        error: null,
        failedOffset: null,
      })
      setLoading(false)
      void verify()
    }
    return () => {
      lifetime.value++
    }
  }, [
    node,
    reload,
    showExcluded,
    refreshVersion,
    retryVersion,
    stateStore,
    viewState,
    showPage,
    verify,
  ])
  const more = useCallback(
    async (offset = page.nextOffset ?? 0) => {
      if (loading) return
      const request = ++generation.current.value
      setLoading(true)
      setError(null)
      failedPage.current = null
      try {
        const result = await browseMarkdownFolder(
          node.path,
          showExcluded,
          offset,
          ...(page.snapshotId ? [page.snapshotId] : []),
        )
        if (page.snapshotId && result.snapshotId !== page.snapshotId)
          throw new Error('DIRECTORY_SNAPSHOT_STALE: Mismatched continuation')
        if (generation.current.value === request) {
          const next = {
            ...result,
            children: appendDirectoryChildren(page.children, result.children),
          }
          showPage(next)
          stateStore.remember(viewState, node.path, showExcluded, {
            page: next,
            error: null,
            failedOffset: null,
          })
        }
      } catch (reason) {
        if (generation.current.value === request) {
          const stale = String(reason).includes('DIRECTORY_SNAPSHOT_STALE:')
          failedPage.current = stale ? null : offset
          const message = String(reason)
          setError(message)
          stateStore.remember(viewState, node.path, showExcluded, {
            page,
            error: message,
            failedOffset: failedPage.current,
          })
        }
      } finally {
        if (generation.current.value === request) setLoading(false)
      }
    },
    [loading, node.path, showExcluded, page, showPage, stateStore, viewState],
  )
  const retry = useCallback(() => {
    if (failedPage.current !== null) {
      void more(failedPage.current)
      return
    }
    generation.current.value++
    setRetryVersion((version) => version + 1)
  }, [more])
  // Publish only presentation state. The original controller continues owning
  // requests, snapshots, errors and cached pages even when no row DOM is visible.
  useLayoutEffect(
    () => rows.listing(node.path, { page, error, loading, more: () => void more(), retry }),
    [rows, node.path, page, error, loading, more, retry],
  )
  return (
    <>
      {page.children
        .filter((child) => child.isDirectory)
        .map((child) => (
          <TreeBranch
            rows={rows}
            key={child.path}
            node={child}
            activeFile={activeFile}
            showExcluded={showExcluded}
            stateStore={stateStore}
            viewState={viewState}
          />
        ))}
    </>
  )
}

function TreeBranch({ rows, activeFile, node, showExcluded, stateStore, viewState }: TreeProps) {
  const [expanded, setExpanded] = useState(
    viewState.expanded.get(node.path) ?? Boolean(activeFile?.startsWith(`${node.path}/`)),
  )
  const previousActive = useRef(activeFile)
  const expand = useCallback(
    (value: boolean) => {
      stateStore.expand(viewState, node.path, value)
      setExpanded(value)
    },
    [stateStore, viewState, node.path],
  )
  const [refreshVersion, setRefreshVersion] = useState(0)
  useEffect(() => {
    if (previousActive.current !== activeFile && activeFile?.startsWith(`${node.path}/`)) {
      stateStore.expand(viewState, node.path, true)
      setExpanded(true)
    }
    previousActive.current = activeFile
  }, [activeFile, node.path, stateStore, viewState])
  useLayoutEffect(
    () =>
      rows.branch(node.path, {
        expanded,
        expand,
        refresh: () => {
          expand(true)
          setRefreshVersion((version) => version + 1)
        },
      }),
    [rows, node.path, expanded, expand],
  )
  return expanded ? (
    <DirectoryListing
      rows={rows}
      node={node}
      activeFile={activeFile}
      showExcluded={showExcluded}
      reload={node.children.length === 0}
      refreshVersion={refreshVersion}
      stateStore={stateStore}
      viewState={viewState}
    />
  ) : null
}
