import { GROUND } from './buildings.ts'
import { Batch, lit } from './geometry.ts'
import { random, type Block } from './layout.ts'
import { fairground, tree } from './props.ts'
import type { Garden } from './streets.ts'

const stone = '#d9c5a1',
  steel = '#354956',
  wood = '#ad7148',
  grass = '#648354'
const light = lit('#ffcb7a', 1.35)
const y = GROUND + 0.021
const sides = [-1, 1]
const canvas = ['#c74d38', '#329386', '#d69736', '#407f94']

/** Temporary stalls, never tall enough to be mistaken for a source file. */
function stall(g: Batch, x: number, z: number, seed: number) {
  const fabric = canvas[seed % canvas.length]
  g.box(x, y + 0.32, z, 1.93, 0.61, 1.02, wood)
  g.box(x, y + 0.65, z, 2.05, 0.094, 1.19, stone)
  for (const d of sides) {
    for (const s of sides) g.post(x + d * 0.9, y, z + s * 0.48, 0.043, 0.043, 1.4, steel, 4)
    g.box(x + d * 0.55, y + 0.77, z, 0.65, 0.16, 0.75, d > 0 ? '#d87831' : '#7b994a')
  }
  for (let i = -4; i <= 4; i++) {
    const c = i % 2 ? stone : fabric
    const a = x + i * 0.266
    for (const side of sides) {
      const b = z + side * 0.88
      g.face(
        [a - 0.135 * side, y + 1.78, z],
        [a - 0.135 * side, y + 1.41, b],
        [a + 0.135 * side, y + 1.41, b],
        [a + 0.135 * side, y + 1.78, z],
        c,
      )
      g.box(a, y + 1.365, b, 0.265, 0.174, 0.038, c)
    }
  }
}
function bench(g: Batch, x: number, z: number, dir: number) {
  g.box(x, y + 0.226, z, 1.79, 0.13, 0.46, wood)
  g.box(x, y + 0.457, z + dir * 0.196, 1.81, 0.38, 0.071, wood)
  for (const s of sides) g.box(x + s * 0.63, y + 0.1, z, 0.113, 0.218, 0.354, steel)
}
function pergola(g: Batch, x: number, z: number, lod: number) {
  for (const side of sides) {
    for (const end of sides) g.post(x + side * 2.36, y, z + end * 1.16, 0.102, 0.102, 2, wood, 6)
    g.box(x + 2.36 * side, y + 2, z, 0.16, 0.18, 2.98, '#563d33')
    bench(g, x + side * 1.25, z + 0.68, 1)
  }
  for (let j = -4; j <= 4; j++) g.box(x, y + 2.15, z + j * 0.35, 5.58, 0.146, 0.172, '#ac7046')
  if (!lod)
    for (let j = -3; j <= 3; j++) {
      g.box(x + j * 0.64, y + 2.12, z, 0.053, 0.126, 3.28, steel)
      g.rock(x + j * 0.64, y + 1.942, z - 0.98, 0.067, 0.139, 0.067, light)
    }
}
function court(g: Batch, x: number, z: number, lod: number) {
  const line = '#f3d9ae'
  g.plane(x, y, z, 9.2, 6.09, '#aa5c49')
  g.plane(x, y + 0.008, z, 7.74, 4.57, '#48807b')
  for (const d of sides) {
    g.plane(x, y + 0.013, z + 2.28 * d, 7.77, 0.066, line)
    for (const shift of [0, 1.93, 3.85]) {
      if (!shift && d < 0) continue
      g.plane(x + d * shift, y + 0.014, z, 0.064, 4.59, line)
    }
    g.plane(x, y + 0.013, z + d * 1.793, 7.73, 0.04, line)
    g.post(x, y, z + 2.45 * d, 0.053, 0.04, 0.78, stone, 5)
    bench(g, x + d * 1.35, z + 3.67, 1)
    if (lod === 0) {
      for (let j = -3; j <= 3; j++) g.post(x + 4.44 * d, y, z + j * 0.47, 0.032, 0.026, 1.17, steel, 4)
      for (const h of [0.25, 0.697, 1.125]) g.box(x + 4.44 * d, y + h, z, 0.038, 0.04, 3.08, steel)
    }
  }
  g.box(x, y + 0.418, z, 0.027, 0.604, 4.79, steel)
  g.box(x, y + 0.721, z, 0.039, 0.057, 4.97, line)
}

