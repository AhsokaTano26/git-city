import { Batch, lit, shade } from './geometry.ts'
import type { Tint, XYZ } from './geometry.ts'
import { bridgeHalfWidth, HALF, PITCH, random } from './layout.ts'
import type { Block } from './layout.ts'

const steel = '#344552',
  timber = '#744a3a',
  paint = '#cf4831',
  stone = '#a59d8f',
  ivory = '#e4d7bb'
const warm = lit('#ffd384', 1.42),
  signal = lit('#ff5129', 2.3)
const red = lit(paint, 0.26)

// A path crossing the river is either a small pier-supported bridge or the main bowstring span.
// The deck is flush with the adjoining roads, including the animated transit overlays.
export function bridge(g: Batch, block: Block, detail: boolean) {
  if (!block.crossing) return
  const x = block.x - HALF,
    z = block.z
  const main = block.crossing === 'arch'
  const w = bridgeHalfWidth(block.crossing)
  g.box(x, -0.138, z, w * 2, 0.277, PITCH, steel, false)
  for (const s of [-1, 1]) {
    const sx = x + s * w
    g.box(sx, -0.06, z, 0.19, 0.42, PITCH, main ? red : stone)
    g.box(sx, 0.48, z, 0.063, 0.066, PITCH, ivory)
    g.box(sx, 0.25, z, 0.045, 0.047, PITCH, main ? paint : steel)
    if (main) {
      g.plane(x + s * 0.266, 0.018, z, 0.039, PITCH, '#b7b7a6')
      for (const t of [-1, 1]) {
        const foot = z + t * 5.86
        g.box(sx, -0.54, foot, 0.53, 1.65, 0.74, stone)
        g.box(sx, 0.23, foot, 0.54, 0.2, 0.82, paint)
      }
    } else {
      for (const dir of [-1, 1]) g.box(x, -0.83, z + dir * 3.19, 2.25, 1.35, 0.64, stone)
    }
    if (!detail) continue
    for (let j = -12; j <= 12; j++) g.box(sx, 0.264, z + j * 0.55, 0.053, 0.44, 0.055, steel)
    for (const k of [-5.83, 5.83]) {
      g.post(sx, 0.26, z + k, 0.079, 0.062, 1.42, steel, 6)
      g.post(sx, 1.62, z + k, 0.118, 0.089, 0.37, warm, 6)
      g.post(sx, 1.99, z + k, 0.135, 0.073, 0.09, steel, 6)
    }
    if (!main) continue
    const arch = (t: number, offset = 0): XYZ => [sx, 0.32 + (1 - t * t) * 3.42 + offset, z + t * 5.83]
    for (let j = -9; j < 9; j++) {
      const a = j / 9,
        b = (j + 1) / 9
      g.beam(arch(a), arch(b), 0.137, red, 6)
      g.beam(arch(a, 0.123), arch(b, 0.123), 0.027, lit('#ffad62', 1.5), 4)
      g.beam(arch(a), arch(b, -0.18), 0.055, paint, 4)
      if (Math.abs(j) < 9) g.box(sx, arch(a)[1] / 2, z + a * 5.83, 0.04, arch(a)[1], 0.042, red)
      if (j % 3 === 0 && Math.abs(j) < 7 && s === 1) {
        g.box(x, arch(a)[1], z + a * 5.83, 2 * w, 0.107, 0.127, paint, false)
        if (j < 6) g.beam(arch(a), [x - w, arch(a + 1 / 3)[1], z + (a + 1 / 3) * 5.83], 0.047, red, 4)
      }
    }
  }
}

export function tram() {
  const g = new Batch()
  for (const k of [-1, 1]) {
    const z = k * 1.24
    g.box(0, 0.23, z, 0.772, 0.233, 2.37, steel, false)
    g.box(0, 0.433, z, 0.84, 0.365, 2.34, red, false)
    g.box(0, 0.677, z, 0.82, 0.363, 2.32, lit('#ffcd7c', 0.94))
    g.box(0, 0.86, z, 0.858, 0.113, 2.37, ivory)
    g.box(0, 0.927, z, 0.711, 0.068, 1.82, '#928f7e')
    g.box(0, 0.997, z + 0.46 * k, 0.49, 0.112, 0.49, '#616772')
    for (const sx of [-1, 1]) {
      for (let i = -3; i <= 3; i++) g.box(sx * 0.411, 0.714, z + i * 0.36, 0.05, 0.31, 0.052, ivory)
      g.box(sx * 0.414, 0.566, z, 0.04, 0.089, 2.35, ivory)
      g.box(sx * 0.412, 0.487, z + k * 0.863, 0.055, 0.481, 0.32, ivory)
      g.box(sx * 0.445, 0.641, z + k * 0.863, 0.023, 0.204, 0.215, steel)
      g.box(sx * 0.247, 0.411, z + k * 1.18, 0.093, 0.078, 0.035, warm)
    }
    g.box(0, 0.684, z + k * 1.17, 0.69, 0.276, 0.057, steel)
    g.box(0, 0.815, z + k * 1.209, 0.36, 0.056, 0.029, warm)
    for (const i of [-1, 1]) {
      g.beam([i * 0.154, 0.96, z], [i * 0.154, 1.18, z + 0.3], 0.019, steel, 4)
      g.beam([i * 0.154, 1.18, z + 0.3], [i * 0.154, 1.41, z - 0.03], 0.019, steel, 4)
    }
    g.box(0, 1.416, z - 0.036, 0.624, 0.04, 0.057, steel)
  }
  return g
}

