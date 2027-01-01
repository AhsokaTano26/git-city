import * as T from 'three'
import type { Plan } from './layout.ts'
import { GROUND } from './buildings.ts'
import { Batch, disposeTree } from './geometry.ts'
import type { Connection } from '../../shared/model.ts'

export interface Overlay {
  /** No value means leave the building in its usual materials. */
  colors: Map<string, string>
  notes?: Map<string, string>
  route?: (Connection & { tint?: string })[]
  /** A branching graph has no sequentially numbered stops. */
  network?: boolean
  origin?: string
  /** A focused call uses a constant-pixel road and solid endpoint buildings. */
  pair?: [string, string]
  labels?: boolean
  areas?: { path: string; label: string; count: number; badge?: string }[]
}

// Two draw calls regardless of the number of parcels. Leave windows visible
// through the tinted fronts. A narrow illuminated roof edge reads at city scale.
export class MapPaint {
  group = new T.Group()
  private tint = new T.MeshBasicMaterial({
    vertexColors: true,
    transparent: true,
    opacity: 0.52,
    depthWrite: false,
  })
  private line = new T.MeshBasicMaterial({
    vertexColors: true,
    transparent: true,
    opacity: 0.97,
    depthWrite: false,
  })
  draw(scene: T.Scene, plan: Plan, layer?: Overlay) {
    disposeTree(this.group)
    if (!layer) return
    const wash = new Batch(),
      trim = new Batch()
    for (const [path, color] of layer.colors) {
      const site = plan.sites.get(path)
      if (!site) continue
      const { x, z, w, d, height } = site
      const h = height + 0.18,
        top = h + GROUND
      const dx = w / 2 + 0.15,
        dz = d / 2 + 0.15
      wash.box(x, GROUND + h / 2, z, w + 0.28, h, d + 0.28, color)
      for (const sign of [-1, 1]) {
        trim.box(x, top, z + sign * dz, w + 0.45, 0.19, 0.2, color, false)
        trim.box(x + sign * dx, top, z, 0.2, 0.19, d + 0.45, color, false)
        if (site.file.ghost)
          for (const j of [-1, 1])
            trim.box(x + dx * sign, GROUND + h / 2, z + j * dz, 0.13, h, 0.13, color, false)
      }
    }
    if (wash.length) this.group.add(wash.mesh(this.tint, false))
    if (trim.length) this.group.add(trim.mesh(this.line, false))
    scene.add(this.group)
  }
  dispose() {
    disposeTree(this.group)
    this.tint.dispose()
    this.line.dispose()
  }
}
