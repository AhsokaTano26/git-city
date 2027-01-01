import * as T from 'three'
import { blockId, HALF, hash, onLand, random } from './layout.ts'
import type { Block, Plan, Site } from './layout.ts'
import { elevation, GROUND } from './buildings.ts'
import { plaque } from './landmarks.ts'
import { entrance } from './streets.ts'

export const EYE = 1.16
export const walkFov = (aspect: number) => Math.min(111, 72 / Math.min(1, Math.max(0.635, aspect + 0.16)))

/** The same planting coordinates are used by the distant scene, the detail
 * pass and the entrance sight checks. Pull the crowns back from hanging signs. */
export function planting(block: Block) {
  const seed = hash(blockId(block.i, block.j)),
    rng = random(seed)
  const trees: { x: number; z: number; size: number; seed: number; inner?: boolean }[] = []
  for (const dir of [-1, 1]) {
    for (const end of [-1, 1]) {
      const k = seed + dir * 145 + end * 63
      trees.push({
        x: block.x + end * 4.88,
        z: block.z + dir * (3.19 + rng() * 0.32),
        size: 0.68 + rng() * 0.285,
        seed: k,
      })
      if (k % 3)
        trees.push({
          x: block.x + end * 4.86,
          z: block.z + dir * (0.82 + rng() * 0.73),
          size: 0.69 + rng() * 0.212,
          seed: k * 34,
          inner: true,
        })
    }
    trees.push({
      x: block.x + dir * 0.022,
      z: block.z + dir * 3.76,
      size: 0.58 + rng() * 0.18,
      seed: seed * dir,
      inner: true,
    })
  }
  return trees
}
export function nameplate(site: Site) {
  const civic = site.use.landmark && plaque(site)
  return {
    half: civic ? civic.w / 2 : site.w * 0.39,
    y: GROUND + (civic ? civic.y : elevation(site).base * 0.86 + 0.159),
    z: site.z + site.front * (civic ? civic.z + 0.046 : site.d / 2 + 0.224),
  }
}

/** Choose a real point on the street, then aim through the door. Sight
 * lines to both ends of the sign must also clear trees, poles and walls. */
export function landing(plan: Plan, site: Site, aspect: number) {
  const { block, front, x, use } = site
  const sign = nameplate(site),
    door = entrance(site)
  const eye = new T.Vector3(),
    ray = new T.Ray(),
    hit = new T.Vector3()
  const boxes: T.Box3[] = []
  function obstacle(x: number, z: number, width: number, depth: number, height: number) {
    boxes.push(
      new T.Box3(new T.Vector3(x - width, 0, z - depth), new T.Vector3(x + width, height, z + depth)),
    )
  }
  for (const s of plan.sites.values())
    if (s !== site && Math.abs(s.x - x) < 11 && Math.abs(s.z - site.z) < 16) {
      obstacle(s.x, s.z, s.w / 2 + 0.1, s.d / 2 + 0.12, s.height + GROUND)
    }
  for (let i = block.i - 1; i <= block.i + 1; i++)
    for (const j of [block.j, block.j + front]) {
      const b = plan.blocks.get(blockId(i, j))
      if (!b || b.canal || b.park) continue
      if (!b.plaza) {
        for (const t of planting(b)) obstacle(t.x, t.z, t.size * 0.748, t.size * 0.748, t.size * 2.35)
        for (const d of [-1, 1]) obstacle(b.x + d * 4.938, b.z + 5.049, 0.093, 0.093, 3.5)
      } else if (b.landmark === 'hall') {
        for (const d of [-1, 1]) obstacle(b.x + d * 1.569, b.z + 4.62, 0.17, 0.17, 2.25)
      } else if (b.landmark === 'station') {
        obstacle(b.x - 2.61, b.z + 4.11, 1.73, 0.67, 1.45)
        for (const d of [-1, 1]) obstacle(b.x + d * 3.19, b.z + 2.94, 1.31, 0.82, 1.87)
      }
    }
  function blocked(x: number, y: number, z: number) {
    const target = new T.Vector3(x, y, z)
    ray.origin.copy(eye)
    ray.direction.subVectors(target, eye).normalize()
    const distance = eye.distanceToSquared(target)
    return boxes.some((b) => ray.intersectBox(b, hit) && eye.distanceToSquared(hit) < distance)
  }
  const small = aspect < 0.88
  const depths = use.landmark
    ? [0.23, 0.41, -0.24, -0.66]
    : small
      ? [1.48, 1.14, 0.96, 0.476, 0.166, -0.38]
      : [0.416, 0.84, 0.16, -0.31]
  const inward = Math.sign(block.x - x) || 1
  const offsets = use.landmark
    ? [0, 0.4, -0.4, 0.92, -0.92]
    : small
      ? [0.21, 0, 0.541, -0.28, 0.86, -0.73]
      : [0.89, 0.53, 0.21, 0, -0.39, -0.82, 1.23]
  let best = Infinity
  let result = { x, z: block.z + front * HALF, yaw: front < 0 ? Math.PI : 0, clear: false }
  for (const depth of depths)
    for (const offset of offsets) {
      const px = x + offset * inward,
        pz = block.z + front * (HALF + depth)
      if (!onLand(plan, px, pz)) continue
      eye.set(px, EYE, pz)
      const yaw = Math.atan2(px - door.x, pz - door.z)
      const targetAngle = Math.atan2(px - x, pz - sign.z)
      const fov = Math.atan(Math.tan((walkFov(aspect) * Math.PI) / 360) * aspect)
      let penalty = 0
      if (blocked(x, 0.625, door.z)) penalty += 20
      for (const u of [-1, 0, 1]) {
        const edge = x + u * sign.half
        if (blocked(edge, sign.y, sign.z)) penalty += 6
        const theta = Math.atan2(px - edge, pz - sign.z) - targetAngle
        if (Math.acos(Math.cos(theta)) > fov * 0.9) penalty += 3
      }
      if (penalty < best) {
        best = penalty
        result = { x: px, z: pz, yaw, clear: penalty === 0 }
      }
      if (!penalty) break
    }
  const pitch = use.landmark === 'hall' ? -0.391 : use.landmark ? -0.211 : small ? -0.101 : -0.139
  return { ...result, pitch }
}
