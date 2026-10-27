import { acceptCompletion, autocompletion, completionKeymap, moveCompletionSelection, type CompletionContext, type CompletionResult } from '@codemirror/autocomplete'
import { markdown } from '@codemirror/lang-markdown'
import { Compartment, EditorState, Prec, RangeSetBuilder } from '@codemirror/state'
import { Decoration, EditorView, keymap, placeholder as placeholderExt, ViewPlugin, type DecorationSet, type ViewUpdate } from '@codemirror/view'
import { getCM, Vim, vim } from '@replit/codemirror-vim'
import { minimalSetup } from 'codemirror'
import { useEffect, useRef } from 'react'
import { openWikiLink, resolveLink, wikiLinks } from '../core'
import { useStore } from '../store/store'

interface Props {
  value: string
  onChange: (value: string) => void
  vimMode: boolean
  placeholder?: string
  minHeight?: string
  /** The note being edited, left out of `[[` suggestions. */
  noteId?: string
}

const theme = EditorView.theme(
  {
    '&': { backgroundColor: 'rgb(24 24 27)', color: 'rgb(228 228 231)', fontSize: '13px', borderRadius: '4px' },
    '&.cm-focused': { outline: '1px solid rgb(14 165 233)' },
    '.cm-content': { fontFamily: 'ui-monospace, monospace', padding: '6px 0' },
    '.cm-gutters': { display: 'none' },
    '.cm-cursor': { borderLeftColor: 'rgb(228 228 231)' },
    '.cm-fat-cursor': { background: 'rgb(56 189 248 / 0.6) !important' },
    // Only the focused editor shows a vim block cursor.
    '&:not(.cm-focused) .cm-fat-cursor': { background: 'transparent !important', outline: 'none !important' },
    '.cm-panels': { backgroundColor: 'rgb(39 39 42)', color: 'rgb(228 228 231)' },
    '.cm-placeholder': { color: 'rgb(113 113 122)' },
    '.cm-wikilink': { color: 'rgb(196 181 253)', textDecoration: 'underline', textDecorationColor: 'rgb(139 92 246 / 0.6)', cursor: 'pointer' },
    '.cm-wikilink-missing': { color: 'rgb(161 161 170)', textDecoration: 'underline dashed', cursor: 'pointer' },
    '.cm-tooltip-autocomplete': { backgroundColor: 'rgb(24 24 27)', border: '1px solid rgb(63 63 70)' },
    '.cm-tooltip-autocomplete ul li[aria-selected]': { backgroundColor: 'rgb(12 74 110)', color: 'white' },
    '.cm-completionDetail': { color: 'rgb(113 113 122)', fontStyle: 'normal', marginLeft: '0.5em' },
  },
  { dark: true },
)

/** The `[[link]]` at a document position, if any. */
const linkAt = (view: EditorView, pos: number) => {
  const line = view.state.doc.lineAt(pos)
  const at = pos - line.from
  return wikiLinks(line.text).find((l) => at >= l.from && at < l.to)
}

/** Go to a link's note (or make it). Later, since that swaps the panel and this editor out. */
const follow = (target: string) => setTimeout(() => useStore.getState().openLink(target))

/** `[[links]]` drawn like links: violet when the note exists, grey and dashed when not. */
const wikiLinkMarks = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet
    constructor(view: EditorView) {
      this.decorations = this.build(view)
    }
    update(u: ViewUpdate) {
      if (u.docChanged || u.viewportChanged) this.decorations = this.build(u.view)
    }
    build(view: EditorView) {
      const { links } = useStore.getState()
      const out = new RangeSetBuilder<Decoration>()
      for (const { from, to } of view.visibleRanges) {
        const text = view.state.sliceDoc(from, to)
        for (const l of wikiLinks(text)) {
          const cls = resolveLink(links, l.target) ? 'cm-wikilink' : 'cm-wikilink-missing'
          out.add(from + l.from, from + l.to, Decoration.mark({ class: cls }))
        }
      }
      return out.finish()
    }
  },
  { decorations: (p) => p.decorations },
)

/** Clicking a `[[link]]` goes to its note. */
const wikiLinkClicks = EditorView.domEventHandlers({
  mousedown(e, view) {
    // Ctrl+click (Cmd on a Mac) follows; a plain click places the caret to edit.
    if (e.button !== 0 || !(e.ctrlKey || e.metaKey)) return false
    // Only right on the text (not the empty end of a line), wherever the link wraps.
    const pos = view.posAtCoords({ x: e.clientX, y: e.clientY }, false)
    const link = pos === null ? undefined : linkAt(view, pos)
    if (!link) return false
    e.preventDefault()
    follow(link.target)
    return true
  },
})

