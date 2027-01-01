import {
  base,
  folder,
  type Connection,
  type Snapshot,
  type Routine,
  type SourceFile,
} from '../../shared/model.ts'
import { isTest } from '../../shared/zoning.ts'
import { directory } from './roles.ts'
import type { Overlay } from './overlay.ts'

const areaPalette = [
  '#ffbc5c',
  '#58dcbc',
  '#69b8ff',
  '#ef8671',
  '#b39afc',
  '#8bda74',
  '#ff8fb3',
  '#60dbe9',
  '#ee9057',
  '#f1db78',
  '#7694fc',
  '#c7d981',
]
function paintIndex(id: string) {
  let num = 0
  for (const c of id) num = (Math.imul(num, 31) + c.charCodeAt(0)) >>> 0
  return num % areaPalette.length
}
export type Area = {
  id: string
  name: string
  color: string
  landmark?: string
  streets: Map<string, SourceFile[]>
  paths: string[]
  lines: number
  tests: number
  incoming: number
  outgoing: number
}

export function regions(frame: Snapshot) {
  const guide = directory(frame.files, frame.theme)
  const areas = new Map<string, Area>(),
    byPath = new Map<string, Area>()
  const colors = new Set<string>()
  for (const file of frame.files) {
    const path = file.path,
      address = guide.byPath.get(path)!,
      id = address.area
    let area = areas.get(id)
    if (!area) {
      let index = paintIndex(id)
      while (colors.size < areaPalette.length && colors.has(areaPalette[index]))
        index = (index + 1) % areaPalette.length
      const color = areaPalette[index]
      colors.add(color)
      const name =
        id === '.'
          ? '中心区'
          : id === 'pkg'
            ? '公共设施区'
            : id.endsWith('idl/rpc')
              ? 'RPC 接口区'
              : id.endsWith('idl/api')
                ? 'API 接口区'
                : base(id)
      area = { id, name, color, streets: new Map(), paths: [], lines: 0, tests: 0, incoming: 0, outgoing: 0 }
      areas.set(id, area)
    }
    if (address.landmark) {
      area.name = address.zone === '办公区' ? base(id) + ' 服务区' : address.zone!
      area.landmark = path
    }
    const street = folder(path)
    if (!area.streets.has(street)) area.streets.set(street, [])
    area.streets.get(street)!.push(file)
    area.paths.push(path)
    area.lines += file.lines
    if (isTest(path)) area.tests++
    byPath.set(path, area)
  }
  for (const edge of frame.links) {
    if (edge.kind !== 'call') continue
    const source = byPath.get(edge.from),
      target = byPath.get(edge.to)
    if (source && target && source !== target) {
      source.outgoing++
      target.incoming++
    }
  }
  const list = [...areas.values()].sort((a, b) => b.paths.length - a.paths.length || a.id.localeCompare(b.id))
  return { list, byPath, guide }
}
export type Atlas = ReturnType<typeof regions>
export const routesByKind = {
  startup: '服务启动',
  rpc: 'RPC',
  implements: '接口实现',
  schema: '契约引用',
  call: '函数调用',
  import: '模块依赖',
}
export type RouteKind = keyof typeof routesByKind
export type Hop = {
  from: string
  to: string
  kind: RouteKind
  name: string
  line?: number
  targetLine?: number
  callerLine?: number
  callers?: [number, number][]
  sites?: [number, number][]
  targetId?: number
  routines?: Routine[]
  via?: Routine[]
  inferred?: boolean
}
export type Journey = {
  id: string
  kind: RouteKind
  name: string
  steps: Hop[]
  paths: string[]
  inferred: boolean
  search: string
}

/** A contract may have many methods and many consumers. Only join at
 * matching declaration lines, and never guess between several handlers. */
