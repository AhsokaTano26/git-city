import * as T from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { Batch, disposeTree, lit } from './geometry.ts'
import { blockId, hash, PITCH } from './layout.ts'
import type { Block, Plan, Site } from './layout.ts'
import { building, GROUND } from './buildings.ts'
import { planting } from './landing.ts'
import { tree } from './props.ts'
import { streets } from './scenery.ts'
import { streetsOf } from './streets.ts'

const wood = '#695042',
  iron = '#39414a'
function utilities(g: Batch, b: Block) {
  // Wires terminate at their own pair of poles rather than flying across
  // a vacant block or an inlet after a rewind.
  const x = b.x,
    z = b.z + 5.049
  const seed = hash(blockId(b.i, b.j))
  for (const sign of [-1, 1]) {
    const px = x + sign * 4.938
    g.post(px, GROUND, z, 0.056, 0.036, 3.412, wood, 6)
    g.post(px, GROUND, z, 0.081, 0.077, 0.36, iron, 6)
    for (let k = 0; k < 3; k++) g.post(px, 0.42 + k * 0.102, z, 0.062, 0.062, 0.049, '#d39338', 5)
    g.box(px, 3.35, z, 0.085, 0.061, 0.52, wood)
    g.box(px, 3.13, z, 0.085, 0.062, 0.44, wood)
    for (const line of [-1, 1]) g.post(px, 3.38, z + line * 0.209, 0.043, 0.027, 0.094, '#839598', 5)
    if (sign === 1) {
      g.box(px, 2.71, z + 0.125, 0.244, 0.355, 0.203, '#647074')
      g.box(px, 2.43, z + 0.125, 0.22, 0.13, 0.19, iron)
    }
  }
  for (const line of [-1, 0, 1]) {
    const p = (k: number): [number, number, number] => [
      x + 4.938 * k,
      (line ? 3.46 : 3.14) - (0.32 + line * 0.028) * (1 - k * k),
      z + line * 0.209,
    ]
    for (let i = -5; i < 5; i++) g.beam(p(i / 5), p((i + 1) / 5), 0.009, iron, 3)
  }
  if (seed % 3 === 2) return
  const side = seed % 2 ? 1 : -1
  g.beam([x + side * 4.938, 3.1, z], [x + side * 4.938, 2.956, z + 1.19], 0.029, iron)
  g.box(x + side * 4.938, 2.685, z + 1.19, 0.157, 0.539, 0.204, iron, false)
  for (let k = 0; k < 3; k++) {
    const c = k === (seed % 4 === 1 ? 0 : 2) ? lit(k === 0 ? '#70e4a9' : '#ff3911', 1.42) : '#272a2c'
    g.box(x + side * 4.938, 2.531 + 0.154 * k, z + 1.19, 0.182, 0.115, 0.119, c)
  }
}

type Tower = { mesh: T.Mesh | null; site: Site }
type Chunk = { mesh: T.Mesh; sites: Site[] }

/** Replace only a 5 × 5 pocket in a large map when the viewer is near
 * the pavement. Keep the original merged geometry intact for the overview. */
export class StreetDetail {
  group = new T.Group()
  private hidden: T.Mesh[] = []
  private key = ''
  clear() {
    this.key = ''
    for (const mesh of this.hidden) mesh.visible = true
    this.hidden = []
    disposeTree(this.group)
  }
  update(
    world: T.Scene,
    eye: T.Vector3,
    enabled: boolean,
    plan: Plan,
    lod: number,
    material: T.Material,
    towers: ReadonlyMap<string, Tower>,
    chunks: ReadonlyMap<string, Chunk>,
  ) {
    const i = Math.round(eye.x / PITCH),
      j = Math.round(eye.z / PITCH)
    const key = enabled && eye.y < 39 ? blockId(i, j) : ''
    if (this.key === key) return
    this.clear()
    if (!key) return
    this.key = key
    const near = (s: Site) => Math.abs(s.block.i - i) <= 2 && Math.abs(s.block.j - j) <= 2
    const props = new Batch()
    for (let x = i - 2; x <= i + 2; x++)
      for (let z = j - 2; z <= j + 2; z++) {
        const b = plan.blocks.get(blockId(x, z))
        if (!b || b.canal || b.park || b.plaza) continue
        utilities(props, b)
        if (lod !== 2) continue
        streets(b, props, props, 0, streetsOf(plan), true)
        for (const t of planting(b)) tree(props, t.x, t.z, t.size, t.seed)
      }
    if (props.length) this.group.add(props.mesh(material, false))
    const hide = (m: T.Mesh) => {
      m.visible = false
      this.hidden.push(m)
    }
    const draw = (s: Site, level: number) => building(s, level).translate(s.x, GROUND, s.z)
    if (lod) {
      const pieces: T.BufferGeometry[] = []
      for (const { mesh, sites } of chunks.values()) {
        if (!sites.some(near)) continue
        hide(mesh)
        for (const site of sites) pieces.push(draw(site, near(site) ? 0 : lod))
      }
      for (const { mesh, site } of towers.values()) {
        if (!mesh || !near(site)) continue
        hide(mesh)
        pieces.push(draw(site, 0))
      }
      if (pieces.length) {
        const geo = mergeGeometries(pieces)
        for (const part of pieces) part.dispose()
        const detailed = new T.Mesh(geo, material)
        detailed.receiveShadow = true
        this.group.add(detailed)
      }
    }
    world.add(this.group)
  }
}
