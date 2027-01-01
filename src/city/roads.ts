import { base, type Connection, type Snapshot } from '../../shared/model.ts'
import { isTest } from '../../shared/zoning.ts'

export interface CallRoad {
  id: string
  from: string
  to: string
  name: string
  line?: number
  targetLine?: number
  inferred?: boolean
  occurrence?: number
}

export function roadID(edge: Pick<Connection, 'from' | 'to'>) {
  return edge.from + '\0' + edge.to
}

/** Search by method, not just by a file pair's first declaration. Use the
 * exact call line for each known enclosing function. Some rule-based links
 * have no location, in which case the UI only offers the complete file. */
export function callRoads(frame: Snapshot) {
  const files = new Map(frame.files.map((file) => [file.path, file]))
  const rank = (c: Connection) => {
    return (
      (c.declarations?.some((d) => d.line && d.callLine) ? 4 : 0) +
      (isTest(c.from) || isTest(c.to) ? 0 : 2) +
      (c.inferred ? 0 : 1)
    )
  }
  const links = frame.links.filter((l) => l.kind === 'call' && files.has(l.from) && files.has(l.to))
  // Lead with a readable example that ends at a prominent implementation.
  links.sort(
    (a, b) =>
      rank(b) - rank(a) ||
      files.get(b.to)!.lines - files.get(a.to)!.lines ||
      a.names.length - b.names.length ||
      files.get(b.from)!.lines - files.get(a.from)!.lines ||
      a.from.localeCompare(b.from) ||
      a.to.localeCompare(b.to),
  )
  const roads: CallRoad[] = []
  const seen = new Set<string>()
  for (const link of links) {
    const { from, to, inferred } = link
    const add = (name: string, line?: number, targetLine?: number, occurrence = 1) => {
      const id = [from, to, name, line, targetLine].join('\0') + (occurrence > 1 ? '\0' + occurrence : '')
      if (seen.has(id)) return
      seen.add(id)
      roads.push({
        id,
        from,
        to,
        name,
        line,
        targetLine,
        inferred,
        ...(occurrence > 1 ? { occurrence } : {}),
      })
    }
    const missing = new Set(link.names)
    for (const d of link.declarations ?? []) {
      missing.delete(d.name)
      const name = (d.receiver ? d.receiver + '.' : '') + d.name
      if (d.sites?.length) {
        const repeats = new Map<number, number>()
        for (const [, line] of d.sites) {
          const nth = (repeats.get(line) ?? 0) + 1
          repeats.set(line, nth)
          add(name, line, d.line, nth)
        }
        continue
      }
      add(name, d.callLine, d.line)
      for (const [, line] of d.callers ?? []) add(name, line, d.line)
    }
    for (const name of missing) add(name)
    if (!link.names.length && !link.declarations?.length) add(base(to))
  }
  return { roads, pairs: links.length }
}

export function findRoad(roads: CallRoad[], id?: string, from?: string) {
  let index = id ? roads.findIndex((r) => r.id === id) : -1
  if (index < 0 && id) index = roads.findIndex((r) => roadID(r) === id)
  if (index < 0 && from) index = roads.findIndex((r) => r.from === from || r.to === from)
  return Math.max(0, index)
}
