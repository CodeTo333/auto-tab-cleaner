/** Toggles the GFM task checkbox on a 1-based source line: `- [ ]` ⇄ `- [x]`. */
export function toggleTaskLine(source: string, line: number): string {
  const lines = source.split('\n')
  const i = line - 1
  if (i < 0 || i >= lines.length) return source
  lines[i] = lines[i].replace(/^(\s*(?:[-*+]|\d+[.)])\s+)\[([ xX])\]/, (_, lead: string, mark: string) =>
    `${lead}[${mark === ' ' ? 'x' : ' '}]`,
  )
  return lines.join('\n')
}
