/**
 * Query syntax:
 *   #tag              tag (matches the tag or any tag nested under it; a
 *                     name that isn't exact finds the closest tags: #jpan → #japan)
 *   word, "a phrase"  text search over title/todo/body and tag names
 *   is:open|done|blocked|available|exception
 *   a b, a && b, a and b   AND
 *   a || b, a or b         OR
 *   not a, !a, -a          NOT
 *   ( ... )                grouping
 */

export type QueryNode =
  | { kind: 'all' }
  | { kind: 'tag'; name: string }
  | { kind: 'text'; value: string }
  | { kind: 'is'; value: string }
  | { kind: 'not'; child: QueryNode }
  | { kind: 'and'; children: QueryNode[] }
  | { kind: 'or'; children: QueryNode[] }

type Token =
  | { type: 'tag' | 'text' | 'is'; value: string }
  | { type: 'and' | 'or' | 'not' | 'lparen' | 'rparen' }

const KEYWORDS: Record<string, Token['type']> = { and: 'and', or: 'or', not: 'not' }

export function tokenize(input: string): Token[] {
  const tokens: Token[] = []
  let i = 0
  while (i < input.length) {
    const c = input[i]
    if (/\s/.test(c)) {
      i++
    } else if (input.startsWith('&&', i)) {
      tokens.push({ type: 'and' })
      i += 2
    } else if (input.startsWith('||', i)) {
      tokens.push({ type: 'or' })
      i += 2
    } else if (c === '!' || c === '-') {
      tokens.push({ type: 'not' })
      i++
    } else if (c === '(') {
      tokens.push({ type: 'lparen' })
      i++
    } else if (c === ')') {
      tokens.push({ type: 'rparen' })
      i++
    } else if (c === '"') {
      const end = input.indexOf('"', i + 1)
      const stop = end === -1 ? input.length : end
      const value = input.slice(i + 1, stop)
      if (value) tokens.push({ type: 'text', value })
      i = stop + 1
    } else {
      let j = i
      while (j < input.length && !/[\s()"]/.test(input[j]) && !input.startsWith('&&', j) && !input.startsWith('||', j)) j++
      const word = input.slice(i, j)
      i = j
      if (word.startsWith('#')) {
        if (word.length > 1) tokens.push({ type: 'tag', value: word.slice(1).toLowerCase() })
      } else if (word.toLowerCase().startsWith('is:')) {
        tokens.push({ type: 'is', value: word.slice(3).toLowerCase() })
      } else if (KEYWORDS[word.toLowerCase()]) {
        tokens.push({ type: KEYWORDS[word.toLowerCase()] } as Token)
      } else {
        tokens.push({ type: 'text', value: word })
      }
    }
  }
  return tokens
}

/** Lenient: a malformed query parses as far as it can rather than throwing. */
export function parseQuery(input: string): QueryNode {
  const tokens = tokenize(input)
  let pos = 0
  const peek = () => tokens[pos]

  const parseOr = (): QueryNode | null => {
    const children: QueryNode[] = []
    const first = parseAnd()
    if (first) children.push(first)
    while (peek()?.type === 'or') {
      pos++
      const next = parseAnd()
      if (next) children.push(next)
    }
    if (children.length === 0) return null
    return children.length === 1 ? children[0] : { kind: 'or', children }
  }

  const parseAnd = (): QueryNode | null => {
    const children: QueryNode[] = []
    for (;;) {
      const t = peek()
      if (!t || t.type === 'or' || t.type === 'rparen') break
      if (t.type === 'and') {
        pos++
        continue
      }
      const next = parseUnary()
      if (next) children.push(next)
    }
    if (children.length === 0) return null
    return children.length === 1 ? children[0] : { kind: 'and', children }
  }

  const parseUnary = (): QueryNode | null => {
    const t = peek()
    if (t?.type === 'not') {
      pos++
      const child = parseUnary()
      return child ? { kind: 'not', child } : null
    }
    return parsePrimary()
  }

  const parsePrimary = (): QueryNode | null => {
    const t = tokens[pos++]
    if (!t) return null
    switch (t.type) {
      case 'tag':
        return { kind: 'tag', name: t.value }
      case 'text':
        return { kind: 'text', value: t.value.toLowerCase() }
      case 'is':
        return { kind: 'is', value: t.value }
      case 'lparen': {
        const inner = parseOr()
        if (peek()?.type === 'rparen') pos++
        return inner
      }
      default:
        // Stray operator or ')': skip it.
        return null
    }
  }

  let result: QueryNode | null = null
  const parts: QueryNode[] = []
  while (pos < tokens.length) {
    const part = parseOr()
    if (part) parts.push(part)
    // A stray ')' at top level stops parseOr; skip it and keep going.
    if (peek()?.type === 'rparen') pos++
  }
  if (parts.length === 1) result = parts[0]
  else if (parts.length > 1) result = { kind: 'and', children: parts }
  return result ?? { kind: 'all' }
}
