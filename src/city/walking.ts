import { blockId, dist2, HALF, onLand, PITCH, type Plan, type Point, type Site } from './layout.ts'
import { approach, entrance, streetsOf, type Street } from './streets.ts'

const length = (p: Point, q: Point) => Math.sqrt(dist2(p, q))
const clamp = (n: number, low: number, high: number) => Math.max(low, Math.min(high, n))

/** A reverse tree survives every turn of the camera. Every street has the
 * same length. Seeding from the two ends nearest-first breaks ties by the
 * remaining walk to the destination's own entrance. */
function towards(plan: Plan, target: Site) {
  const { frontage, corners, graph } = streetsOf(plan)
  const street = frontage(target),
    end = approach(target),
    door = entrance(target)
  const queue = [street.a, street.b].sort((a, b) => dist2(corners[a], end) - dist2(corners[b], end))
  const cost = new Float64Array(graph.length).fill(Infinity)
  const next = new Int32Array(graph.length).fill(-1)
  for (const id of queue) cost[id] = length(corners[id], end)
  for (let i = 0; i < queue.length; i++) {
    const current = queue[i]
    for (const other of graph[current]) {
      if (cost[other] !== Infinity) continue
      next[other] = current
      cost[other] = cost[current] + PITCH
      queue.push(other)
    }
  }
  return { street, door, end, cost, next }
}

export function streetGuide(plan: Plan, target?: Site) {
  const { corners, at, segments } = streetsOf(plan)
  const goal = target && towards(plan, target)
  const occupied = new Map<string, Site[]>()
  for (const s of plan.sites.values()) {
    const id = blockId(s.block.i, s.block.j)
    if (!occupied.has(id)) occupied.set(id, [])
    occupied.get(id)!.push(s)
  }
  const bridges = new Map<string, Street>()
  for (const s of segments.values())
    if (s.kind === 'bridge') {
      const p = corners[s.a]
      bridges.set(blockId(Math.round((p.x + HALF) / PITCH), Math.round((p.z + HALF) / PITCH)), s)
    }
  return (point: Point) => {
    const i = Math.round(point.x / PITCH),
      j = Math.round(point.z / PITCH)
    const local = new Set<Street>()
    const buildings: Site[] = []
    for (let x = i - 1; x <= i + 1; x++)
      for (let z = j - 1; z <= j + 1; z++) {
        const id = blockId(x, z)
        const b = plan.blocks.get(id)
        if (!b) continue
        if (!b.canal) {
          buildings.push(...(occupied.get(id) ?? []))
          for (const dir of [-1, 1]) {
            local.add(at(b, true, dir))
            local.add(at(b, false, dir))
          }
        } else if (b.crossing) local.add(bridges.get(id)!)
      }
    // Only the short walk between the visitor and a street can leave the
    // network. Reject shortcuts across the canal or through a building.
    function clear(q: Point) {
      const steps = Math.ceil(length(q, point) / 0.29)
      for (let m = 1; m <= steps; m++) {
        const x = point.x + ((q.x - point.x) * m) / steps,
          z = point.z + ((q.z - point.z) * m) / steps
        if (
          !onLand(plan, x, z) ||
          buildings.some((s) => Math.abs(x - s.x) < s.w / 2 + 0.16 && Math.abs(z - s.z) < s.d / 2 + 0.16)
        )
          return false
      }
      return true
    }
    let nearest: Street | undefined,
      proximity = Infinity
    let best = Infinity,
      from = -1,
      join: Point | undefined
    for (const s of local) {
      const a = corners[s.a],
        b = corners[s.b]
      const projected = { x: clamp(point.x, a.x, b.x), z: clamp(point.z, a.z, b.z) }
      const gap = length(point, projected)
      if (gap < proximity) {
        proximity = gap
        nearest = s
      }
      if (!goal || gap > HALF + 0.38) continue
      const entry = s === goal.street
      const id = goal.cost[s.a] + length(a, projected) < goal.cost[s.b] + length(b, projected) ? s.a : s.b
      const total =
        gap + (entry ? length(goal.end, projected) : goal.cost[id] + length(corners[id], projected))
      if (total >= best || !clear(projected)) continue
      best = total
      from = entry ? -1 : id
      join = projected
    }
    const path: Point[] = []
    if (goal) {
      if (length(point, goal.door) < HALF && clear(goal.door)) path.push(goal.door)
      else if (join) {
        path.push(join)
        for (let n = from; n !== -1; n = goal.next[n]) path.push(corners[n])
        path.push(goal.end, goal.door)
      }
    }
    const waypoints = path.filter((p, index) => !index || dist2(p, path[index - 1]) > 0.0001)
    const distance = waypoints.reduce((len, p, n) => len + length(p, n ? waypoints[n - 1] : point), 0)
    const toward = waypoints.find((q) => dist2(q, point) > 0.88) ?? waypoints.at(-1)
    return { nearest, waypoints, distance, toward }
  }
}
export function turnBy(position: Point, goal: Point, yaw: number) {
  const change = Math.atan2(goal.x - position.x, position.z - goal.z) + yaw
  const angle = Math.atan2(Math.sin(change), Math.cos(change))
  const degrees = (Math.abs(angle) * 180) / Math.PI
  return { angle, text: degrees < 20 ? '直行' : degrees > 148 ? '回转' : angle < 0 ? '向左' : '向右' }
}