export function journeys(frame: Snapshot, atlas: Atlas) {
  const defs = new Map(frame.routines?.map((r) => [r.path, r.items]))
  function identify(path: string, line?: number) {
    const options = defs.get(path)?.filter((r) => r.line === line)
    return options?.length === 1 ? options[0].id : undefined
  }
  const contracts: Hop[] = (frame.business ?? []).map((edge) => {
    const caller = identify(edge.from, edge.callerLine)
    return {
      ...edge,
      routines: defs.get(edge.from),
      targetId: identify(edge.to, edge.targetLine),
      sites: caller ? [[caller, edge.line]] : undefined,
    }
  })
  const incoming = new Map<string, Hop[]>(),
    outgoing = new Map<string, Hop[]>()
  const add = (index: Map<string, Hop[]>, key: string, link: Hop) => {
    if (!index.has(key)) index.set(key, [])
    index.get(key)!.push(link)
  }
  const key = (path: string, line: number) => path + '\0' + line
  for (const edge of contracts) {
    if (edge.kind !== 'implements') continue
    add(incoming, key(edge.to, edge.targetLine!), edge)
    add(outgoing, key(edge.from, edge.line!), edge)
  }
  const result: Journey[] = []
  function journey(edge: Hop, steps: Hop[] = [edge]) {
    const paths = [steps[0].from, ...steps.map((l) => l.to)]
    const id = [edge.kind, edge.from, edge.to, edge.name, edge.line, edge.targetLine].join('\0')
    const search = [
      ...paths,
      ...paths.map((p) => atlas.byPath.get(p)?.name),
      ...steps.map((s) => s.name),
      routesByKind[edge.kind],
    ]
      .join(' ')
      .toLowerCase()
    result.push({
      id,
      kind: edge.kind,
      name: edge.name,
      steps,
      paths,
      inferred: steps.some((l) => l.inferred),
      search,
    })
  }
  for (const edge of contracts) {
    if (edge.kind !== 'rpc') {
      journey(edge)
      continue
    }
    const before = edge.callerLine ? incoming.get(key(edge.from, edge.callerLine)) : undefined
    const after = outgoing.get(key(edge.to, edge.targetLine!))?.filter((l) => l.name === edge.name)
    journey(edge, [...(before?.length === 1 ? before : []), edge, ...(after?.length === 1 ? after : [])])
  }
  for (const link of frame.links) {
    const names = new Set(link.names)
    for (const d of link.declarations ?? []) {
      names.delete(d.name)
      journey({
        ...link,
        name: (d.receiver ? d.receiver + '.' : '') + d.name,
        line: d.callLine,
        targetLine: d.line,
        callers: d.callers,
        sites: d.sites,
        targetId: d.targetId,
        routines: defs.get(link.from),
        callerLine: d.callers?.[0]?.[0],
      })
    }
    if (names.size || !link.declarations?.length)
      journey({ ...link, name: link.module || [...names].join(' · ') || base(link.to) })
  }
  const rank = Object.keys(routesByKind)
  return result.sort(
    (a, b) =>
      rank.indexOf(a.kind) - rank.indexOf(b.kind) ||
      b.steps.length - a.steps.length ||
      a.name.localeCompare(b.name),
  )
}
export function journeyMap(route: Journey | undefined, at: string | undefined): Overlay {
  const colors = new Map<string, string>(),
    notes = new Map<string, string>()
  const links: Connection[] = []
  if (route) {
    for (const [i, p] of route.paths.entries()) {
      colors.set(p, i === 0 ? '#ffbd56' : i === route.paths.length - 1 ? '#5ce2c1' : '#91b5ff')
      notes.set(p, `第 ${i + 1} 站 · ${route.name}`)
    }
    for (const hop of route.steps)
      links.push({
        from: hop.from,
        to: hop.to,
        kind: hop.kind === 'import' ? 'import' : 'call',
        names: [hop.name],
      })
  } else if (at) colors.set(at, '#ffbd56')
  return { colors, notes, route: links, labels: false }
}

// Search inside one building before stepping onto another road. Keep one
// predecessor per function so cycles terminate and helpers cost no extra stops.
function transfers(items: Routine[], id: number) {
  const byId = new Map(items.map((f) => [f.id, f]))
  const previous = new Map([[id, 0]]),
    queue = [id]
  for (const current of queue) {
    for (const [next] of byId.get(current)?.local ?? []) {
      if (previous.has(next)) continue
      previous.set(next, current)
      queue.push(next)
    }
  }
  return (sites: [number, number][]) => {
    const site = sites.find(([owner]) => owner === id) ?? sites.find(([owner]) => previous.has(owner))
    if (!site) return
    const via: Routine[] = []
    for (let step = site[0]; step && step !== id; step = previous.get(step) ?? 0) {
      const f = byId.get(step)
      if (f) via.push(f)
    }
    return { via: via.reverse(), line: site[1], callerLine: byId.get(site[0])?.line }
  }
}

/** Directed file-level navigation. Each IDL operation is a different
 * vertex: entering one service method cannot exit via another method. */
export function planJourney(
  routes: Journey[],
  from: string,
  to: string,
  includeImports = false,
): Journey | undefined {
  if (!from || !to || from === to) return
  const adjacency = new Map<string, Hop[]>(),
    seen = new Set<string>()
  for (const journey of routes)
    for (const step of journey.steps) {
      if (step.kind === 'schema' || (step.kind === 'import' && !includeImports)) continue
      const key = [step.from, step.to, step.kind, step.line, step.targetLine, step.name].join('\0')
      if (seen.has(key)) continue
      seen.add(key)
      if (!adjacency.has(step.from)) adjacency.set(step.from, [])
      adjacency.get(step.from)!.push(step)
    }
  type Node = { path: string; prev?: Node; via?: Hop }
  const queue: Node[] = [{ path: from }],
    visited = new Set([from])
  for (let i = 0; i < queue.length; i++) {
    const node = queue[i],
      via = node.via
    let reachable: ReturnType<typeof transfers> | undefined
    for (const link of adjacency.get(node.path) ?? []) {
      if (
        via?.kind === 'rpc' &&
        (link.kind !== 'implements' || link.line !== via.targetLine || link.name !== via.name)
      )
        continue
      let hop = link
      if (via?.targetId && link.sites && (link.kind === 'call' || link.kind === 'rpc')) {
        reachable ??= transfers(link.routines ?? [], via.targetId)
        const move = reachable(link.sites)
        if (!move) continue
        hop = { ...link, ...move }
      } else if (
        via?.targetLine &&
        (link.kind === 'call' || link.kind === 'rpc') &&
        link.callerLine &&
        link.callerLine !== via.targetLine
      ) {
        const site = link.callers?.find(([owner]) => owner === via.targetLine)
        if (!site) continue
        hop = { ...link, callerLine: site[0], line: site[1] }
      }
      const address = hop.targetLine ? [hop.to, hop.targetLine, hop.name].join('\0') : hop.to
      if (visited.has(address)) continue
      visited.add(address)
      if (hop.to === to) {
        const steps = [hop]
        for (let n: Node | undefined = node; n?.via; n = n.prev) steps.push(n.via)
        steps.reverse()
        return {
          id: 'navigation',
          name: base(from) + ' → ' + base(to),
          kind: steps[0].kind,
          steps,
          paths: [from, ...steps.map((s) => s.to)],
          inferred: steps.some((s) => s.inferred),
          search: '',
        }
      }
      queue.push({ path: hop.to, via: hop, prev: node })
    }
  }
}
