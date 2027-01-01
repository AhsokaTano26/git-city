import { folder } from '../../shared/model.ts'
import { blockId, dist2, HALF, hash, PITCH } from './layout.ts'
import type { Block, Plan, Point, Site } from './layout.ts'

export type Garden = 'fair' | 'market' | 'court' | 'grove' | 'pier' | 'terrace'
export type Street = {
  a: number
  b: number
  alongX: boolean
  kind: 'avenue' | 'quay' | 'lane' | 'bridge'
  main: boolean
  name: string
}
const key = (i: number, j: number, horizontal: boolean) => (horizontal ? 'H' : 'V') + blockId(i, j)
const front = (s: Site) => key(s.block.i, s.block.j + Number(s.front === 1), true)
export const entrance = (s: Site) => ({ x: s.x, z: s.z + s.front * (s.d / 2 + 0.31) })
export const approach = (s: Site) => ({ x: s.x, z: s.block.z + s.front * HALF })

/** One graph for simulated traffic, walking, road paint and call paths. Keep
 * junction order stable even when sorting streets by civic importance. */
function planStreets(plan: Plan) {
  const ids = new Map<string, number>()
  const graph: number[][] = []
  const corners: Point[] = []
  const segments = new Map<string, Street>()
  const land = Array.from(plan.blocks.values()).filter((b) => !b.canal)
  function corner(i: number, j: number) {
    const id = blockId(i, j)
    const prior = ids.get(id)
    if (prior !== undefined) return prior
    const num = graph.length
    ids.set(id, num)
    graph.push([])
    corners.push({ x: i * PITCH - HALF, z: j * PITCH - HALF })
    return num
  }
  function connect(i: number, j: number, alongX: boolean, bridge?: Block['crossing']) {
    const id = key(i, j, alongX)
    const existing = segments.get(id)
    if (existing) {
      existing.kind = 'lane'
      return existing
    }
    const a = corner(i, j),
      b = corner(i + Number(alongX), j + Number(!alongX))
    graph[a].push(b)
    graph[b].push(a)
    const street: Street = {
      a,
      b,
      alongX,
      kind: bridge ? 'bridge' : 'quay',
      main: false,
      name: bridge ? (bridge === 'arch' ? '中央拱桥' : '跨河桥') : '滨水路',
    }
    segments.set(id, street)
    return street
  }
  let bridge: Street | undefined
  for (const { i, j, canal, crossing } of plan.blocks.values()) {
    if (canal) {
      if (crossing) {
        const street = connect(i, j, false, crossing)
        if (crossing === 'arch') bridge = street
      }
      continue
    }
    for (const s of [0, 1]) {
      connect(i, j + s, true)
      connect(i + s, j, false)
    }
  }
  function at(b: Block, alongX: boolean, edge: number) {
    return segments.get(key(b.i + Number(!alongX && edge > 0), b.j + Number(alongX && edge > 0), alongX))!
  }
  const doors = new Map<string, Site[]>()
  const priorities: Street[] = []
  let hall: Street | undefined
  for (const site of plan.sites.values()) {
    const id = front(site)
    if (!doors.has(id)) doors.set(id, [])
    doors.get(id)!.push(site)
    const street = segments.get(id)!
    if (site.use.landmark === 'hall') hall = street
    else if (site.use.landmark === 'station') priorities.push(street)
  }
  for (const [id, s] of segments) {
    const sites = doors.get(id)
    const civic = sites?.find((site) => site.use.landmark)
    if (civic) s.name = civic.use.name + '前街'
    else if (sites?.length) {
      const path = folder(sites[0].file.path)
      s.name = path === '.' ? '根目录街' : path
    } else if (s.kind === 'lane') s.name = s.alongX ? '东西支路' : '南北支路'
  }
  // Form a spine at city hall, or at the nearest central junction for
  // libraries. Only extend it over streets that really exist.
  const origin =
    hall ??
    priorities[0] ??
    bridge ??
    [...segments.values()].reduce((a, b) =>
      dist2(corners[a.a], plan.center) <= dist2(corners[b.a], plan.center) ? a : b,
    )
  const edgeOf = (a: number, b: number) => {
    const A = corners[a],
      B = corners[b]
    return segments.get(
      key(
        Math.round((Math.min(A.x, B.x) + HALF) / PITCH),
        Math.round((Math.min(A.z, B.z) + HALF) / PITCH),
        A.z === B.z,
      ),
    )!
  }
  function main(s: Street) {
    s.main = true
    if (s.kind === 'bridge') return
    if (s.name === '滨水路' || s.name === '东西支路' || s.name === '南北支路')
      s.name = s.alongX ? '中央大道' : '通港大道'
    s.kind = 'avenue'
  }
  const parent = new Int32Array(graph.length).fill(-1)
  const queue = [origin.a]
  parent[origin.a] = origin.a
  for (let k = 0; k < queue.length; k++) {
    const a = queue[k]
    for (const b of graph[a])
      if (parent[b] === -1) {
        parent[b] = a
        queue.push(b)
      }
  }
  const extend = (start: number, alongX: boolean) => {
    for (const direction of [-1, 1]) {
      let p = start
      const axis = alongX ? 'x' : 'z'
      while (true) {
        const next = graph[p].find((n) => (corners[n][axis] - corners[p][axis]) * direction > 0)
        if (next === undefined) break
        main(edgeOf(p, next))
        p = next
      }
    }
  }
  main(origin)
  extend(origin.a, true)
  extend(bridge?.a ?? origin.a, false)
  if (bridge) priorities.push(bridge)
  for (const street of priorities) {
    main(street)
    let node = street.a
    while (parent[node] !== -1 && node !== parent[node]) {
      main(edgeOf(node, parent[node]))
      node = parent[node]
    }
  }
  // Give central amenities a fixed address. A vacant lot by a river or
  // station serves a different purpose from one in the middle of a district.
  const gardens = new Map<Block, Garden>()
  for (const block of land.filter((b) => b.park).sort((a, b) => a.j - b.j || a.i - b.i)) {
    const { i, j } = block
    const seed = hash(blockId(i, j))
    const edges = [at(block, true, 1), at(block, true, -1), at(block, false, 1), at(block, false, -1)]
    const shore = edges.some((e) => e.kind === 'quay')
    const nearStation = [
      [0, 1],
      [0, -1],
      [-1, 0],
      [1, 0],
    ].some(([u, v]) => plan.blocks.get(blockId(i + u, j + v))?.landmark === 'station')
    const variants: Garden[] = nearStation
      ? ['market']
      : shore
        ? ['pier', 'grove', 'terrace', 'pier', 'market']
        : edges.some((e) => e.main)
          ? ['market', 'terrace', 'court']
          : ['grove', 'court', 'terrace', 'grove']
    const adjacent = [plan.blocks.get(blockId(i - 1, j)), plan.blocks.get(blockId(i, j - 1))]
    let choice = variants[seed % variants.length]
    for (let k = 1; k < variants.length && adjacent.some((b) => b && gardens.get(b) === choice); k++) {
      choice = variants[(seed + k) % variants.length]
    }
    gardens.set(block, block.fair ? 'fair' : choice)
  }
  return { corners, graph, segments, at, gardens, frontage: (s: Site) => segments.get(front(s))! }
}

export type StreetNetwork = ReturnType<typeof planStreets>
const cache = new WeakMap<Plan, StreetNetwork>()
export function streetsOf(plan: Plan) {
  const known = cache.get(plan)
  if (known) return known
  const streets = planStreets(plan)
  cache.set(plan, streets)
  return streets
}
