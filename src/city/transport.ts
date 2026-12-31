import * as T from 'three'
import type { Connection } from '../../shared/model.ts'
import { folder } from '../../shared/model.ts'
import { Batch, mix } from './geometry.ts'
import { dist2, HALF, PITCH, palette } from './layout.ts'
import type { Plan, Point, Site } from './layout.ts'

export interface Layers {
  labels: boolean
  daylight?: boolean
  calls: boolean
  metro: boolean
  traffic: boolean
  all: boolean
}

export interface Route {
  link: Connection
  points: Point[]
  style: number
}
const nodeId = (x: number, z: number) => x + ',' + z

export function routes(plan: Plan, links: Connection[]): Route[] {
  if (!links.length) return []
  // Number each junction once. Preserve street insertion order so equally
  // short routes choose the same bridges at every playback speed.
  const ids = new Map<string, number>()
  const corners: Point[] = []
  const graph: number[][] = []
  function corner(i: number, j: number) {
    const key = nodeId(i, j)
    const old = ids.get(key)
    if (old !== undefined) return old
    const index = graph.length
    ids.set(key, index)
    graph.push([])
    corners.push({ x: PITCH * i - HALF, z: PITCH * j - HALF })
    return index
  }
  function connect(a: number, b: number) {
    if (graph[a].includes(b)) return
    graph[a].push(b)
    graph[b].push(a)
  }
  for (const { i, j, canal, crossing } of plan.blocks.values()) {
    if (canal) {
      if (crossing) connect(corner(i, j), corner(i, j + 1))
      continue
    }
    for (const s of [0, 1]) {
      connect(corner(i, j + s), corner(i + 1, j + s))
      connect(corner(i + s, j), corner(i + s, j + 1))
    }
  }

  const address = (s: Site) => {
    const j = s.block.j + Number(s.front === 1)
    const entry = { x: s.x, z: s.block.z + s.front * HALF }
    const ends = [corner(s.block.i, j), corner(s.block.i + 1, j)]
    return {
      style: s.style,
      door: { x: s.x, z: s.z + s.front * (s.d / 2 + 0.31) },
      entry,
      ends,
      offset: ends.map((id) => Math.sqrt(dist2(corners[id], entry))),
    }
  }
  type Door = ReturnType<typeof address>
  const doors = new Map<string, Door>()
  const streets = new Map<number, { index: number; src: Door; dst: Door }[]>()
  for (const [path, site] of plan.sites) doors.set(path, address(site))
  for (const [index, link] of links.entries()) {
    const src = doors.get(link.from),
      dst = doors.get(link.to)
    if (!src || !dst) continue
    const start = src.ends[0]
    if (!streets.has(start)) streets.set(start, [])
    streets.get(start)!.push({ index, src, dst })
  }

  // All doors on the same stretch of road share two starting junctions.
  // Two reusable breadth-first trees suffice even for thousands of links.
  const queue = new Int32Array(graph.length)
  const trees = [0, 1].map(() => ({
    parent: new Int32Array(graph.length),
    steps: new Int32Array(graph.length),
  }))
  function shortest(from: number, { parent, steps }: (typeof trees)[number]) {
    steps.fill(-1)
    steps[from] = 0
    parent[from] = -1
    queue[0] = from
    let size = 1
    for (let head = 0; head < size; head++) {
      const current = queue[head]
      for (const next of graph[current]) {
        if (steps[next] !== -1) continue
        parent[next] = current
        steps[next] = steps[current] + 1
        queue[size++] = next
      }
    }
  }
  const result = new Array<Route>(links.length)
  for (const group of streets.values()) {
    let ready = false
    for (const { index, src, dst } of group) {
      const route: Point[] = []
      if (src.ends[0] !== dst.ends[0]) {
        if (!ready) {
          for (let i = 0; i < 2; i++) shortest(src.ends[i], trees[i])
          ready = true
        }
        let min = Infinity,
          first = 0,
          end = -1
        for (let i = 0; i < 2; i++)
          for (let j = 0; j < 2; j++) {
            const count = trees[i].steps[dst.ends[j]]
            if (count < 0) continue
            const len = count * PITCH + src.offset[i] + dst.offset[j]
            if (len < min) {
              min = len
              first = i
              end = dst.ends[j]
            }
          }
        if (end === -1) continue
        for (let id = end; id !== -1; id = trees[first].parent[id]) route.push(corners[id])
        route.reverse()
      }
      const points = [src.door, src.entry, ...route, dst.entry, dst.door]
      result[index] = {
        link: links[index],
        points: points.filter((p, i) => !i || dist2(p, points[i - 1]) > 0.001),
        style: src.style,
      }
    }
  }
  // Restore the original link order for labels and animated traffic.
  return result.filter(Boolean)
}

/** Pick representative imports between busy districts. Favor street segments that
 * are visible from the initial camera and that haven't already been painted. */
