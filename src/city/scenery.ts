import * as T from 'three'
import { GROUND, PAVING } from './buildings.ts'
import { Batch, lit } from './geometry.ts'
import { bridgeHalfWidth, HALF, LOT, PITCH, SIDEWALK, blockId, hash, random } from './layout.ts'
import type { Block, Plan } from './layout.ts'
import { car, ferrisWheel, lamp, metroStation, paints, tree } from './props.ts'
import { planting } from './landing.ts'
import { garden, pocket } from './gardens.ts'
import { streetsOf, type StreetNetwork } from './streets.ts'
import { bridge, ferry, tram, wharf, sailing } from './river.ts'
import { WATER } from './sea.ts'
import { plaza } from './plaza.ts'
import { pedestrians } from './people.ts'

const road = '#3f4853',
  curb = '#c1b8a4',
  lane = '#e0d4b2',
  foam = '#82a6b4'

export function streets(
  b: Block,
  pavement: Batch,
  g: Batch,
  lod: number,
  network: StreetNetwork,
  detailOnly = false,
) {
  const { x, z } = b
  if (!detailOnly) {
    pavement.box(x, -0.33, z, PITCH, 0.66, PITCH, road)
    pavement.box(x, GROUND / 2, z, 2 * SIDEWALK, GROUND, 2 * SIDEWALK, PAVING)
  }
  for (const edge of [-1, 1]) {
    for (const alongX of [true, false]) {
      const paint = (u: number, v: number, y: number, w: number, d: number, c: string) =>
        pavement.plane(
          x + (alongX ? u : v * edge),
          y,
          z + (alongX ? v * edge : u),
          alongX ? w : d,
          alongX ? d : w,
          c,
        )
      const segment = network.at(b, alongX, edge)
      const main = segment.main
      const laneWidth = main ? 0 : segment.kind === 'quay' ? 0.23 : 0.34
      if (!detailOnly) {
        // Each block owns its half of a road. A single shared classification
        // keeps the two curbs in agreement, even along the canal.
        if (main) {
          paint(0, HALF - 0.902, 0.004, 10.47, 1.804, '#383f47')
          paint(0, HALF - 0.083, 0.018, 8.47, 0.056, '#e9af50')
          paint(0, SIDEWALK + 0.242, 0.012, 8.11, 0.351, '#995647')
          if (!lod)
            for (let i = -2; i <= 2; i++) paint(i * 1.67, SIDEWALK + 0.237, 0.016, 0.51, 0.032, '#fce5b0')
        } else {
          paint(
            0,
            SIDEWALK + laneWidth / 2,
            GROUND - 0.014,
            10.47,
            laneWidth,
            segment.kind === 'quay' ? '#c0ac8d' : '#9e9686',
          )
          paint(0, HALF - 0.75, 0.003, 10.48, 1.493, segment.kind === 'quay' ? '#6e6d65' : '#53575c')
        }
        paint(0, SIDEWALK - 0.06, GROUND + 0.004, 10.45, 0.114, curb)
        paint(0, SIDEWALK + (main ? 0.47 : laneWidth + 0.092), 0.016, 10.38, main ? 0.071 : 0.032, lane)
      }
      if (lod === 2) continue
      for (const end of [-1, 1]) {
        for (let i = 0; i < (main ? 6 : 4); i++)
          paint(end * 4.81, HALF - 0.16 - i * 0.265, 0.02, main ? 0.76 : 0.53, main ? 0.162 : 0.11, lane)
        paint(end * 4.28, HALF - 0.74, 0.02, 0.067, 1.23, lane)
        if (main && end === (alongX ? edge : -edge)) {
          paint(end * 2.88, HALF - 0.855, 0.021, 1, 0.068, lane)
          for (const s of [-1, 1]) {
            const px = alongX ? x + end * 3.24 : x + edge * (HALF - 0.855)
            const pz = alongX ? z + edge * (HALF - 0.855) : z + end * 3.24
            pavement.plane(
              px + (alongX ? 0 : 0.091 * s),
              0.023,
              pz + (alongX ? 0.091 * s : 0),
              0.384,
              0.064,
              lane,
              (alongX ? 0 : Math.PI * 0.5) + s * end * (alongX ? -0.58 : 0.58),
            )
          }
        }
      }
      if (!main) for (let i = -3; i <= 3; i++) paint(i * 1.12, HALF - 0.12, 0.016, 0.41, 0.035, '#dcdccf')
      if (lod === 0)
        for (let k = -4; k <= 4; k++) paint(k * 1.09, 4.8, GROUND + 0.006, 0.016, 0.76, '#b8bfc1')
    }
    if (lod < 2) {
      lamp(g, x + edge * 4.93, z + edge * 4.45, edge)
      // Sodium pools are baked into the paving to keep the scene down to one directional light.
      const lampX = x + edge * 5.96,
        lampZ = z + edge * 4.46
      if (!lod) pavement.shadow(lampX, 0.006, lampZ, 0.72, 1.29, road, lit('#ffa045', 0.53))
    }
  }
}

