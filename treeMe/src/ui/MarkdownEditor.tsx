import { markdown } from '@codemirror/lang-markdown'
import { Compartment, EditorState } from '@codemirror/state'
import { EditorView, placeholder as placeholderExt } from '@codemirror/view'
import { getCM, vim } from '@replit/codemirror-vim'
import { minimalSetup } from 'codemirror'
import { useEffect, useRef } from 'react'

interface Props {
  value: string
  onChange: (value: string) => void
  vimMode: boolean
  placeholder?: string
  minHeight?: string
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
  },
  { dark: true },
)

/**
 * CodeMirror 6 markdown editor. Keep it mounted per note (key it by note id):
 * the initial `value` seeds the document and later edits flow out via onChange.
 */
export function MarkdownEditor({ value, onChange, vimMode, placeholder, minHeight = '4rem' }: Props) {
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
          markdown(),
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
