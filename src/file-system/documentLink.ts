import { isExternalHttpUrl } from './externalLink'
import { hasControl, resolveLocalFileReference } from './filePath'

export type DocumentLink =
  | { kind: 'external'; url: string }
  | { kind: 'document'; path: string | null; anchor: string }
export function resolveDocumentLink(
  href: string,
  documentPath: string | null,
): DocumentLink | null {
  if (isExternalHttpUrl(href)) return { kind: 'external', url: href }
  if (!href || hasControl(href) || href.startsWith('//')) return null
  try {
    // Decode once, after URL parsing, so %23 and %3F remain filename characters.
    if (href.startsWith('#')) {
      const anchor = decodeURIComponent(href.slice(1))
      return hasControl(anchor) ? null : { kind: 'document', path: documentPath, anchor }
    }
    if (!documentPath || /^[a-z][\w+.-]*:/i.test(href)) return null
    const resolved = resolveLocalFileReference(href, documentPath)
    if (!resolved || !/\.(md|markdown)$/i.test(resolved.path)) return null
    return { kind: 'document', path: resolved.path, anchor: resolved.anchor }
  } catch {
    return null
  }
}
export function isSupportedLink(href: string): boolean {
  return isExternalHttpUrl(href) || resolveDocumentLink(href, '/document.md') !== null
}
export type NavigationTarget = { token: number; anchor?: string; scrollTop?: number }
