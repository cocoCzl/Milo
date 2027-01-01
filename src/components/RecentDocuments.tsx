import { ChevronRight, FileText, Folder, FolderOpen, Plus } from 'lucide-react'
import { useMemo } from 'react'
import type { InterfaceCopy } from '../app/interfaceCopy'
import type { DocumentTab } from '../hooks/documentSessionModel'
import { recentFileLabels } from './recentFileLabels'

type Props = {
  copy: InterfaceCopy
  paths: string[]
  tabs: DocumentTab[]
  cards: boolean
  onShowList: () => void
  onCreate: () => void
  onChooseFile: () => void
  onChooseFolder: () => void
  onOpen: (path: string) => void
}

// Only take a short plain-text excerpt from an already loaded document. Never
// resolve links, read a recent file, or ask a dormant tab to serialize itself.
function excerpt(tab?: DocumentTab) {
  if (
    !tab ||
    tab.activity === 'unloaded' ||
    tab.document.protectionReason ||
    tab.document.sourceMode
  )
    return
  const start = tab.document.markdown
    .slice(0, 320)
    .trimStart()
    .replace(/^# [^\n]*(?:\n|$)/, '')
    .trim()
  return start.split('\n', 1)[0]
}

export function RecentDocuments({
  copy,
  paths,
  tabs,
  cards,
  onShowList,
  onCreate,
  onChooseFile,
  onChooseFolder,
  onOpen,
}: Props) {
  const files = useMemo(() => recentFileLabels(paths), [paths])
  return (
    <section className="document-empty-state" aria-label={copy.home}>
      <div className="recent-documents">
        <header className="recent-documents__header">
          <h1>{copy.home}</h1>
          <button
            type="button"
            className="application-bar__new-document action-button action-button--primary"
            onClick={onCreate}
          >
            <Plus aria-hidden="true" size={16} />
            {copy.newDocument}
          </button>
        </header>
        {!files.length ? (
          <div className="recent-documents__empty">
            <p>{copy.sidebar.emptyRecent}</p>
            <button type="button" className="action-button" onClick={onChooseFile}>
              <FileText aria-hidden="true" size={15} />
              {copy.openDocument}
            </button>
            <button type="button" className="action-button" onClick={onChooseFolder}>
              <FolderOpen aria-hidden="true" size={15} />
              {copy.openFolder}
            </button>
          </div>
        ) : (
          <div className={cards ? 'recent-files recent-files--cards' : 'recent-files'}>
            {files.map(({ path, title, location }, index) => {
              const preview = cards && index < 3
              const tab = tabs.find((item) => item.document.path === path)
              const summary = preview ? excerpt(tab) : undefined
              return (
                <button
                  type="button"
                  className={
                    preview
                      ? `recent-file recent-file--card${summary ? '' : ' recent-file--compact'}`
                      : 'recent-file'
                  }
                  key={path}
                  title={path}
                  aria-label={path}
                  onClick={() => onOpen(path)}
                >
                  <FileText size={15} strokeWidth={1.65} aria-hidden="true" />
                  <span className="recent-file__name">
                    {title}
                    {tab?.document.isDirty ? ' •' : ''}
                  </span>
                  {summary && <span className="recent-file__excerpt">{summary}</span>}
                  {location && (
                    <span className="recent-file__location">
                      <Folder size={14} strokeWidth={1.6} aria-hidden="true" />
                      <span>{location}</span>
                    </span>
                  )}
                </button>
              )
            })}
            {cards && files.length >= 3 && (
              <div className="recent-files__earlier">
                <strong>{copy.earlier}</strong>
                <button type="button" onClick={onShowList}>
                  {copy.showAll}
                  <ChevronRight size={13} aria-hidden="true" />
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  )
}