function coast(
  b: Block,
  dx: number,
  dz: number,
  pavement: Batch,
  g: Batch,
  seed: number,
  lod: number,
  plan?: Plan,
) {
  const rng = random(seed)
  const alongX = !!dz
  const segment = (u: number, v: number) =>
    [b.x + dx * (HALF + v) + u * dz, b.z + dz * (HALF + v) - u * dx] as const
  const box = (u: number, v: number, y: number, w: number, d: number, h: number, c: string) => {
    const [x, z] = segment(u, v)
    pavement.box(x, y, z, alongX ? w : d, h, alongX ? d : w, c)
  }
  // Both blocks sharing a bridge abutment must stop their railings short of its deck.
  const opening = (end: number) => {
    if (!dz || !plan) return 0
    const span = plan.blocks.get(blockId(b.i + (dz * end > 0 ? 1 : 0), b.j + dz))?.crossing
    return bridgeHalfWidth(span)
  }
  const lo = -HALF + opening(-1),
    hi = HALF - opening(1)
  const a = opening(-1) ? lo : lo - 0.68,
    c = opening(1) ? hi : hi + 0.68
  const mid = (a + c) / 2,
    length = c - a
  box(mid, 0.28, -0.71, length, 1.7, 1.55, '#635e56')
  box(mid, 0.32, 0.023, length, 1.65, 0.153, '#bcb5a6')
  box(mid, 1.08, 0.135, length, 0.21, 0.18, '#b6a88d')
  box(mid, 1.09, -0.9, length, 0.176, 0.17, '#344852')
  if (lod === 2) return
  for (let k = Math.max(-6, Math.ceil(lo + 0.15)); k <= Math.min(6, hi - 0.15); k++) {
    box(k, 1.116, -0.46, 0.056, 0.177, 1.33, '#494749')
    box(k, 1.166, 0.297, 0.07, 0.062, 0.401, '#424955')
    if (k % 2 === 0) {
      const [x, z] = segment(k, 1.18)
      g.box(x, 0.477, z, 0.115, 0.086, 0.115, lit('#ffc263', 1.17))
    }
    if (k % 3 === 0) {
      box(k, 1.183, -0.57, 0.377, 0.25, 0.82, '#454447')
      box(k, 1.18, 0.044, 0.23, 0.214, 0.38, '#cd8036')
    }
    if (!lod) {
      const [x, z] = segment(k + rng(), 1.28 + rng() * 0.51)
      pavement.plane(x, WATER + 0.015, z, 0.09 + rng() * 0.23, 0.036, foam, rng() * 0.9)
    }
  }
  box(mid, 1.166, 0.44, length, 0.037, 0.054, '#938273')
  if (seed % 3)
    for (let m = -4; m <= 4; m += 4) {
      const [x, z] = segment(m, 0.49)
      tree(g, x, z, 0.76 + rng() * 0.53, seed + 12 + m, lod > 0, 0.124)
    }
}

export const DEMOLITION_MS = 425

/** When the island contracts, the old buildings need their own pavement until
 * they have finished coming down. Keep only the discontinued parcels. */
export function recedingLand(old: Plan, next: Plan, material: T.Material) {
  const base = new Batch()
  for (const [id, b] of old.blocks) {
    if (next.blocks.has(id) || b.canal) continue
    streets(b, base, base, 2, streetsOf(old))
    for (const [dx, dz] of [
      [0, 1],
      [1, 0],
      [0, -1],
      [-1, 0],
    ]) {
      const neighbor = blockId(b.i + dx, b.j + dz)
      if (!old.blocks.has(neighbor) && !next.blocks.has(neighbor))
        coast(b, dx, dz, base, base, hash(id) + dx * 123 + dz * 387, 2)
    }
  }
  if (!base.length) return
  const mesh = base.mesh(material, false)
  return {
    mesh,
    update(elapsed: number) {
      const progress = T.MathUtils.smoothstep(elapsed, DEMOLITION_MS, DEMOLITION_MS + 210)
      mesh.position.y = (WATER - 0.5) * progress
      return progress < 1
    },
  }
}

