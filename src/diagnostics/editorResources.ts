import { Plugin } from '@milkdown/prose/state'
import type { EditorView, NodeViewConstructor } from '@milkdown/prose/view'
import { profilingEnabled } from './profileClock'

type Resource = 'editorViews' | 'imageViews' | 'codeViews' | 'tableViews'
type Counts = { created: number; destroyed: number; live: number }
const resources: Partial<Record<Resource, Counts>> = {}
const observedViews = new WeakSet<EditorView>()
type Reclaimable = 'editorViews' | 'editorDOM' | 'nodeViews'
const reclamation: Partial<Record<Reclaimable, { registered: number; collected: number }>> = {}
let registry: FinalizationRegistry<Reclaimable> | undefined

// Auxiliary diagnostics only: no strong targets, no forced collection, and no
// inference that an unobserved finalizer means a leak. Ordinary Release skips
// registration entirely. Count only finalizers actually delivered by the engine.
function trackReclamation(target: object, kind: Reclaimable) {
  if (!profilingEnabled() || typeof FinalizationRegistry === 'undefined') return
  registry ??= new FinalizationRegistry((key) => {
    reclamation[key]!.collected++
  })
  const count = (reclamation[kind] ??= { registered: 0, collected: 0 })
  count.registered++
  registry.register(target, kind)
}
export function editorReclamationCounts() {
  return structuredClone(reclamation)
}

// Only numbers are retained, never views, nodes, states, listeners or histories.
export function trackEditorResource(kind: Resource) {
  if (!profilingEnabled()) return () => undefined
  const counts = (resources[kind] ??= { created: 0, destroyed: 0, live: 0 })
  counts.created++
  counts.live++
  let stopped = false
  return () => {
    if (stopped) return
    stopped = true
    counts.destroyed++
    counts.live--
  }
}

export function editorResourceCounts() {
  return structuredClone(resources)
}

export function editorResourcePlugins() {
  if (!profilingEnabled()) return []
  return [
    new Plugin({
      view(view) {
        // Plugin views also restart on reconfiguration. Count the actual
        // EditorView instance and its destroy method, not plugin teardown.
        if (!observedViews.has(view)) {
          observedViews.add(view)
          trackReclamation(view, 'editorViews')
          trackReclamation(view.dom, 'editorDOM')
          const release = trackEditorResource('editorViews')
          const destroy = view.destroy
          view.destroy = () => {
            try {
              destroy.call(view)
            } finally {
              release()
            }
          }
        }
        return {}
      },
    }),
  ]
}

export function profileNodeView(
  kind: Exclude<Resource, 'editorViews'>,
  create: NodeViewConstructor,
) {
  if (!profilingEnabled()) return create
  return ((...args) => {
    const nodeView = create(...args)
    trackReclamation(nodeView, 'nodeViews')
    const release = trackEditorResource(kind)
    const destroy = nodeView.destroy
    nodeView.destroy = () => {
      try {
        destroy?.call(nodeView)
      } finally {
        release()
      }
    }
    return nodeView
  }) satisfies NodeViewConstructor
}
