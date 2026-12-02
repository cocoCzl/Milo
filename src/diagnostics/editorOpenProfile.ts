import { createInputResponseProbe } from './inputResponseProbe'
import type { MilkdownPlugin } from '@milkdown/ctx'
import { createTimer } from '@milkdown/ctx'
import {
  editorStateOptionsCtx,
  editorStateTimerCtx,
  ParserReady,
  parserCtx,
  remarkCtx,
} from '@milkdown/core'
import { Plugin } from '@milkdown/prose/state'
import {
  bindProfileDocument,
  profileMeasure,
  markProfile,
  recordRuntime,
  measureRuntime,
  type OpenProfile,
} from './openProfile'

export function createOpenProfilePlugin(profile: OpenProfile): MilkdownPlugin {
  const wrapped = createTimer('MiloProfileParserWrapped')
  return (ctx) => {
    ctx.record(wrapped).update(editorStateTimerCtx, (timers) => [...timers, wrapped])
    return async () => {
      await ctx.wait(ParserReady)
      // Explicit profiling only. Keep the existing serializer state and remark
      // processor; split its stringify cost from the inclusive conversion clock.
      const remark = ctx.get(remarkCtx)
      const stringify = remark.stringify
      const measuredStringify: typeof stringify = (tree, file) =>
        measureRuntime('markdown-remark-stringify', () => stringify.call(remark, tree, file))
      remark.stringify = measuredStringify
      ctx.update(parserCtx, (parser) => (value) => {
        const doc = profileMeasure(profile, 'milkdown-parse', () => parser(value))
        if (doc) bindProfileDocument(doc, profile)
        return doc
      })
      const input = createInputResponseProbe(() => performance.now(), recordRuntime)
      ctx.update(editorStateOptionsCtx, (override) => (options) => {
        const configured = override(options)
        markProfile(profile, 'plugin-state-init-start')
        return {
          ...configured,
          plugins: [
            ...(configured.plugins ?? []),
            new Plugin({
              state: {
                init: () => {
                  markProfile(profile, 'plugin-state-init-end')
                  return null
                },
                apply: (_transaction, value) => value,
              },
              view: (view) => {
                markProfile(profile, 'view-dom-built')
                // Opt-in profiling only: inclusive transaction time and its
                // DOM/plugin-view portion, without changing transaction ownership.
                const dispatch = view.dispatch
                const update = view.updateState
                view.dispatch = (tr) => measureRuntime('editor-dispatch', () => dispatch(tr))
                view.updateState = (state) =>
                  measureRuntime('editor-view-update', () => update.call(view, state))
                return {
                  destroy: () => {
                    view.dispatch = dispatch
                    view.updateState = update
                  },
                }
              },
              props: {
                handleDOMEvents: {
                  keydown: (_view, event) => {
                    input.keydown(event)
                    return false
                  },
                  keyup: () => {
                    input.reset()
                    return false
                  },
                  beforeinput: (_view, event) => {
                    input.beforeinput(event)
                    return false
                  },
                  compositionstart: () => {
                    input.reset()
                    return false
                  },
                  blur: () => {
                    input.reset()
                    return false
                  },
                },
              },
            }),
            new Plugin({
              view: () => ({
                update: (view, previous) => {
                  if (previous.doc === view.state.doc) return
                  input.modelChanged()
                },
              }),
            }),
          ],
        }
      })
      ctx.done(wrapped)
      return () => {
        if (remark.stringify === measuredStringify) remark.stringify = stringify
        ctx.clearTimer(wrapped)
      }
    }
  }
}
