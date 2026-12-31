import * as T from 'three'
import { Batch, lit, mix, shade } from './geometry.ts'
import type { Tint, XYZ } from './geometry.ts'
import { GROUND } from './buildings.ts'
import { random } from './layout.ts'

const ivory = '#d3c5a7',
  steel = '#405056',
  red = '#b43a26',
  wood = '#995738'
const foliage = ['#657c42', '#365e4e', '#71976a', '#5a784a', '#2d5e49', '#3d6b51', '#59704b', '#788643']
export const paints = ['#c14a30', '#dcd6c8', '#36718c', '#e69d2a', '#799898', '#87412f', '#2c455a', '#49867e']

export function tree(g: Batch, x: number, z: number, size: number, seed: number, light = false, y = GROUND) {
  const rng = random(seed)
  const scale = size * (0.79 + rng() * 0.26)
  const pink = seed % 19 === 1
  const col = pink ? '#c3633f' : foliage[Math.floor(rng() * foliage.length)]
  const h = scale * (0.94 + rng() * 0.36),
    r = scale * (0.49 + rng() * 0.22)
  g.post(x, y, z, 0.104 * scale, 0.067 * scale, h + 0.12, '#5b473a', 5)
  if (seed % 5 === 0 && !pink) {
    g.post(x, y + h * 0.53, z, r * 0.92, r * 0.29, scale * 1.62, col, 7, shade(col, 0.46))
    g.post(x, y + h * 0.53 + scale * 1.62, z, r * 0.29, 0, scale * 0.33, col, 7)
  } else {
    g.rock(x, y + h + scale * 0.32, z, r, 0.68 * scale, r, col, rng() * 6, 0.55)
    if (!light) {
      g.rock(x - r * 0.52, y + h, z + 0.13, r * 0.76, r * 0.9, r * 0.74, shade(col, 0.9), rng() * 5)
      g.rock(
        x + r * 0.47,
        y + h + scale * 0.1,
        z - 0.15,
        r * 0.78,
        r * 1.1,
        r * 0.84,
        shade(col, 1.12),
        rng() * 5,
      )
      if (pink) g.rock(x + 0.04, y + h + 0.12, z + r * 0.69, r * 0.84, r * 0.78, r * 0.66, '#d88441')
    }
  }
}

export function lamp(g: Batch, x: number, z: number, dir: number) {
  g.post(x, GROUND, z, 0.085, 0.075, 0.32, steel, 6)
  g.post(x, 0.32, z, 0.036, 0.029, 1.8, '#606863', 6)
  g.post(x, 0.47, z, 0.042, 0.042, 0.094, '#fdb539', 6)
  g.beam([x, 1.98, z], [x + dir * 0.29, 2.18, z], 0.034, steel)
  g.box(x + dir * 0.31, 2.172, z, 0.3, 0.078, 0.15, steel)
  g.box(x + dir * 0.31, 2.115, z, 0.22, 0.052, 0.11, lit('#ffd983', 2.1), false)
}

export function car(color: Tint, type: number) {
  const g = new Batch()
  const van = type % 6 === 0,
    taxi = type % 4 === 1
  const w = van ? 1.28 : 1.07
  const t = van ? 0.29 : 0.19
  g.box(0, 0.2, 0, w, 0.2, 0.53, color, false)
  const edge = (x: number, y: number, s: number): XYZ => [x * w + 0.05, y, s * 0.236]
  const top = 0.298 + t,
    front = van ? -0.331 : -0.204,
    back = van ? 0.39 : 0.273
  g.face(
    edge(-0.36, 0.298, -1),
    edge(-0.36, 0.298, 1),
    edge(front, top, 1),
    edge(front, top, -1),
    '#2b4656',
    '#496777',
  )
  g.face(
    edge(0.394, 0.298, 1),
    edge(0.394, 0.298, -1),
    edge(back, top, -1),
    edge(back, top, 1),
    '#1b394b',
    '#4c6578',
  )
  g.box(
    0.05 + (front + back) * w * 0.5,
    top + 0.016,
    0,
    w * (back - front) + 0.034,
    0.039,
    0.486,
    taxi ? '#f6bc22' : color,
  )
  g.box(0, 0.113, 0, w + 0.046, 0.048, 0.539, '#444957')
  g.box(w / 2 + 0.016, 0.163, 0, 0.02, 0.052, 0.123, '#fcdfa2')
  if (taxi) g.box(0.04, 0.38 + t, 0, 0.128, 0.062, 0.25, lit('#ffdc71', 0.84))
  for (const side of [-1, 1]) {
    g.box(-w / 2, 0.198, side * 0.168, 0.037, 0.071, 0.12, lit('#ffeab2', 2.4))
    g.box(w / 2, 0.194, side * 0.168, 0.037, 0.07, 0.13, lit('#fe3826', 1.55))
    const a = side === 1 ? -0.36 : 0.394,
      b = side === 1 ? 0.394 : -0.36
    g.face(
      edge(a, 0.298, side),
      edge(b, 0.298, side),
      edge(side === 1 ? back : front, top, side),
      edge(side === 1 ? front : back, top, side),
      '#233847',
      '#425561',
    )
    g.box(0.077, 0.298 + t / 2, side * 0.236, 0.033, t, 0.016, color)
    g.beam(edge(-0.36, 0.301, side), edge(front, top, side), 0.014, color, 4)
    g.beam(edge(0.394, 0.301, side), edge(back, top, side), 0.019, color, 4)
    g.box(-0.24, 0.336, side * 0.269, 0.042, 0.043, 0.074, color)
    for (const wheel of [-1, 1]) {
      const x = wheel * w * 0.31
      g.beam([x, 0.098, side * 0.223], [x, 0.098, side * 0.297], 0.112, '#1c252a', 10)
      for (let i = 0; i < 10; i++) {
        const disk = (r: number, v: number, q: number): XYZ => [
          x + Math.cos((q * Math.PI) / 5) * r * side,
          0.098 + Math.sin((q * Math.PI) / 5) * r,
          side * v,
        ]
        for (const [r, v, c] of [
          [0.112, 0.297, '#1e2327'],
          [0.059, 0.302, '#91a2ac'],
        ] as const) {
          g.face(disk(0, v, 0), disk(r, v, i), disk(r, v, i + 1), null, c)
        }
      }
    }
  }
  return g
}

