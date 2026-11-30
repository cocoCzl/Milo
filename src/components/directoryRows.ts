import type { MarkdownTreeNode } from '../file-system/nativeMarkdownFile'

export type ListingRows = {
  page: MarkdownTreeNode
  loading: boolean
  error: string | null
  more: () => void
  retry: () => void
}
export type BranchRows = {
  expanded: boolean
  expand: (value: boolean) => void
  refresh: () => void
}
export type DirectoryRow = {
  key: string
  parent: string | null
  directory: string
  depth: number
  position: number
  size: number
} & (
  | { kind: 'entry'; node: MarkdownTreeNode; branch?: BranchRows }
  | { kind: 'loading' | 'empty'; action?: undefined; text?: undefined }
  | { kind: 'error'; text: string; action: () => void }
  | { kind: 'more'; action: () => void; disabled: boolean }
)

// A render index of the currently mounted directory controllers, not a second
// page cache. Scrolling never mounts/unmounts a controller or changes requests.
export class DirectoryRows {
  private listings = new Map<string, ListingRows>()
  private branches = new Map<string, BranchRows>()
  private listeners = new Set<() => void>()
  private snapshot: DirectoryRow[] | undefined
  private queued = false
  constructor(private root: string) {}

  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }
  private changed() {
    this.snapshot = undefined
    // Several nested controllers can publish in one React layout pass.
    if (this.queued) return
    this.queued = true
    queueMicrotask(() => {
      this.queued = false
      for (const listener of this.listeners) listener()
    })
  }
  listing(path: string, value: ListingRows) {
    this.listings.set(path, value)
    this.changed()
    return () => {
      if (this.listings.get(path) === value) {
        this.listings.delete(path)
        this.changed()
      }
    }
  }
  branch(path: string, value: BranchRows) {
    this.branches.set(path, value)
    this.changed()
    return () => {
      if (this.branches.get(path) === value) {
        this.branches.delete(path)
        this.changed()
      }
    }
  }
  getSnapshot = (): DirectoryRow[] => {
    if (this.snapshot) return this.snapshot
    const rows: DirectoryRow[] = []
    const visit = (path: string, parent: string | null, depth: number) => {
      const listing = this.listings.get(path)
      if (!listing) return
      const empty = !listing.loading && !listing.error && !listing.page.children.length
      const action = Boolean(listing.error || listing.page.nextOffset != null)
      const size =
        listing.page.children.length + Number(listing.loading) + Number(empty) + Number(action)
      const common = { parent, directory: path, depth, size }
      const occurrences = new Map<string, number>()
      listing.page.children.forEach((node, index) => {
        const occurrence = occurrences.get(node.path) ?? 0
        occurrences.set(node.path, occurrence + 1)
        const key = `entry:${path}\0${node.path}\0${occurrence}`
        const branch = node.isDirectory ? this.branches.get(node.path) : undefined
        rows.push({
          ...common,
          key,
          kind: 'entry',
          node,
          position: index + 1,
          branch,
        })
        if (branch?.expanded) visit(node.path, key, depth + 1)
      })
      let position = listing.page.children.length
      if (listing.loading)
        rows.push({ ...common, key: `loading:${path}`, kind: 'loading', position: ++position })
      if (empty) rows.push({ ...common, key: `empty:${path}`, kind: 'empty', position: ++position })
      // Keep the action identity across a continuation failure/retry.
      if (listing.error)
        rows.push({
          ...common,
          key: `action:${path}`,
          kind: 'error',
          text: listing.error,
          action: listing.retry,
          position: ++position,
        })
      else if (listing.page.nextOffset != null)
        rows.push({
          ...common,
          key: `action:${path}`,
          kind: 'more',
          action: listing.more,
          disabled: listing.loading,
          position: ++position,
        })
    }
    visit(this.root, null, 0)
    this.snapshot = rows
    return rows
  }
}