export function overview(all: Route[], kind: Connection['kind'], limit: number, plan?: Plan) {
  const groups = new Map<string, { count: number; routes: Route[] }>()
  for (const route of all) {
    if (route.link.kind !== kind) continue
    const a = folder(route.link.from),
      b = folder(route.link.to)
    const key = [a, b].sort().join('\0')
    if (!groups.has(key)) groups.set(key, { count: 0, routes: [] })
    const group = groups.get(key)!
    group.count += (a === b ? 0.2 : 1) * (route.link.names.length + 1)
    group.routes.push(route)
  }
  const ranked = [...groups.values()].sort((a, b) => b.count - a.count).slice(0, limit * 3)
  const boxes =
    plan && plan.sites.size <= 220
      ? [...plan.sites.values()].map(
          (s) =>
            new T.Box3(
              new T.Vector3(s.x - s.w / 2, 0, s.z - s.d / 2),
              new T.Vector3(s.x + s.w / 2, s.height + 0.4, s.z + s.d / 2),
            ),
        )
      : []
  const ray = new T.Ray(new T.Vector3(), new T.Vector3(0.62, 0.59, 0.79).normalize())
  const cache = new Map<string, number>()
  const candidates = ranked.flatMap((group) =>
    group.routes.map((route) => {
      const parts: { id: string; score: number }[] = []
      for (let i = 2; i < route.points.length - 1; i++) {
        const a = route.points[i - 1],
          b = route.points[i]
        const id = segmentId(a, b)
        let score = cache.get(id)
        if (score === undefined) {
          let exposed = 0
          for (const f of [0.1, 0.3, 0.5, 0.7, 0.9]) {
            ray.origin.set(a.x + (b.x - a.x) * f + 0.46, 0.3, a.z + (b.z - a.z) * f + 0.46)
            if (!boxes.some((box) => ray.intersectsBox(box))) exposed++
          }
          score = Math.sqrt(dist2(a, b)) * (0.12 + exposed / 5)
          cache.set(id, score)
        }
        parts.push({ id, score })
      }
      return { route, parts, group }
    }),
  )
  const usedGroups = new Set<(typeof ranked)[number]>()
  const usedParts = new Set<string>()
  const result: Route[] = []
  for (let n = 0; n < limit; n++) {
    let best: (typeof candidates)[number] | undefined,
      highest = 0
    for (const c of candidates) {
      if (usedGroups.has(c.group)) continue
      const length = c.parts.reduce((sum, p) => sum + p.score * (usedParts.has(p.id) ? 0.03 : 1), 0)
      const score = (1 + Math.log2(c.group.count + 1)) * Math.sqrt(length + 0.5)
      if (score > highest) {
        highest = score
        best = c
      }
    }
    if (!best) break
    usedGroups.add(best.group)
    for (const part of best.parts) usedParts.add(part.id)
    result.push(best.route)
  }
  return result
}

function segmentId(a: Point, b: Point) {
  const id = (p: Point) => nodeId(Math.round(p.x * 100), Math.round(p.z * 100))
  return [id(a), id(b)].sort().join('|')
}

export function strip(
  geo: Batch,
  a: Point,
  b: Point,
  offset: number,
  y: number,
  width: number,
  color: string,
) {
  const len = Math.sqrt(dist2(a, b))
  if (len < 0.001) return
  const dx = (b.x - a.x) / len,
    dz = (b.z - a.z) / len
  geo.plane(
    (a.x + b.x) / 2 - dz * offset,
    y,
    (a.z + b.z) / 2 + dx * offset,
    len + width,
    width,
    color,
    Math.atan2(dz, dx),
  )
}