export function metroStation(g: Batch, x: number, z: number, sign: number) {
  const c = '#2e6c71'
  g.box(x, 0.22, z, 3.15, 0.22, 1.66, ivory)
  g.box(x, 0.35, z, 2.73, 0.1, 1.48, steel)
  for (let i = 0; i < 12; i++) {
    const a = (i / 12 - 0.5) * Math.PI,
      b = ((i + 1) / 12 - 0.5) * Math.PI
    const p = (t: number, dir: number): XYZ => [
      x + 1.58 * Math.sin(t),
      0.41 + 1.53 * Math.cos(t),
      z + dir * 0.84,
    ]
    g.face(p(a, 1), p(b, 1), p(b, -1), p(a, -1), mix(c, '#b3eeff', i * 0.034))
    for (const direction of [-1, 1]) {
      g.beam(p(a, direction), p(b, direction), 0.068, ivory, 4)
      if (i % 2 === 0) g.beam(p(a, 1), p(a, -1), 0.024, ivory, 4)
    }
  }
  for (const s of [-1, 1]) g.box(x + s * 1.54, 0.39, z, 0.12, 0.42, 1.74, c)
  g.box(x, 1.05, z + sign * 0.68, 1.05, 1, 0.07, lit('#156465', 0.51))
  const pts: XYZ[] = [
    [-0.31, 0.81],
    [-0.31, 1.36],
    [0, 0.96],
    [0.31, 1.36],
    [0.31, 0.81],
  ].map(([a, b]) => [x + a, b, z + sign * 0.735])
  for (let i = 0; i < 4; i++) g.beam(pts[i], pts[i + 1], 0.064, lit('#ffeeaa', 1.24))
}

export function park(g: Batch, x: number, z: number, seed: number, wheel: boolean, lod: number) {
  const rng = random(seed)
  g.plane(x, 0.13, z, 9.72, 9.72, '#65704c')
  g.plane(x, 0.145, z + 0.65, 9.7, 1.02, '#f5e1ba')
  g.plane(x, 0.146, z, 1.16, 9.73, '#f5e1ba')
  for (let i = 0; i < (lod ? 6 : 12); i++) {
    const s = i % 2 === 0 ? 1 : -1
    tree(g, x + s * (3.45 + rng() * 1.1), z + (rng() - 0.5) * 8.6, 1 + rng() * 0.45, seed + i, lod > 0, 0.13)
  }
  if (lod > 1) return
  const a = x - 1.86,
    b = z + 2.47
  g.post(a, 0.15, b, 1.87, 1.87, 0.23, '#fff5d5', 24)
  g.post(a, 0.38, b, 1.69, 1.69, 0.018, '#326d80', 24)
  g.post(a, 0.39, b, 0.31, 0.14, 1.47, '#739caf')
  for (let i = 0; i < 8; i++) {
    const t = (i * Math.PI) / 4
    let prev: XYZ = [a, 1.25, b]
    for (let j = 1; j <= 6; j++) {
      const p: XYZ = [
        a + j * 0.186 * Math.cos(t),
        1.25 + 0.28 * j - 0.07 * j * j,
        b + j * 0.186 * Math.sin(t),
      ]
      g.beam(prev, p, 0.034, '#abc5ca', 4)
      prev = p
    }
  }
  for (let i = 0; i < 2; i++) {
    const px = x + 1.69 + i * 1.01,
      pz = z + 2.24 + i * 1.29
    g.post(px, 0.15, pz, 0.046, 0.042, 1.28, wood, 6)
    g.post(px, 1.38, pz, 0.76, 0.06, 0.49, i ? red : ivory, 10)
    g.post(px, 0.59, pz, 0.44, 0.46, 0.08, ivory, 10)
  }
  if (!wheel) return
  for (const i of [-1, 1])
    for (const dir of [-1, 1]) {
      g.beam([x + i * 1.63, 0.16, z - 1.36 + dir * 0.71], [x, 3.39, z - 1.36 + dir * 0.34], 0.126, ivory, 6)
    }
}

export function ferrisWheel(material: T.Material) {
  const g = new Batch()
  for (let i = 0; i < 18; i++) {
    const t = (i * Math.PI) / 9,
      next = ((i + 1) * Math.PI) / 9
    const edge = (theta: number, r: number, z: number): XYZ => [r * Math.cos(theta), r * Math.sin(theta), z]
    for (const side of [-0.27, 0.27]) {
      g.beam([0, 0, side], edge(t, 2.91, side), 0.025, lit('#efa864', 0.5), 4)
      g.beam(edge(t, 2.91, side), edge(next, 2.91, side), 0.052, lit('#ffd083', 1.4), 4)
      g.beam(edge(t, 2.41, side), edge(next, 2.41, side), 0.04, lit('#f26639', 1.4), 4)
    }
    g.beam(edge(t, 2.91, -0.33), edge(t, 2.91, 0.33), 0.059, steel)
    g.rock(...edge(t, 2.93, 0), 0.29, 0.29, 0.49, lit(i % 2 ? '#ff8a48' : '#ffe3a8', 1.04))
  }
  g.rock(0, 0, 0, 0.51, 0.51, 0.59, red)
  return g.mesh(material)
}