export function garden(g: Batch, block: Block, kind: Garden, seed: number, lod: number) {
  const { x, z } = block
  if (kind === 'fair') {
    fairground(g, x, z, seed, lod)
    return
  }
  const rng = random(seed)
  const market = kind === 'market',
    quay = kind === 'pier'
  g.plane(x, y - 0.013, z, 9.96, 9.96, market ? '#b49274' : quay ? '#997357' : grass)
  if (lod === 2) {
    if (kind === 'court') g.plane(x, y + 0.01, z, 8.9, 5.5, '#4c8780')
    else if (!quay && !market) g.plane(x, y + 0.01, z, 1.15, 9.92, stone)
    else g.plane(x, y + 0.01, z, 9.93, 1.14, stone)
    return
  }
  if (kind === 'court') court(g, x, z, lod)
  else if (market) {
    g.plane(x, y, z, 9.95, 1.435, stone)
    for (const side of sides) {
      for (let col = -1; col <= 1; col++) stall(g, x + col * 2.85, z + side * 2.29, seed + col + 2 + side)
      g.beam([x - 4.5, y + 2.25, z + side], [x + 4.5, y + 2.25, z + side], 0.035, steel)
      for (const d of sides) g.post(x + d * 4.5, y, z + side, 0.077, 0.054, 2.29, steel)
      for (let i = -6; i <= 6; i++) g.rock(x + i * 0.654, y + 2.117, z + side, 0.068, 0.112, 0.068, light)
    }
  } else if (quay) {
    for (let i = -11; i <= 11; i++) g.plane(x + i * 0.416, y, z, 0.397, 9.3, i % 2 ? '#956949' : '#af8260')
    pergola(g, x, z - 2.33, lod)
    for (const d of sides) {
      bench(g, x + d * 2.08, z + 2.55, -1)
      g.post(x + d * 3.57, y, z + 1.96, 0.095, 0.068, 2.44, steel)
      g.rock(x + d * 3.57, y + 2.528, z + 1.96, 0.165, 0.214, 0.165, light)
    }
  } else if (kind === 'terrace') {
    g.plane(x, y, z, 1.58, 9.97, stone)
    g.plane(x, y + 0.001, z + 1.49, 9.93, 1.14, stone)
    pergola(g, x, z - 2.46, lod)
    for (const side of sides)
      for (let k = 0; k < 3; k++) {
        g.box(x + side * 2.73, y + 0.112, z + 2.54 + 0.72 * k, 2.93, 0.24, 0.519, wood)
        g.plane(x + side * 2.73, y + 0.235, z + 2.54 + 0.72 * k, 2.78, 0.41, '#66482f')
        for (let i = 0; i < 6; i++)
          g.rock(
            x + side * (1.65 + i * 0.436),
            y + 0.29,
            z + 2.54 + 0.72 * k,
            0.243,
            0.247,
            0.211,
            i % 2 ? '#728647' : k % 2 ? '#bb6849' : '#d3a843',
            rng(),
          )
      }
  } else {
    // Winding walks between uneven clusters, leaving the corners clear.
    for (let i = -4; i <= 4; i++)
      g.post(x + Math.sin(i * 0.73) * 1.125, y, z + i * 0.99, 0.856, 0.856, 0.018, stone, 10)
    for (const side of sides) {
      bench(g, x + side * 1.55, z - side * 2.46, side)
      for (let k = -2; k <= 2; k++)
        tree(
          g,
          x + side * (2.51 + rng() * 1.26),
          z + k * 1.29,
          1.32 + rng() * 1.03,
          seed + k * 13 + side,
          lod > 0,
        )
    }
  }
  for (const side of sides)
    for (const end of sides) {
      const px = x + side * (3.43 + rng() * 0.56),
        pz = z + end * 4.02
      if (market || quay) g.box(px, y + 0.111, pz, 1.13, 0.22, 1.16, stone)
      tree(g, px, pz, 1.17 + rng() * 0.72, seed + side + end * 3, lod > 0)
    }
}

/** Shared parcels can still have an unleased corner. A garden or seating
 * area occupies its footprint until the next file moves in. */
export function pocket(g: Batch, x: number, z: number, seed: number, lod: number) {
  const rng = random(seed)
  g.plane(x, y, z, 4.22, 4.28, seed % 3 ? grass : '#ad977d')
  if (seed % 3 === 0) {
    bench(g, x, z - 1.03, -1)
    bench(g, x, z + 1.03, 1)
    for (const s of sides) tree(g, x + s * 1.52, z, 1.3, seed + s, lod > 0)
  } else {
    g.plane(x, y + 0.009, z, 0.716, 4.26, stone)
    for (const s of sides) {
      if (seed % 3 === 1)
        for (const row of sides)
          tree(g, x + s * 1.24, z + row * 1.17, 1.04 + rng() * 0.68, seed + s + row * 6, lod > 0)
      else {
        g.box(x + s * 1.192, y + 0.125, z, 1.22, 0.25, 3.35, '#a58367')
        for (let i = -2; i <= 2; i++)
          g.rock(
            x + s * 1.192,
            y + 0.258,
            z + i * 0.59,
            0.54,
            0.325,
            0.371,
            i % 2 ? '#c4733d' : '#607842',
            rng() * 2.5,
          )
      }
    }
  }
}
