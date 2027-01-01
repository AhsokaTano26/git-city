import { serviceName } from '../../shared/zoning.ts'
import { Batch, lit, mix, shade, type Tint, type XYZ } from './geometry.ts'
import type { Site } from './layout.ts'

/** A shared material vocabulary for a service, with exceptions for the
 * facilities whose external equipment explains their role. */
export function architecture(site: Site) {
  const { purpose, area } = site.use
  const district = serviceName(area)
  if (purpose === 'lab' || purpose === 'data' || purpose === 'contract') return 'glass'
  if (purpose === 'archive' || purpose === 'workshop' || purpose === 'utility') return 'industrial'
  if (purpose === 'guard' || purpose === 'exchange') return 'arcade'
  if (/^(?:health|medical|clinic|platform|types|interfaces|scales)$/.test(district)) return 'glass'
  if (/^(?:gateway|auth|accounts?|users?|controllers|billing|orders?|market)$/.test(district)) return 'arcade'
  if (/^(?:sheet|build|workers?|tools|storage|db|helpers)$/.test(district)) return 'industrial'
  if (/^(?:core|notifications?|events?|announcements?)$/.test(district)) return 'deco'
  if (/^(?:plugins|views|components|pages)$/.test(district)) return 'terrace'
  if (purpose === 'counter') return 'arcade'
  return (['terrace', 'glass', 'deco', 'terrace', 'arcade'] as const)[site.style % 5]
}
export type Architecture = ReturnType<typeof architecture>

const linen = '#efdfbe',
  slate = '#364651',
  brass = '#c68f51'
export function arcade(
  g: Batch,
  point: (x: number, y: number, d: number) => XYZ,
  width: number,
  base: number,
  trim: Tint,
) {
  // Projecting arches on both sides of the entrance leave the central
  // threshold and its sign clear even on a narrow plot.
  const spring = base * 0.46
  const r = (width * 0.467 - 0.55) * 0.48
  for (const dir of [-1, 1]) {
    const c = (0.585 + r) * dir
    for (const side of [-1, 1]) {
      const [x, , z] = point(c + r * side, 0, 0.226)
      g.post(x, 0.056, z, 0.072, 0.059, spring - 0.05, trim, 6)
      g.post(x, 0, z, 0.096, 0.087, 0.101, slate, 6)
      g.post(x, spring - 0.021, z, 0.098, 0.1, 0.086, linen, 6)
    }
    const edge = (i: number) =>
      point(c + r * Math.cos((i * Math.PI) / 8), spring + base * 0.41 * Math.sin((i * Math.PI) / 8), 0.226)
    for (let i = 0; i < 8; i++) g.beam(edge(i), edge(i + 1), 0.082, i === 3 || i === 4 ? brass : trim, 5)
    g.rock(...point(c, spring + 0.104, 0.168), 0.061, 0.126, 0.061, lit('#ffc16d', 0.87))
  }
}

export function awning(
  g: Batch,
  point: (x: number, y: number, d: number) => XYZ,
  width: number,
  base: number,
  trim: Tint,
) {
  const count = 11
  const step = (width * 0.899) / count
  for (let j = 0; j < count; j++) {
    const c = j % 2 ? linen : trim
    const a = (j - count / 2) * step,
      b = a + step
    g.face(
      point(a, base + 0.033, 0.201),
      point(a, base - 0.146, 0.525),
      point(b, base - 0.146, 0.525),
      point(b, base + 0.033, 0.201),
      c,
      shade(c, 0.69),
    )
    g.face(
      point(a, base - 0.236, 0.525),
      point(b, base - 0.236, 0.525),
      point(b, base - 0.146, 0.525),
      point(a, base - 0.146, 0.525),
      c,
    )
  }
}

/** Crown treatments replace the generic mechanical shed, remaining within
 * the same roof allowance at both medium and high detail. */
export function crown(
  g: Batch,
  style: Architecture,
  w: number,
  d: number,
  h: number,
  front: number,
  accent: Tint,
) {
  const roof = mix(accent, slate, 0.45)
  if (style === 'deco') {
    for (const side of [-1, 1]) {
      g.box(side * w * 0.29, h + 0.171, 0, w * 0.117, 0.317, d * 0.77, roof)
      g.box(side * w * 0.29, h + 0.337, 0, w * 0.119, 0.041, d * 0.78, brass)
    }
    g.box(0, h + 0.218, 0, w * 0.42, 0.428, d * 0.543, linen)
    g.box(0, h + 0.445, 0, w * 0.437, 0.065, d * 0.57, roof)
    g.box(0, h + 0.528, 0, w * 0.286, 0.096, d * 0.39, brass)
    for (let j = -2; j <= 2; j++) g.box(j * w * 0.063, h + 0.25, front * d * 0.273, 0.067, 0.28, 0.043, slate)
  } else if (style === 'terrace') {
    g.plane(0, h + 0.022, 0, w * 0.89, d * 0.91, '#739363')
    for (const side of [-1, 1])
      for (const t of [-1, 1]) {
        g.box(side * w * 0.26, h + 0.104, t * d * 0.284, w * 0.247, 0.18, d * 0.158, linen)
        g.rock(
          side * w * 0.26,
          h + 0.271,
          t * d * 0.284,
          w * 0.157,
          0.208,
          d * 0.129,
          side === t ? '#446647' : '#86a450',
        )
      }
    g.box(0, h + 0.073, 0, w * 0.876, 0.055, 0.376, '#bb986f')
  } else if (style === 'glass') {
    for (let j = -1; j <= 1; j++) {
      const x = j * w * 0.271
      g.box(x, h + 0.19, 0, w * 0.217, 0.342, d * 0.71, roof)
      for (let k = -1; k <= 1; k++)
        g.box(x, h + 0.373, k * d * 0.228, w * 0.206, 0.038, d * 0.212, lit('#82c8c8', 0.248))
    }
  } else return false
  return true
}
