/**
 * Tarjan's strongly connected components. Loops are allowed in the data, so
 * anything that walks the graph transitively (inheritance, layout) works on
 * the condensation instead.
 *
 * Components come out in reverse topological order with respect to `succ`:
 * a component is emitted only after every component reachable from it.
 */
export function stronglyConnectedComponents<T>(
  nodes: Iterable<T>,
  succ: (node: T) => Iterable<T>,
): T[][] {
  let counter = 0
  const index = new Map<T, number>()
  const low = new Map<T, number>()
  const onStack = new Set<T>()
  const stack: T[] = []
  const result: T[][] = []

  const visit = (v: T) => {
    index.set(v, counter)
    low.set(v, counter)
    counter++
    stack.push(v)
    onStack.add(v)

    for (const w of succ(v)) {
      if (!index.has(w)) {
        visit(w)
        low.set(v, Math.min(low.get(v)!, low.get(w)!))
      } else if (onStack.has(w)) {
        low.set(v, Math.min(low.get(v)!, index.get(w)!))
      }
    }

    if (low.get(v) === index.get(v)) {
      const component: T[] = []
      let w: T
      do {
        w = stack.pop()!
        onStack.delete(w)
        component.push(w)
      } while (w !== v)
      result.push(component)
    }
  }

  for (const v of nodes) if (!index.has(v)) visit(v)
  return result
}
