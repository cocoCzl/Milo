import { documentName } from '../app/documentPresentation'
import { FileText } from 'lucide-react'
import type { ButtonHTMLAttributes } from 'react'
import type { MarkdownTreeNode } from '../file-system/nativeMarkdownFile'

type FileProps = {
  node: MarkdownTreeNode
  activeFile: string | null
  depth: number
  onOpenFile: (path: string) => void
} & Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'onClick'>

export function FileEntryButton({ node, activeFile, depth, onOpenFile, ...props }: FileProps) {
  return (
    <button
      aria-current={node.path === activeFile ? 'page' : undefined}
      className="file-sidebar__file"
      title={node.path}
      aria-label={node.name}
      type="button"
      style={{ paddingLeft: 25 + depth * 16 }}
      onClick={() => onOpenFile(node.path)}
      {...props}
    >
      <FileText aria-hidden="true" size={15} strokeWidth={1.6} />
      <span>{documentName(node.name)}</span>
    </button>
  )
}