/** A real working quay, assembled in the orientation of the seaward wall. */
export function wharf(g: Batch, x: number, z: number, dir: number, seed: number, withCrane: boolean) {
  const rng = random(seed)
  const point = (u: number, y: number, v: number): XYZ => [x + dir * u, y, z + dir * v]
  function box(u: number, y: number, v: number, w: number, h: number, d: number, c: Tint) {
    g.box(...point(u, y, v), w, h, d, c, false)
  }
  function beam(a: XYZ, b: XYZ, r: number, c: Tint) {
    g.beam(point(...a), point(...b), r, c, 4)
  }
  const span = withCrane ? 10.42 : 7.96
  box(0, -0.32, 2.84, span, 0.64, 6.11, stone)
  for (let i = -3; i <= 3; i++) {
    for (const v of [1, 5.5]) box((i * span) / 7, -0.91, v, 0.312, 1.42, 0.4, steel)
    box((i * span) / 7, -0.01, 5.84, 0.23, 0.52, 0.23, steel)
    box((i * span) / 7, 0.246, 5.84, 0.25, 0.1, 0.25, '#efa740')
  }
  box(0, -0.43, 5.87, span, 0.18, 0.112, timber)
  box(0, -0.086, 5.9, span, 0.17, 0.105, steel)
  for (let i = 0; i < 29; i++) box(((i - 14) * span) / 29, 0.015, 5.68, span / 58, 0.029, 0.19, '#e2a943')
  const paints = ['#a63e32', '#ae7143', '#3a7680', '#bd4631', '#adac94', '#34647a']
  for (let row = 0; row < 2; row++) {
    for (let j = 0; j < (withCrane ? 2 : 3); j++) {
      const x = -span / 2 + 1.45 + 2.54 * j
      const z = 1.08 + 1.46 * row
      const tiers = 1 + Number(rng() > 0.45)
      for (let k = 0; k < tiers; k++) {
        const tint = paints[Math.floor(rng() * paints.length)]
        box(x, 0.49 + k * 0.98, z, 2.4, 0.94, 1.08, tint)
        for (let m = -5; m <= 5; m++) {
          box(x + m * 0.203, 0.49 + k * 0.98, z, 0.026, 0.87, 1.12, shade(tint, 0.76))
          box(x + m * 0.203, 0.96 + k * 0.98, z, 0.034, 0.036, 1.04, shade(tint, 0.89))
        }
        box(x + 0.8, 0.58 + k * 0.98, z + 0.556, 0.45, 0.23, 0.027, ivory)
        box(x + 0.81, 0.57 + k * 0.98, z + 0.579, 0.35, 0.063, 0.017, steel)
      }
    }
  }
  for (const x of [-span * 0.43, span * 0.43]) {
    box(x, 1.35, 4.98, 0.065, 2.69, 0.069, steel)
    box(x, 2.62, 4.98, 0.252, 0.139, 0.17, warm)
  }
  if (!withCrane) return
  const a = 2.14,
    b = 3.32
  for (const i of [-1, 1]) {
    for (const j of [-1, 1]) {
      box(a + i * 0.94, 1.73, b + j * 0.99, 0.22, 3.46, 0.25, red)
      beam([a + i * 0.94, 1.08, b + j * 0.99], [a + i * 0.94, 3.43, b - j * 0.99], 0.072, paint)
    }
    box(a + i * 0.94, 3.36, b + 0.6, 0.21, 0.32, 4.42, paint)
    beam([a + i * 0.91, 3.48, b - 1.28], [a + i * 0.55, 6.68, b - 0.69], 0.12, red)
    beam([a + i * 0.89, 3.44, b + 0.4], [a + i * 0.55, 6.68, b - 0.69], 0.114, red)
    beam([a + i * 0.55, 6.68, b - 0.69], [a + i * 0.4, 5.3, b + 4.4], 0.023, steel)
    beam([a + i * 0.55, 6.68, b - 0.69], [a + i * 0.51, 4.3, b - 2.18], 0.041, steel)
    beam([a + i * 0.47, 4.16, b - 2.42], [a + i * 0.418, 5.85, b + 6.42], 0.122, red)
    beam([a + i * 0.47, 3.78, b - 2.42], [a + i * 0.418, 5.47, b + 6.42], 0.067, paint)
    for (let j = 0; j < 17; j++) {
      const u = b - 2.4 + j * 0.52,
        h = 3.78 + j * 0.0994
      beam([a + i * 0.44, h, u], [a + i * 0.44, h + 0.48, u + 0.52], 0.034, paint)
    }
  }
  box(a, 3.57, b, 2.58, 0.268, 3.46, red)
  box(a, 4.05, b - 1.8, 2.09, 0.939, 1.018, steel)
  box(a, 6.68, b - 0.69, 1.38, 0.169, 0.213, red)
  box(a, 6.87, b - 0.69, 0.131, 0.192, 0.123, signal)
  box(a + 0.972, 4.06, b + 0.563, 0.73, 0.92, 1.023, red)
  box(a + 0.972, 4.21, b + 0.563, 0.76, 0.36, 1.056, warm)
  box(a + 0.972, 4.51, b + 0.563, 0.83, 0.125, 1.18, ivory)
  box(a, 5.68, b + 6.4, 1.01, 0.53, 0.38, red)
  for (const k of [-1, 1]) box(a + k * 0.118, 4.172, b + 6.4, 0.027, 2.76, 0.024, steel)
  box(a, 2.8, b + 6.4, 0.39, 0.319, 0.375, '#e6ac3e')
}

