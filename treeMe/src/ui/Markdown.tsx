import ReactMarkdown, { defaultUrlTransform, type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { resolveLink, toggleTaskLine, WIKILINK, type LinkIndex } from '../core'
import { useStore } from '../store/store'

type MdNode = { type: string; value?: string; url?: string; children?: MdNode[] }
const NOTE_URL = 'treeme-note:'
const MISSING_URL = 'treeme-missing:'

const keepNoteUrls = (url: string) => (url.startsWith(NOTE_URL) || url.startsWith(MISSING_URL) ? url : defaultUrlTransform(url))

/** remark plugin: `[[Title]]` / `[[Title|shown]]` in text (not code) become links to the note. */
const remarkWikiLinks = (links: LinkIndex) => () => (tree: MdNode) => {
  const walk = (node: MdNode) => {
    if (!node.children || node.type === 'link') return
    node.children = node.children.flatMap((child) => {
      if (child.type !== 'text' || !child.value?.includes('[[')) return walk(child), [child]
      const parts: MdNode[] = []
      let last = 0
      for (const m of child.value.matchAll(WIKILINK)) {
        if (m.index! > last) parts.push({ type: 'text', value: child.value.slice(last, m.index) })
        const target = m[1].trim()
        const id = resolveLink(links, target)
        const url = id ? NOTE_URL + encodeURIComponent(id) : MISSING_URL + encodeURIComponent(target)
        parts.push({ type: 'link', url, children: [{ type: 'text', value: m[2]?.trim() || target }] })
        last = m.index! + m[0].length
      }
      if (last < child.value.length) parts.push({ type: 'text', value: child.value.slice(last) })
      return parts
    })
  }
  walk(tree)
}

interface Props {
  source: string
  /** If given, task-list checkboxes are clickable and report the new source. */
  onChange?: (source: string) => void
  inline?: boolean
  className?: string
}

/** Rendered markdown (GFM). Task checkboxes toggle `[ ]`/`[x]` in the source. */
export function Markdown({ source, onChange, inline, className }: Props) {
  const links = useStore((s) => s.links)
  const components: Components = {
    a: ({ node: _n, href = '', children, ...props }) => {
      const note = href.startsWith(NOTE_URL) ? decodeURIComponent(href.slice(NOTE_URL.length)) : null
      const missing = href.startsWith(MISSING_URL) ? decodeURIComponent(href.slice(MISSING_URL.length)) : null
      if (note === null && missing === null)
        return (
          <a {...props} href={href} target="_blank" rel="noreferrer" className="text-sky-400 underline">
            {children}
          </a>
        )
      const open = (e: React.MouseEvent) => {
        e.preventDefault()
        e.stopPropagation()
        const st = useStore.getState()
        if (note) st.jumpTo(note)
        else st.openLink(missing!)
      }
      return note ? (
        <a href="#" className="nodrag cursor-pointer text-violet-300 underline decoration-violet-500/60 hover:text-violet-200" title="Go to the note" onClick={open}>
          {children}
        </a>
      ) : (
        <a
          href="#"
          className="nodrag cursor-pointer text-zinc-400 underline decoration-dashed decoration-zinc-500 hover:text-zinc-200"
          title={`No note called “${missing}” yet: click to make it`}
          onClick={open}
        >
          {children}
        </a>
      )
    },
    li: ({ node, children, ...props }) => {
      const line = node?.position?.start.line
      const isTask = typeof props.className === 'string' && props.className.includes('task-list-item')
      if (!isTask || !onChange || !line) return <li {...props}>{children}</li>
      return (
        <li
          {...props}
          onClick={(e) => {
            if ((e.target as HTMLElement).tagName !== 'INPUT') return
            e.stopPropagation()
            onChange(toggleTaskLine(source, line))
          }}
        >
          {children}
        </li>
      )
    },
    input: ({ node: _n, ...props }) =>
      props.type === 'checkbox' ? <input {...props} disabled={!onChange} readOnly className="nodrag mr-1 align-middle" /> : <input {...props} />,
  }
  if (inline) {
    components.p = ({ children }) => <>{children}</>
  }

  return (
    <div className={`markdown ${className ?? ''}`}>
      <ReactMarkdown remarkPlugins={[remarkGfm, remarkWikiLinks(links)]} components={components} urlTransform={keepNoteUrls}>
        {source}
      </ReactMarkdown>
    </div>
  )
}