// gd in vim normal mode, on a [[link]]: go to its note.
Vim.defineAction('followWikiLink', (cm: { cm6: EditorView }) => {
  const view = cm.cm6
  const link = linkAt(view, view.state.selection.main.head)
  if (link) follow(link.target)
})
Vim.mapCommand('gd', 'action', 'followWikiLink', {}, { context: 'normal' })

/** After `[[`: offers every other note's title; picking one closes the link with `]]`. */
const linkCompletions = (self?: string) => (ctx: CompletionContext): CompletionResult | null => {
  const line = ctx.state.doc.lineAt(ctx.pos)
  const open = openWikiLink(line.text.slice(0, ctx.pos - line.from))
  if (!open) return null
  const from = line.from + open.from
  const closed = ctx.state.sliceDoc(ctx.pos, ctx.pos + 2) === ']]'
  const { notes } = useStore.getState()
  const options = notes
    .filter((n) => n.id !== self && n.title.trim())
    .map((n) => ({
      label: n.title.trim(),
      detail: n.status === 'done' ? 'done' : undefined,
      apply: closed ? n.title.trim() : `${n.title.trim()}]]`,
    }))
  return { from, to: ctx.pos, options, validFor: /^[^[\]|\n]*$/ }
}

/**
 * CodeMirror 6 markdown editor. Keep it mounted per note (key it by note id):
 * the initial `value` seeds the document and later edits flow out via onChange.
 */
export function MarkdownEditor({ value, onChange, vimMode, placeholder, minHeight = '4rem', noteId }: Props) {
  const host = useRef<HTMLDivElement>(null)
  const view = useRef<EditorView>()
  const vimCompartment = useRef(new Compartment())
  const onChangeRef = useRef(onChange)
  onChangeRef.current = onChange

  useEffect(() => {
    const v = new EditorView({
      parent: host.current!,
      state: EditorState.create({
        doc: value,
        extensions: [
          // vim must come before other keymaps.
          vimCompartment.current.of(vimMode ? vim() : []),
          minimalSetup,
          autocompletion({ override: [linkCompletions(noteId)], icons: false }),
          // Above vim, so Enter / Tab / arrows / Ctrl+J/K pick a suggestion while the list is open.
          Prec.highest(keymap.of([
              ...completionKeymap,
              { key: 'Tab', run: acceptCompletion },
              // Like every other list here. Only while the list is open: otherwise Ctrl+K is still the search.
              { key: 'Ctrl-j', run: moveCompletionSelection(true) },
              { key: 'Ctrl-k', run: moveCompletionSelection(false) },
            ])),
          markdown(),
          wikiLinkMarks,
          wikiLinkClicks,
          EditorView.lineWrapping,
          theme,
          EditorView.theme({ '.cm-content, .cm-scroller': { minHeight } }),
          placeholderExt(placeholder ?? ''),
          EditorView.updateListener.of((u) => {
            if (u.docChanged) onChangeRef.current(u.state.doc.toString())
          }),
        ],
      }),
    })
    view.current = v
    return () => v.destroy()
    // Mount once; value/vimMode changes are handled below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    view.current?.dispatch({ effects: vimCompartment.current.reconfigure(vimMode ? vim() : []) })
  }, [vimMode])

  // Pick up outside changes (e.g. ticking a checkbox on the card).
  useEffect(() => {
    const v = view.current
    if (v && v.state.doc.toString() !== value) {
      v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: value } })
    }
  }, [value])

  // Escape in vim normal mode (or any Escape without vim) leaves the editor,
  // handing the keyboard back to tree navigation.
  const onKeyDownCapture = (e: React.KeyboardEvent) => {
    const v = view.current
    if (e.key !== 'Escape' || !v) return
    if (vimMode) {
      const state = getCM(v)?.state.vim as { insertMode?: boolean; visualMode?: boolean } | undefined
      if (state?.insertMode || state?.visualMode) return
    }
    e.preventDefault()
    v.contentDOM.blur()
  }

  return <div ref={host} className="cm-host" onKeyDownCapture={onKeyDownCapture} />
}