export function trafficOverlay(
  all: Route[],
  layers: Layers,
  focus: string | null,
  target: string | null,
  material: T.Material,
  xray = false,
  plan?: Plan,
  guided = false,
) {
  const group = new T.Group()
  const tracks = new Batch()
  const lamps: { path: Point[]; total: number; lengths: number[]; y: number }[] = []
  const stations = new Set<string>()
  const painted = new Set<string>()
  for (const kind of ['call', 'import'] as const) {
    const metro = kind === 'import'
    if (metro ? !layers.metro : !layers.calls) continue
    const selected = focus
      ? all.filter(
          (r) =>
            r.link.kind === kind &&
            (r.link.from === focus || r.link.to === focus) &&
            (!target || r.link.from === target || r.link.to === target),
        )
      : layers.all || !metro
        ? all.filter((r) => r.link.kind === kind)
        : overview(all, kind, 5, plan)
    for (const [index, route] of selected.entries()) {
      const { points } = route
      const outward = !focus || route.link.from === focus
      const color = metro
        ? focus
          ? outward
            ? '#58e2dd'
            : '#f39db1'
          : layers.all
            ? palette[route.style].dot
            : ['#80dbd3', '#e58275', '#91b9eb', '#9dc98c', '#d9addd'][index % 5]
        : focus
          ? outward
            ? '#ffac12'
            : '#ff6240'
          : '#ffbf61'
      // Normal mode projects the subway onto the road. The cutaway shows the same
      // route below grade, offset from the centre lane, with vertical shafts to its stops.
      const y = metro ? (xray ? -0.88 : 0.236) + (index % 5) * 0.004 : focus || layers.all ? 0.154 : 0.04
      const offset = metro ? 0.46 : 0
      const path = (metro || !(focus || layers.all) ? points.slice(1, -1) : points).map((p) => ({
        x: p.x + offset,
        z: p.z + offset,
      }))
      const lengths: number[] = []
      let total = 0
      for (let i = 1; i < path.length; i++) {
        const a = path[i - 1],
          b = path[i]
        const len = Math.sqrt(dist2(a, b))
        total += len
        lengths.push(total)
        if (!len) continue
        const id = segmentId(a, b) + kind
        if (painted.has(id)) continue
        painted.add(id)
        if (metro || focus || guided) {
          const w = metro ? (focus ? 0.32 : layers.all ? 0.36 : 0.26) : 0.23
          strip(
            tracks,
            a,
            b,
            0,
            y,
            w + (metro && !focus && !layers.all ? 0.16 : 0.126),
            xray || focus ? '#f6e7ba' : '#193342',
          )
          strip(tracks, a, b, 0, y + 0.009, w, color)
          const dx = (b.x - a.x) / len,
            dz = (b.z - a.z) / len
          if ((focus || guided) && len > 2.5) {
            const x = (a.x + b.x) / 2,
              z = (a.z + b.z) / 2
            const tip: [number, number, number] = [x + dx * 0.38, y + 0.024, z + dz * 0.38]
            const left: [number, number, number] = [
              x - dx * 0.18 - dz * 0.22,
              y + 0.024,
              z - dz * 0.18 + dx * 0.22,
            ]
            const right: [number, number, number] = [
              x - dx * 0.18 + dz * 0.22,
              y + 0.024,
              z - dz * 0.18 - dx * 0.22,
            ]
            tracks.face(tip, right, left, null, '#ffffff')
          }
        } else {
          // Unselected call routes use dotted road paint rather than overlapping bright lines.
          const count = Math.floor(len / 1.1)
          for (let k = 0; k < count; k++) {
            const t = (k + 0.5) / count
            tracks.plane(
              a.x + (b.x - a.x) * t,
              y,
              a.z + (b.z - a.z) * t,
              0.53,
              xray ? 0.16 : 0.087,
              color,
              Math.atan2(b.z - a.z, b.x - a.x),
            )
          }
        }
      }
      if (metro || focus || guided) {
        for (const index of [1, points.length - 2]) {
          const p = points[index],
            key = nodeId(p.x, p.z) + kind
          if (stations.has(key)) continue
          stations.add(key)
          const r = metro ? (focus || layers.all ? 0.49 : 0.46) : 0.23
          const x = p.x + offset,
            z = p.z + offset
          if (xray && metro) tracks.post(x, y, z, 0.09, 0.082, 0.95, color, 6)
          tracks.post(x, y + 0.02, z, r + 0.09, r + 0.09, 0.011, '#ffffff', 14)
          tracks.post(x, y + 0.039, z, r, r, 0.012, color, 14)
          tracks.post(x, y + 0.058, z, r * 0.5, r * 0.5, 0.015, '#fffdf4', 12)
        }
        if (total > 0 && lamps.length < 28) lamps.push({ path, total, lengths, y: y + 0.12 })
      }
    }
  }
  if (tracks.length) {
    const network = tracks.mesh(material, false)
    network.renderOrder = xray ? 5 : 0
    group.add(network)
  }
  const glow = new T.InstancedMesh(new T.SphereGeometry(0.125, 7, 5), material, lamps.length)
  if (lamps.length) {
    const color = mix('#ffffff', '#c4ffff', 0.15)
    const g = glow.geometry
    const rgb = new Float32Array(g.getAttribute('position').count * 3)
    for (let i = 0; i < rgb.length; i += 3) color.toArray(rgb, i)
    g.setAttribute('color', new T.BufferAttribute(rgb, 3))
    glow.frustumCulled = false
    glow.renderOrder = xray ? 6 : 0
    group.add(glow)
  } else glow.geometry.dispose()
  const matrix = new T.Matrix4()
  function animate(t: number) {
    for (const [i, { path, total, lengths, y }] of lamps.entries()) {
      const d = (t * 4 + i * 7) % total
      const k = lengths.findIndex((v) => v >= d)
      if (k < 0) continue
      const a = path[k],
        b = path[k + 1]
      const frac = (d - (lengths[k - 1] || 0)) / Math.max(1e-5, lengths[k] - (lengths[k - 1] || 0))
      matrix.makeTranslation(a.x + (b.x - a.x) * frac, y, a.z + (b.z - a.z) * frac)
      glow.setMatrixAt(i, matrix)
    }
    glow.instanceMatrix.needsUpdate = true
  }
  return { group, animate }
}
