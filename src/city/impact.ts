import type { Comparison, Delta } from '../../shared/review.ts'
import { isTest } from '../../shared/zoning.ts'
import { dependency, functionGraph, pointKey, type Arc, type FunctionGraph, type Point } from './functions.ts'

export type Depth = 1 | 2 | 3 | 5
export interface ReachOptions {
  depth: Depth
  imports?: boolean
}
export type Version = 'left' | 'right'
export interface SiteChange {
  side: Version
  arc: Arc
}
export interface Cause {
  point: Point
  reason: 'body' | 'add' | 'remove' | 'file' | 'link' | 'focus'
  arc?: Arc
}
interface Step {
  arc: Arc
  next?: Step
}
export interface Reach {
  path: string
  test: boolean
  depth: number
  cause: Cause
  trail?: Step
  inferred: boolean
}
export function evidence(reach: Reach) {
  const result: Arc[] = []
  for (let step = reach.trail; step; step = step.next) result.push(step.arc)
  if (reach.cause.arc) result.push(reach.cause.arc)
  return result
}

/** Reverse search uses separate queues for each inter-file distance. Helpers
 * within a building are free hops. Record a shared tail instead of copying
 * an entire path at each step (long helper chains and cycles are possible). */
export function callers(graph: FunctionGraph, seeds: Cause[], options: ReachOptions) {
  const hits = new Map<string, Reach>()
  const seen = new Set<Point>()
  const visitedModules = new Set<string>()
  interface Visit {
    point: Point
    cause: Cause
    trail?: Step
    inferred: boolean
  }
  // Within one distance, exhaust concrete calls (including free local
  // helpers) before accepting an inferred route to the same caller.
  const newLayer = (): [Visit[], Visit[]] => [[], []]
  let current = newLayer()
  for (const cause of seeds) {
    const inferred = cause.reason === 'file' || !!cause.arc?.inferred
    current[Number(inferred)].push({ point: cause.point, cause, inferred })
  }
  for (let depth = 0; depth <= options.depth && (current[0].length || current[1].length); depth++) {
    const next = newLayer()
    for (const queue of current)
      for (const visit of queue) {
        const { point, cause, trail, inferred } = visit
        if (seen.has(point)) continue
        seen.add(point)
        const path = point.path
        if (!hits.has(path)) hits.set(path, { path, test: isTest(path), depth, cause, trail, inferred })
        const follow = (arc: Arc) => {
          if (seen.has(arc.from)) return
          const local = path === arc.from.path
          if (!local && depth === options.depth) return
          const uncertain = inferred || arc.inferred
          const layer = local ? current : next
          layer[Number(uncertain)].push({
            point: arc.from,
            cause,
            trail: { arc, next: trail },
            inferred: uncertain,
          })
        }
        for (const arc of graph.incoming.get(point) ?? []) if (!dependency(arc)) follow(arc)
        if (options.imports && !visitedModules.has(path)) {
          visitedModules.add(path)
          const module = graph.files.get(path)!.get(0)!
          for (const arc of graph.incoming.get(module) ?? []) if (dependency(arc)) follow(arc)
        }
      }
    current = next
  }
  return hits
}

function pointChanges(
  graph: FunctionGraph,
  other: FunctionGraph,
  changes: Delta[],
  side: Version,
  unchanged: Set<string>,
) {
  const seeds: Cause[] = []
  const left = side === 'left'
  for (const item of changes) {
    const path = left ? (item.oldPath ?? item.path) : item.path
    if (item.kind === 'config' || item.kind === 'mode' || unchanged.has(item.path)) continue
    const nodes = graph.files.get(path)
    if (!nodes) continue
    const previous = other.files.get(left ? item.path : (item.oldPath ?? item.path))
    for (const p of nodes.values()) {
      if (!p.routine) continue
      const peer = previous && other.points.get(pointKey(previous.get(0)!.path, p.symbol))
      if (!peer) seeds.push({ point: p, reason: left ? 'remove' : 'add' })
      else if (!p.routine.digest || !peer.routine?.digest) seeds.push({ point: p, reason: 'file' })
      else if (p.routine.digest !== peer.routine.digest) seeds.push({ point: p, reason: 'body' })
    }
    // Also permit opt-in file dependency tracing for non-function changes,
    // without implicating callers of an unrelated method in the same file.
    seeds.push({ point: nodes.get(0)!, reason: 'file' })
  }
  return seeds
}

