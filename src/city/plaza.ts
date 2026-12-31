import { Batch, lit } from './geometry.ts'
import { tree } from './props.ts'
import { GROUND } from './buildings.ts'
import type { Block } from './layout.ts'

const stone = '#d6c6ac',
  brass = '#b07a45',
  rail = '#33474b',
  turf = '#567357',
  fir = '#335b45'
const glow = lit('#ffce7a', 1.2),
  pool = lit('#488c89', 0.28)

function fountain(g: Batch, x: number, z: number) {
  g.post(x, GROUND, z, 0.92, 0.92, 0.127, stone, 16)
  g.post(x, GROUND + 0.127, z, 0.798, 0.798, 0.023, pool, 16)
  g.post(x, GROUND + 0.163, z, 0.233, 0.124, 0.286, brass)
  g.post(x, GROUND + 0.44, z, 0.155, 0.373, 0.157, stone, 12)
  g.post(x, GROUND + 0.598, z, 0.298, 0.298, 0.013, pool)
  for (let i = 0; i < 6; i++) {
    const a = (i * Math.PI) / 3
    g.beam(
      [x + 0.27 * Math.cos(a), GROUND + 0.62, z + 0.27 * Math.sin(a)],
      [x + 0.466 * Math.cos(a), GROUND + 0.15, z + 0.466 * Math.sin(a)],
      0.021,
      lit('#94ccc2', 0.45),
      4,
    )
  }
  g.post(x, GROUND + 0.61, z, 0.105, 0.064, 0.24, brass)
  g.rock(x, GROUND + 0.853, z, 0.074, 0.088, 0.074, glow)
}

function lantern(g: Batch, x: number, z: number) {
  g.post(x, GROUND, z, 0.114, 0.083, 0.374, rail)
  g.post(x, GROUND + 0.36, z, 0.055, 0.034, 1.264, rail)
  g.post(x, GROUND + 1.592, z, 0.109, 0.155, 0.14, brass)
  g.post(x, GROUND + 1.73, z, 0.134, 0.158, 0.246, glow)
  g.post(x, GROUND + 1.975, z, 0.185, 0.01, 0.17, rail)
}

export function plaza(g: Batch, block: Block, seed: number, lod: number) {
  const { x, z, landmark: kind } = block
  const hall = kind === 'hall'
  const station = kind === 'station'
  const y = GROUND + 0.016
  g.plane(x, y, z + 2.808, 9.87, 4.48, hall ? '#cabcaa' : '#aaa699')
  for (let j = 0; j < 9; j++) g.plane(x, y + 0.004, z + 0.76 + j * 0.51, 9.81, 0.015, '#978b7b')
  for (let j = -9; j <= 9; j++) g.plane(x + j * 0.519, y + 0.005, z + 2.808, 0.015, 4.48, '#968a7b')
  for (const j of [-1, 1]) {
    g.plane(x + 1.237 * j, y + 0.009, z + 3.13, 0.095, 3.72, hall ? '#a75c42' : '#65695f')
    for (const k of [-1, 1]) tree(g, x + 4.472 * j, z - 1.47 + k * 2.856, 1.185, seed + j + k * 4, lod === 2)
    if (station) {
      for (let i = 0; i < 8; i++)
        g.plane(x + j * (1.36 + i * 0.446), y + 0.014, z + 3.137, 0.329, 0.175, '#ffdc99')
      g.box(x + j * 3.236, y + 0.22, z + 2.641, 1.288, 0.126, 0.344, brass)
      for (const k of [-1, 1]) g.box(x + j * 3.236 + 0.478 * k, y + 0.109, z + 2.641, 0.083, 0.218, 0.3, rail)
    } else {
      const px = x + j * 3.182
      g.box(px, y + 0.062, z + 3.398, 2.712, 0.107, 2.418, stone)
      g.plane(px, y + 0.121, z + 3.398, 2.478, 2.221, turf)
      if (hall || kind === 'registry' || kind === 'forum') fountain(g, px, z + 3.398)
      else {
        for (const k of [-1, 1]) tree(g, px + k * 0.622, z + 3.37, 1.124, seed + j + k * 2, lod === 2)
      }
      for (const k of [-1, 1]) {
        g.box(px + 1.143 * k, y + 0.183, z + 3.398, 0.21, 0.224, 2.246, fir)
        if (lod < 2)
          for (let n = 0; n < 7; n++)
            g.rock(
              px + 1.134 * k,
              y + 0.318,
              z + 2.502 + n * 0.296,
              0.094,
              0.063,
              0.112,
              n % 3 ? '#cf603b' : '#ffcd77',
            )
      }
      lantern(g, x + 1.569 * j, z + 4.62)
      if (hall) {
        lantern(g, x + 2.762 * j, z + 1.985)
        g.box(x + 4.714 * j, y + 0.189, z + 3.399, 0.286, 0.29, 1.338, brass)
        g.box(x + 4.874 * j, y + 0.353, z + 3.399, 0.063, 0.357, 1.338, brass)
      }
      if (kind === 'post') {
        g.post(x + j * 1.798, y, z + 2.684, 0.244, 0.212, 0.85, '#1a574b', 10)
        g.post(x + j * 1.798, y + 0.84, z + 2.684, 0.254, 0.16, 0.172, '#276d5e', 10)
        g.box(x + j * 1.798, y + 0.64, z + 2.901, 0.22, 0.063, 0.017, glow)
      }
    }
  }
  if (station) {
    for (const k of [-1, 1]) g.box(x, y + 0.013, z + 4.11 + k * 0.311, 10.18, 0.044, 0.06, rail)
    for (let i = -14; i <= 14; i++) g.plane(x + i * 0.346, y + 0.011, z + 4.11, 0.098, 0.942, '#805842')
  }
}