/** Tangent of a rounded rectangular ferry route. The bow of the model
 * points along local -X, so rotation and the wake both follow its velocity. */
export function sailing(span: number, hasDock: boolean) {
  const width = Math.max(26, span)
  const reach = Math.max(0.647 * width, span * 0.5 + (hasDock ? 10.25 : 3.12))
  const scale = Math.min(1.09, Math.max(0.52, width / 79))
  const phase = [Math.PI, -1.38, -0.294, 2.028]
  return {
    coast: Math.max(30, width, reach / 0.647),
    scale,
    at(k: number, time: number) {
      const angle = phase[k] - time * ((0.892 * scale) / reach)
      const u = Math.cos(angle),
        v = Math.sin(angle)
      const r = reach / Math.pow(u ** 4 + v ** 4, 0.25)
      return { x: u * r, z: v * r, yaw: Math.atan2(-(u ** 3), -(v ** 3)) }
    },
  }
}

/** Small packet boat, with long low windows and a pair of navigation lights. */
export function ferry(k: number) {
  const g = new Batch()
  const hue = k % 2 ? '#245464' : '#9f3c2b'
  const sides = [
    [-3.19, 0],
    [-2.23, 0.71],
    [1.57, 0.748],
    [2.62, 0.57],
    [2.62, -0.57],
    [1.57, -0.748],
    [-2.23, -0.71],
  ]
  for (let i = 0; i < sides.length; i++) {
    const [x, z] = sides[i],
      [nx, nz] = sides[(i + 1) % sides.length]
    g.face([x * 0.89, 0, z * 0.86], [nx * 0.89, 0, nz * 0.86], [nx, 0.395, nz], [x, 0.395, z], hue)
    g.face([0, 0.43, 0], [x, 0.43, z], [nx, 0.43, nz], null, stone)
    g.face([x, 0.382, z], [nx, 0.382, nz], [nx, 0.45, nz], [x, 0.45, z], ivory)
  }
  g.box(0.01, 0.677, 0, 3.74, 0.55, 1.2, ivory)
  g.box(0.02, 0.733, 0, 3.736, 0.26, 1.25, lit('#ffb952', 1.23))
  g.box(0.013, 0.98, 0, 4.03, 0.094, 1.341, hue)
  for (const s of [-1, 1]) {
    for (let i = -4; i <= 4; i++) g.box(i * 0.428, 0.706, s * 0.626, 0.063, 0.335, 0.041, steel)
    for (let i = -2; i <= 2; i++) g.post(i * 0.88, 0.393, s * 0.638, 0.083, 0.082, 0.223, steel, 6)
    g.box(-1.624, 1.461, s * 0.443, 0.083, 0.12, 0.075, s > 0 ? signal : lit('#3bff95', 1.33))
  }
  g.box(-1.055, 1.23, 0, 1.07, 0.416, 0.91, ivory)
  g.box(-1.175, 1.274, 0, 1.034, 0.198, 0.933, steel)
  g.box(-1.104, 1.446, 0, 1.177, 0.097, 1.044, ivory)
  g.post(0.545, 1.014, 0, 0.218, 0.183, 0.519, hue, 8)
  g.post(0.545, 1.51, 0, 0.186, 0.188, 0.12, steel, 8)
  g.post(-0.519, 1, 0, 0.034, 0.021, 1.108, steel, 5)
  g.post(-0.519, 2.11, 0, 0.056, 0.053, 0.12, warm, 5)
  return g
}
