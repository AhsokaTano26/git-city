import * as T from 'three'
import { GROUND } from './buildings.ts'
import { Batch, shade } from './geometry.ts'
import type { Plan } from './layout.ts'
import { hash, random } from './layout.ts'

const coats = ['#c44726', '#467376', '#dc9140', '#40567b', '#c4bca4']
const navy = '#253143',
  shoes = '#252327'

function person(variant: number) {
  const g = new Batch()
  const coat = coats[variant],
    hair = variant % 3 === 2 ? '#754932' : '#312924'
  // Positive z is forward. The hip joint is at the local origin.
  g.post(0, -0.065, 0, 0.126, 0.104, 0.344, coat, 7, shade(coat, 0.71))
  g.box(0, 0.229, 0, 0.278, 0.115, 0.154, coat, false)
  g.post(0, 0.261, 0, 0.108, 0.074, 0.062, variant % 2 ? '#b6947a' : '#653b31', 7)
  g.rock(0, 0.407, 0.009, 0.106, 0.13, 0.11, variant === 1 ? '#ba7556' : '#e4ae80', 0.51, 0.22)
  g.rock(0, 0.467, -0.015, 0.119, 0.111, 0.117, hair, 0.7, 0.17)
  g.rock(0, 0.409, -0.059, 0.117, 0.114, 0.087, hair, 1, 0.17)
  if (variant === 0 || variant === 3) {
    g.post(0, 0.479, 0, 0.119, 0.088, 0.075, coat, 9)
    g.box(0, 0.492, 0.086, 0.204, 0.023, 0.141, coat, false)
  }
  if (variant % 2 === 1) {
    g.box(0, 0.108, -0.131, 0.199, 0.241, 0.108, '#4b3529', false)
    g.box(0, 0.101, -0.195, 0.171, 0.119, 0.036, '#875335')
    for (const a of [-1, 1]) g.box(a * 0.078, 0.22, 0.084, 0.027, 0.179, 0.038, '#633d29')
  }
  return g
}

function limb(arm: boolean) {
  const g = new Batch()
  if (arm) {
    g.box(0, -0.124, 0, 0.067, 0.263, 0.084, '#ede5d9', false)
    g.rock(0, -0.276, 0.01, 0.046, 0.066, 0.045, '#dfae85')
  } else {
    g.box(0, -0.153, 0, 0.084, 0.319, 0.097, navy, false)
    g.box(0, -0.321, 0.022, 0.094, 0.071, 0.16, shoes, false)
  }
  return g
}

/** Instanced pedestrians use one small set of meshes for the whole city.
 * The path stops short of kerbs and planters and leaves a clear entrance. */
export function pedestrians(plan: Plan, material: T.Material) {
  const people: {
    x: number
    z: number
    style: number
    size: number
    distance: number
    angle: number
    offset: number
    speed: number
  }[] = []
  for (const b of plan.blocks.values()) {
    if (!b.landmark) continue
    const rng = random(hash(b.landmark + '/' + b.i + '/' + b.j))
    const add = (x: number, z: number, angle: number, distance = 0) => {
      people.push({
        x: b.x + x,
        z: b.z + z,
        angle,
        distance,
        style: Math.floor(rng() * coats.length),
        size: 0.84 + 0.192 * rng(),
        offset: rng() * 23,
        speed: 0.54 + 0.205 * rng(),
      })
    }
    add(-4.16, 4.997, Math.PI / 2, 8.32)
    if (b.landmark === 'station') {
      add(-2.558, 3.064, 0.62)
      add(-2.023, 3.16, -1.37)
      add(1.294, 2.598, 0.26)
      add(3.14, 3.067, -0.87)
    } else {
      add(-1.637, 2.952, 2.385)
      add(-1.294, 2.583, -0.712)
      if (b.landmark === 'hall') {
        add(1.517, 2.52, 0.064, 1.62)
        add(3.643, 1.604, -1.815)
      }
    }
  }
  if (!people.length) return
  const group = new T.Group()
  const instances = (g: Batch, count: number) => {
    const m = new T.InstancedMesh(g.geometry(), material, count)
    m.instanceMatrix.setUsage(T.DynamicDrawUsage)
    m.frustumCulled = false
    m.receiveShadow = true
    group.add(m)
    return m
  }
  const models = coats.map((_, i) => instances(person(i), people.filter((p) => p.style === i).length))
  const legs = instances(limb(false), 2 * people.length)
  const arms = instances(limb(true), 2 * people.length)
  const foot = new Batch()
  foot.post(0, 0, 0, 0.156, 0.156, 0.009, '#716966', 8)
  const shadows = instances(foot, people.length)
  for (const [i, person] of people.entries())
    for (const j of [0, 1])
      arms.setColorAt(2 * i + j, new T.Color(coats[person.style]).lerp(new T.Color('#faf1e0'), 0.076))

  const root = new T.Object3D(),
    joint = new T.Object3D(),
    scratch = new T.Matrix4()
  const indices = coats.map(() => 0)
  const frame = (time: number) => {
    indices.fill(0)
    for (const [i, p] of people.entries()) {
      const walk = p.distance / p.speed
      const period = walk + 0.864,
        u = (time + p.offset) % (period * 2),
        k = u % period,
        reverse = u >= period
      const progress = p.distance ? Math.min(k / walk, 1) : 0
      const along = p.distance * (reverse ? 1 - progress : progress)
      const x = p.x + along * Math.sin(p.angle),
        z = p.z + along * Math.cos(p.angle)
      const stride = p.distance ? Math.max(0, Math.min(k * 6, (walk - k) * 6, 1)) : 0
      const swing = stride * 0.522 * Math.sin((k * p.speed * 9.74) / p.size)
      const turn = p.distance
        ? (reverse ? Math.PI : 0) + Math.PI * T.MathUtils.smoothstep(k - walk, 0.08, 0.788)
        : Math.sin(time * 0.76 + p.offset) * 0.072
      root.position.set(x, GROUND + 0.031, z)
      root.rotation.y = p.angle + turn
      root.scale.setScalar(p.size)
      root.updateMatrix()
      shadows.setMatrixAt(i, root.matrix)
      root.position.y += p.size * (0.359 - 0.133 * swing * swing)
      root.updateMatrix()
      models[p.style].setMatrixAt(indices[p.style]++, root.matrix)
      for (let j = 0; j < 2; j++) {
        const side = j === 0 ? -1 : 1
        joint.position.set(0.062 * side, 0, 0)
        joint.rotation.x = swing * side
        joint.updateMatrix()
        legs.setMatrixAt(2 * i + j, scratch.multiplyMatrices(root.matrix, joint.matrix))
        joint.position.set(0.148 * side, 0.258, 0)
        joint.rotation.x = -swing * 0.76 * side - 0.088
        joint.updateMatrix()
        arms.setMatrixAt(2 * i + j, scratch.multiplyMatrices(root.matrix, joint.matrix))
      }
    }
    for (const mesh of [...models, legs, arms, shadows]) mesh.instanceMatrix.needsUpdate = true
  }
  frame(0)
  return { group, frame }
}