export function landscape(plan: Plan, material: T.Material, lod: number) {
  const group = new T.Group()
  const mobile = new T.Group()
  const moving: ((time: number) => void)[] = []
  const all = [...plan.blocks.values()]
  const center = plan.center
  const withNeighbor = (b: Block, i: number, j: number) => {
    const neighbor = plan.blocks.get(blockId(b.i + i, b.j + j))
    return !!neighbor && !neighbor.canal
  }
  const network = streetsOf(plan)
  const parkBlock = all.find((b) => b.fair)
  const land = all.filter((b) => !b.canal)
  const front = land.reduce((a, b) => (b.z > a.z || (b.z === a.z && b.x > a.x) ? b : a))
  const back = land.reduce((a, b) => (b.z < a.z || (b.z === a.z && b.x < a.x) ? b : a))
  const occupied = new Set([...plan.sites.values()].map((s) => s.x + ',' + s.z))
  const roadCorners = new Set<string>()

  for (let i = 0; i < all.length; i += 20) {
    const g = new Batch(),
      pavement = new Batch()
    for (const block of all.slice(i, i + 20)) {
      const { x, z } = block,
        id = blockId(block.i, block.j)
      const seed = hash(id),
        rng = random(seed)
      if (block.canal) {
        bridge(g, block, lod < 2)
        if (block.crossing === 'arch' && lod < 2) {
          const train = tram().mesh(material)
          train.position.set(x - HALF, 0.023, z)
          mobile.add(train)
          moving.push((t) => {
            train.position.z = z + Math.sin(t * 0.38) * (HALF - 2.48)
          })
        }
        continue
      }
      streets(block, pavement, g, lod, network)
      for (const [dx, dz] of [
        [0, 1],
        [1, 0],
        [0, -1],
        [-1, 0],
      ])
        if (!withNeighbor(block, dx, dz)) {
          coast(block, dx, dz, pavement, g, seed + dx * 123 + dz * 387, lod, plan)
        }
      if (block.plaza) {
        plaza(g, block, seed, lod)
        if (block.landmark === 'station' && lod < 2) {
          const coach = tram().mesh(material)
          coach.rotation.y = Math.PI / 2
          coach.position.set(x - 2.61, GROUND + 0.041, z + 4.11)
          coach.scale.setScalar(0.908)
          mobile.add(coach)
        }
      } else if (block.park) {
        garden(g, block, network.gardens.get(block)!, seed, lod)
        if (block === parkBlock && lod < 2) {
          const wheel = ferrisWheel(material)
          wheel.position.set(x, 3.39, z - 1.36)
          group.add(wheel)
          moving.push((t) => {
            wheel.rotation.z = t * 0.12
          })
        }
      } else {
        if (lod < 2)
          for (const a of [-1, 1])
            for (const b of [-1, 1]) {
              const px = x + a * LOT,
                pz = z + b * LOT
              if (occupied.has(px + ',' + pz)) continue
              const lot = Number(a > 0) * 2 + Number(b > 0)
              if ((block.vacant ?? 0) & (1 << lot)) {
                // Demolished lots keep a low masonry footing and two survey stakes.
                g.plane(px, GROUND + 0.013, pz, 4.32, 4.18, '#8c7e68')
                for (const direction of [-1, 1]) {
                  g.box(px + direction * 1.64, GROUND + 0.062, pz, 0.18, 0.12, 3.4, '#ac9e86')
                  g.box(px, GROUND + 0.052, pz + direction * 1.62, 3.33, 0.1, 0.16, '#c6b795')
                  g.box(px + direction * 1.84, GROUND + 0.23, pz + 1.84 * b, 0.11, 0.46, 0.11, '#ca6f36')
                }
                continue
              }
              pocket(g, px, pz, seed + lot * 17, lod)
            }
        if (lod < 2)
          for (const t of planting(block)) {
            if (lod && t.inner) continue
            if (!t.inner) g.shadow(t.x, GROUND + 0.008, t.z, 0.398, 0.41, PAVING)
            tree(g, t.x, t.z, t.size, t.seed, lod > 0)
          }
        for (const dir of [-1, 1]) {
          if (lod === 0) {
            g.plane(x, GROUND + 0.014, z + dir * 2.78, 0.64, 3.46, '#657652')
            for (let i = 1; i <= 3; i++) {
              g.rock(x, GROUND + 0.18, z + dir * (i + 0.65), 0.36, 0.36, 0.49, '#556e48', rng() * 3)
            }
          }
        }
      }
      if (lod < 2) {
        for (const sign of [-1, 1]) {
          for (const dir of [-1, 1]) {
            const key = blockId(block.i + Math.max(0, sign), block.j + Math.max(0, dir))
            if (roadCorners.has(key)) continue
            roadCorners.add(key)
            pavement.plane(x + HALF * sign, 0.013, z + HALF * dir, 0.21, 0.21, '#f9dd91', Math.PI / 4)
          }
        }
      }
      if (lod < 2 && !block.park && (seed % 5 || plan.blocks.size < 5)) {
        const alongX = rng() > 0.46
        const dir = rng() > 0.5 ? 1 : -1
        const sign = rng() > 0.5 ? 1 : -1
        const adj1 = withNeighbor(block, alongX ? -1 : 0, alongX ? 0 : -1)
        const adj2 = withNeighbor(block, alongX ? 1 : 0, alongX ? 0 : 1)
        const move = adj1 || adj2
        const vehicle = car(paints[seed % paints.length], seed).mesh(material)
        vehicle.scale.setScalar(1.23)
        vehicle.rotation.y = (alongX ? 0 : -Math.PI / 2) + (dir < 0 ? Math.PI : 0)
        const start = (rng() - 0.5) * 7.37
        const v = sign * 6.08
        // Follow a closed circuit along the four sides of the block, turning at crosswalks.
        const r = Math.abs(v),
          speed = (1.09 + rng() * 0.72) * dir
        const set = (t: number) => {
          const u = (((t * speed + start + 13 * r + (alongX ? 0 : 2 * r)) % (8 * r)) + 8 * r) % (8 * r)
          const seg = Math.floor(u / (2 * r)),
            k = (u % (2 * r)) - r
          const px = [k, r, -k, -r][seg],
            pz = [-r, k, r, -k][seg]
          vehicle.position.set(x + px, 0.046, z + pz)
          vehicle.rotation.y = (-seg * Math.PI) / 2 + (dir > 0 ? Math.PI : 0)
        }
        set(0)
        if (move && (lod === 0 || block.landmark || seed % 4 === 1)) moving.push(set)
        mobile.add(vehicle)
      }
    }
    group.add(pavement.mesh(material, false))
    if (g.length) group.add(g.mesh(material))
  }

  if (lod < 2) {
    const g = new Batch()
    if (plan.sites.size >= 8) {
      wharf(g, front.x, front.z + HALF + 1.12, 1, hash(plan.signature), true)
      wharf(g, back.x, back.z - HALF - 1.12, -1, hash('north'), false)
      if (parkBlock) metroStation(g, parkBlock.x + 2.12, parkBlock.z - 4.22, 1)
    }
    if (g.length) group.add(g.mesh(material))
    const rng = random(112)
    const course = sailing(plan.span, plan.sites.size >= 8)
    for (let k = 0; k < 4; k++) {
      const vessel = ferry(k).mesh(material)
      const sc = course.scale
      vessel.scale.setScalar(sc)
      const wake = new Batch()
      for (let i = 0; i < 50; i++) {
        const u = rng() * 4.7 + 1.81
        wake.plane(
          u,
          0.031,
          (rng() > 0.5 ? 1 : -1) * (0.3 + u * 0.16 + rng() * 0.22),
          0.07 + rng() * 0.33,
          0.082,
          foam,
          0.06,
        )
      }
      const trail = wake.mesh(material, false)
      trail.scale.setScalar(sc)
      const set = (t: number) => {
        const { x, z, yaw } = course.at(k, t)
        trail.rotation.y = vessel.rotation.y = yaw
        vessel.position.set(center.x + x, WATER + 0.042 + 0.034 * Math.sin(t * 1.59 + k), center.z + z)
        trail.position.copy(vessel.position)
        vessel.rotation.z = 0.027 * Math.sin(t * 1.32 + k)
      }
      set(0)
      moving.push(set)
      mobile.add(vessel, trail)
    }
  }
  const crowd = lod < 2 && pedestrians(plan, material)
  if (crowd) {
    mobile.add(crowd.group)
    moving.push(crowd.frame)
  }
  group.add(mobile)
  return {
    group,
    mobile,
    animate: (time: number) => {
      for (const update of moving) update(time)
    },
  }
}