function siteChanges(left: FunctionGraph, right: FunctionGraph, moves: Map<string, string>) {
  const groups = new Map<string, Record<Version, Arc[]>>()
  const key = (e: Arc, old: boolean) => {
    const id = (p: Point) => (old ? pointKey(moves.get(p.path) ?? p.path, p.symbol) : p.key)
    return JSON.stringify([id(e.from), id(e.to), e.kind])
  }
  // Compare multisets. Shifting a declaration or moving a complete file does
  // not change a call. Adding a second call on the very same line does.
  for (const [side, edges] of [
    ['left', left.edges],
    ['right', right.edges],
  ] as const) {
    for (const arc of edges) {
      const k = key(arc, side === 'left')
      if (!groups.has(k)) groups.set(k, { left: [], right: [] })
      groups.get(k)![side].push(arc)
    }
  }
  const sites: SiteChange[] = []
  for (const side of ['right', 'left'] as const)
    for (const group of groups.values()) {
      const more = group[side],
        less = group[side === 'left' ? 'right' : 'left']
      const count = more.length - less.length
      if (count <= 0) continue
      // Cancel matching lines before accounting for shifts. With two
      // occurrences on separate lines, preserve the one actually removed.
      const lines = new Map<number, number>()
      for (const e of less) lines.set(e.line, (lines.get(e.line) ?? 0) + 1)
      const remaining = more.filter((e) => {
        const n = lines.get(e.line) ?? 0
        if (n) lines.set(e.line, n - 1)
        return n === 0
      })
      for (const arc of remaining.slice(-count)) sites.push({ side, arc })
    }
  return sites
}

export function compareGraph(pair: Comparison) {
  const left = functionGraph(pair.left),
    right = functionGraph(pair.right)
  const moves = new Map<string, string>()
  const unchanged = new Set<string>()
  const oldFiles = new Map(pair.left.files.map((f) => [f.path, f.hash]))
  const newFiles = new Map(pair.right.files.map((f) => [f.path, f.hash]))
  for (const change of pair.changes)
    if (change.oldPath) {
      moves.set(change.oldPath, change.path)
      if (oldFiles.get(change.oldPath) === newFiles.get(change.path)) unchanged.add(change.path)
    }
  const sites = siteChanges(left, right, moves)
  const seeds = {
    left: pointChanges(left, right, pair.changes, 'left', unchanged),
    right: pointChanges(right, left, pair.changes, 'right', unchanged),
  }
  // Config changes (e.g. a path alias) can reroute an unchanged caller.
  const changed = {
    left: new Set(seeds.left.map((s) => s.point)),
    right: new Set(seeds.right.map((s) => s.point)),
  }
  for (const { side, arc } of sites) {
    // Deleting a function leaves incoming calls in A. They are one hop
    // upstream of the deletion, not unrelated new roots in that frame.
    if (!changed[side].has(arc.to)) seeds[side].push({ point: arc.from, reason: 'link', arc })
  }
  return { left, right, moves, sites, seeds, changes: pair.changes }
}
export type GraphPair = ReturnType<typeof compareGraph>

export interface ImpactItem {
  path: string
  change?: Delta
  reach?: Reach
  side: Version
  test: boolean
}
/** Never stitch half a path in A to half a path in B. Trace each version
 * independently, then prefer the shortest explanation, favouring B on ties. */
export function impact(model: GraphPair, options: ReachOptions, focus?: string) {
  const hits = new Map<string, ImpactItem>()
  for (const change of model.changes) {
    if (change.kind === 'config' || (focus && change.path !== focus)) continue
    hits.set(change.path, {
      path: change.path,
      change,
      test: isTest(change.path),
      side: change.kind === 'remove' ? 'left' : 'right',
    })
  }
  for (const side of ['right', 'left'] as const) {
    const seeds = model.seeds[side].filter((s) => {
      const path = s.point.path
      if (focus && (side === 'left' ? (model.moves.get(path) ?? path) : path) !== focus) return false
      return !s.arc || !dependency(s.arc) || options.imports
    })
    for (const reach of callers(model[side], seeds, options).values()) {
      const path = side === 'left' ? (model.moves.get(reach.path) ?? reach.path) : reach.path
      const old = hits.get(path)
      if (
        old?.reach &&
        (old.reach.depth < reach.depth ||
          (old.reach.depth === reach.depth && (!old.reach.inferred || reach.inferred)))
      )
        continue
      hits.set(path, { path, side, change: old?.change, test: isTest(path), reach })
    }
  }
  return [...hits.values()].sort(
    (a, b) =>
      Number(!!b.change) - Number(!!a.change) ||
      (a.reach?.depth ?? 0) - (b.reach?.depth ?? 0) ||
      a.path.localeCompare(b.path),
  )
}
