import ReactMarkdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { toggleTaskLine } from '../core'

interface Props {
  source: string
  /** If given, task-list checkboxes are clickable and report the new source. */
  onChange?: (source: string) => void
  inline?: boolean
  className?: string
}

/** Rendered markdown (GFM). Task checkboxes toggle `[ ]`/`[x]` in the source. */
export function Markdown({ source, onChange, inline, className }: Props) {
  const components: Components = {
    a: ({ node: _n, ...props }) => <a {...props} target="_blank" rel="noreferrer" className="text-sky-400 underline" />,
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
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>
        {source}
      </ReactMarkdown>
    </div>
  )
}
