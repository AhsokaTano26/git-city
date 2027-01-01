import type { BusinessLink, Routine, Snapshot } from '../../shared/model.ts'

export interface Point {
  path: string
  /** Position within one file, normalised across snapshots independently of line numbers. */
  symbol: string
  key: string
  label: string
  line: number
  routine?: Routine
}
export interface Arc {
  from: Point
  to: Point
  kind: 'call' | 'import' | BusinessLink['kind']
  /** Zero means the resolver only knows the file, not a source line. */
  line: number
  targetLine: number
  inferred: boolean
}
export const arcName = {
  call: '调用',
  rpc: 'RPC',
  implements: '接口实现',
  startup: '启动',
  schema: '协议依赖',
  import: '模块依赖',
}
export const dependency = (e: Arc) => e.kind === 'import' || e.kind === 'schema'
export const pointKey = (path: string, symbol: string) => path + '\0' + symbol

/** One record per site, including two identical calls on a single line. A
 * file-level import never doubles as evidence of a call between functions. */
export function functionGraph(frame: Snapshot) {
  const points = new Map<string, Point>()
  const files = new Map<string, Map<number, Point>>()
  const edges: Arc[] = []
  const incoming = new Map<Point, Arc[]>()
  const outgoing = new Map<Point, Arc[]>()
  const definitions = new Map(frame.routines?.map((f) => [f.path, f]))
  const byLine = new Map<string, Point[]>()
  const lineKey = (path: string, line: number) => path + '\0' + line
  function push<T, K>(map: Map<K, T[]>, key: K, item: T) {
    const values = map.get(key)
    if (values) values.push(item)
    else map.set(key, [item])
  }
  for (const { path } of frame.files) {
    const nodes = new Map<number, Point>()
    files.set(path, nodes)
    const ordinal = new Map<string, number>()
    function add(symbol: string, label: string, routine?: Routine) {
      const key = pointKey(path, symbol)
      const p: Point = { key, path, symbol, label, routine, line: routine?.line ?? 1 }
      nodes.set(routine?.id ?? 0, p)
      points.set(key, p)
      if (routine) push(byLine, lineKey(path, p.line), p)
    }
    add('', '文件顶层')
    for (const item of definitions.get(path)?.items ?? []) {
      const name = (item.receiver ?? '') + '\0' + item.name
      const n = (ordinal.get(name) ?? 0) + 1
      ordinal.set(name, n)
      add(name + '\0' + n, (item.receiver ? item.receiver + '.' : '') + item.name, item)
    }
  }
  function at(path: string, line: number, name?: string) {
    const all = byLine.get(lineKey(path, line))
    if (!all) return
    if (all.length === 1) return all[0]
    const choices = all.filter((p) => p.routine?.name === name)
    return choices.length === 1 ? choices[0] : undefined
  }
  function link(
    from: Point | undefined,
    to: Point | undefined,
    kind: Arc['kind'],
    line: number,
    inferred = false,
    targetLine = to?.line ?? 0,
  ) {
    if (!from || !to) return
    const e = { from, to, line, targetLine, kind, inferred }
    edges.push(e)
    push(incoming, to, e)
    push(outgoing, from, e)
  }
  for (const [path, nodes] of files) {
    for (const p of nodes.values()) {
      const local = p.routine ? p.routine.local : definitions.get(path)?.topLevel
      for (const [id, line] of local ?? []) link(p, nodes.get(id), 'call', line)
    }
  }
  for (const l of frame.links) {
    const from = files.get(l.from),
      to = files.get(l.to)
    if (!from || !to) continue
    if (l.kind === 'import') {
      link(from.get(0), to.get(0), 'import', 0, true, 0)
      continue
    }
    for (const d of l.declarations ?? []) {
      const target = (d.targetId && to.get(d.targetId)) || at(l.to, d.line, d.name)
      if (!target) continue
      for (const [who, line] of d.sites ?? []) link(from.get(who), target, 'call', line, l.inferred)
    }
  }
  for (const l of frame.business ?? []) {
    const from = files.get(l.from),
      to = files.get(l.to)
    if (!from || !to) continue
    if (l.kind === 'schema') {
      link(from.get(0), to.get(0), 'schema', l.line, true, l.targetLine)
      continue
    }
    const target = at(l.to, l.targetLine, l.name.split('.').at(-1))
    if (!target) continue
    let caller =
      l.kind === 'implements'
        ? at(l.from, l.line, l.name)
        : l.callerLine
          ? at(l.from, l.callerLine)
          : undefined
    if (!caller && l.kind !== 'implements') {
      // A startup callback need not be a CallExpression. Accept a single
      // enclosing function only. Ambiguity must not join unrelated handlers.
      const owners = [...from.values()].filter(
        (p) => p.routine && p.line <= l.line && l.line <= p.routine.end,
      )
      if (owners.length === 1) caller = owners[0]
    }
    if (!caller && l.kind === 'implements') continue
    if (
      l.kind === 'startup' &&
      incoming.get(target)?.some((e) => e.from.path === l.from && e.line === l.line)
    )
      continue
    link(caller ?? from.get(0), target, l.kind, l.line, true)
  }
  const visible = [...points.values()].filter(
    (p) =>
      p.routine ||
      incoming.get(p)?.some((e) => !dependency(e)) ||
      outgoing.get(p)?.some((e) => !dependency(e)),
  )
  return { files, points, edges, visible, incoming, outgoing }
}
export type FunctionGraph = ReturnType<typeof functionGraph>

/** The graph UI groups neighbours but preserves all their individual stops. */
export function neighbors(graph: FunctionGraph, point: Point, direction: 'incoming' | 'outgoing') {
  const groups = new Map<Point, Arc[]>()
  for (const edge of graph[direction].get(point) ?? []) {
    if (dependency(edge)) continue
    const peer = direction === 'incoming' ? edge.from : edge.to
    if (!groups.has(peer)) groups.set(peer, [])
    groups.get(peer)!.push(edge)
  }
  return [...groups].map(([peer, sites]) => ({ peer, sites: sites.sort((a, b) => a.line - b.line) }))
}
