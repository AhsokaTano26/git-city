import * as T from 'three'
import { Batch } from './geometry.ts'
import type { Site } from './layout.ts'
import { random } from './layout.ts'

/** Short-lived geometry owned by one transition; never affects picking or project statistics. */
export function construction(site: Site, kind: 'add' | 'edit' | 'remove', material: T.Material) {
  const rng = random(site.seed)
  const g = new Batch()
  const remove = kind === 'remove'
  const color = remove ? '#ee6248' : kind === 'edit' ? '#ffd222' : '#08e297'
  const w = site.w + 0.4,
    d = site.d + 0.4
  const frame = new T.Group()
  frame.position.set(site.x, 0.19, site.z)
  const sign = site.front
  for (const a of [-1, 1]) {
    g.box(0, 0, (a * d) / 2, w + 0.14, 0.056, 0.14, color)
    g.box((a * w) / 2, 0, 0, 0.14, 0.056, d, color)
  }
  if (kind === 'add') {
    const x = w / 2,
      z = (-sign * d) / 2
    for (const a of [-1, 1])
      for (const b of [-1, 1]) {
        g.box(x + a * 0.122, -0.12, z + b * 0.122, 0.065, 2.46, 0.065, '#ffac19', false)
      }
    for (let i = 0; i < 5; i++) g.box(x, i * 0.47 - 1.12, z, 0.31, 0.065, 0.31, '#ee9515', false)
    g.box(x - 1.21, 1.13, z, 4.2, 0.17, 0.22, '#ffbb18', false)
    g.box(x + 0.69, 1.04, z, 0.5, 0.32, 0.3, '#e77717', false)
    g.beam([x, 1.7, z], [x - 3.18, 1.17, z], 0.034, '#ffbc17')
    g.beam([x, 1.7, z], [x + 0.84, 1.17, z], 0.034, '#ffbc17')
    g.box(x, 1.38, z, 0.12, 0.77, 0.16, '#ffac19')
    g.box(x - 0.26, 0.86, z, 0.46, 0.37, 0.34, '#fdf5d6')
    g.box(x - 2.61, 0.61, z, 0.032, 0.94, 0.035, '#6b5142')
  }
  const line = g.mesh(material, false)
  frame.add(line)
  const particles = new Batch()
  if (remove)
    for (let i = 0; i < 16; i++) {
      const a = rng() * Math.PI * 2,
        r = 1.48 + rng(),
        size = 0.22 + rng() * 0.54
      particles.rock(
        Math.sin(a) * r,
        0.18 + rng() * 0.91,
        Math.cos(a) * r,
        size,
        size * 0.81,
        size,
        i % 2 ? '#dccfbe' : '#eddfd1',
        a,
      )
    }
  const dust = remove ? particles.mesh(material, false) : null
  if (dust) frame.add(dust)
  function animate(progress: number, top: number) {
    line.position.y = top
    line.visible = progress < 0.95
    if (dust) {
      const u = T.MathUtils.clamp((progress - 0.2) * 1.25, 0, 1)
      const s = Math.sin(Math.PI * u)
      dust.scale.set(0.82 + 0.37 * u, s, 0.82 + 0.37 * u)
      dust.position.y = u * 0.39
      dust.visible = s > 0.01
    }
  }
  return { frame, animate }
}
