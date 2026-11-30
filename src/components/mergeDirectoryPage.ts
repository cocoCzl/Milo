import type { MarkdownTreeNode } from '../file-system/nativeMarkdownFile'

export function appendDirectoryChildren(
  previous: MarkdownTreeNode[],
  incoming: MarkdownTreeNode[],
): MarkdownTreeNode[] {
  const paths = new Set(previous.map((child) => child.path))
  // Match continuation semantics exactly: retain old entries/ordering, exclude
  // paths already in the old page, and do not deduplicate within the new page.
  // This index belongs only to this merge, not a session-wide path cache.
  return [...previous, ...incoming.filter((child) => !paths.has(child.path))]
}
