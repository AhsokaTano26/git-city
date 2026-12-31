import * as T from 'three'
import { base, folder } from '../../shared/model.ts'
import type { Plan, Site } from './layout.ts'
import { palette } from './layout.ts'
import { GROUND, elevation } from './buildings.ts'
import { plaque } from './landmarks.ts'

const CAPACITY = 32
const columns = 4,
  letterWidth = 512,
  letterHeight = 64,
  tile = 176,
  vertices = 12

/** One small dynamic atlas, independent of repository size. Only nearby doors
 * need legible shopfront lettering, so rapid timeline seeks do not redraw text. */
export class StreetSigns {
  private sheet = document.createElement('canvas')
  private texture: T.CanvasTexture
  private previous = new T.Vector3(Infinity, 0, 0)
  private plan?: Plan
  private context: CanvasRenderingContext2D
  private positions = new T.BufferAttribute(new Float32Array(CAPACITY * vertices * 3), 3)
  private keep: string[] = []
  mesh: T.Mesh<T.BufferGeometry, T.MeshBasicMaterial>
  constructor() {
    const canvas = this.sheet
    canvas.width = letterWidth * columns
    canvas.height = (tile * CAPACITY) / columns
    const ctx = canvas.getContext('2d', { alpha: false })
    if (!ctx) throw Error('无法绘制门牌')
    this.context = ctx
    this.texture = new T.CanvasTexture(canvas)
    this.texture.colorSpace = T.SRGBColorSpace
    this.texture.anisotropy = 4
    const geo = new T.BufferGeometry()
    const uv: number[] = [],
      index: number[] = []
    for (let i = 0; i < CAPACITY; i++) {
      const u = (i % columns) / columns,
        v = 1 - (Math.floor(i / columns) * columns) / CAPACITY
      const r = u + 1 / columns - 1 / canvas.width,
        l = u + 1 / canvas.width
      const stripe = v - letterHeight / canvas.height
      for (let side = 0; side < 3; side++) {
        const top = (side ? stripe : v) - 0.95 / canvas.height
        const bottom = (side ? v - columns / CAPACITY : stripe) + 0.95 / canvas.height
        uv.push(l, bottom, r, bottom, r, top, l, top)
        const k = i * vertices + 4 * side
        index.push(k, k + 1, k + 2, k, k + 2, k + 3)
      }
    }
    this.positions.setUsage(T.DynamicDrawUsage)
    geo.setAttribute('position', this.positions)
    geo.setAttribute('uv', new T.Float32BufferAttribute(uv, 2))
    geo.setIndex(index)
    const material = new T.MeshBasicMaterial({
      map: this.texture,
      polygonOffset: true,
      polygonOffsetFactor: -1,
    })
    this.mesh = new T.Mesh(geo, material)
    this.mesh.frustumCulled = false
    this.mesh.visible = false
  }
  private sign(site: Site, n: number) {
    const ctx = this.context
    ctx.save()
    ctx.translate((n % columns) * letterWidth, Math.floor(n / columns) * tile)
    const accent = palette[site.style].dot
    ctx.fillStyle = ['#122c35', '#782e20', '#1c4148', '#232938'][site.seed % 4]
    if (site.use.landmark) ctx.fillStyle = site.use.landmark === 'hall' ? '#143437' : '#103c41'
    ctx.fillRect(0, 0, letterWidth, letterHeight)
    ctx.fillStyle = accent
    ctx.fillRect(0, 0, 9, letterHeight)
    ctx.fillRect(letterWidth - 9, 0, 9, letterHeight)
    ctx.textBaseline = 'middle'
    ctx.textAlign = 'center'
    ctx.fillStyle = '#ffedc5'
    ctx.font = 'bold 39px Menlo, Consolas, monospace'
    const name = Array.from(base(site.file.path))
    const text =
      name.length > 28 ? name.slice(0, 15).join('') + '…' + name.slice(-10).join('') : name.join('')
    if (site.use.landmark) {
      ctx.font = '700 42px "Songti SC", "Noto Serif CJK SC", serif'
      ctx.fillStyle = '#ffdc8e'
      ctx.fillText([...site.use.name].join(' '), letterWidth * 0.268, letterHeight / 2, 222)
      ctx.font = 'bold 33px Menlo, monospace'
      ctx.fillStyle = '#fff5da'
      ctx.fillText(text, letterWidth * 0.735, letterHeight / 2, 218)
      ctx.fillRect(letterWidth * 0.508, 15, 2, letterHeight - 30)
    } else if (site.use.purpose !== 'office' && name.length <= 16) {
      ctx.font = 'bold 32px system-ui, sans-serif'
      ctx.fillStyle = '#ffdb9c'
      ctx.fillText(site.use.name, 78, letterHeight / 2, 112)
      ctx.fillStyle = '#ffedc5'
      ctx.font = 'bold 33px Menlo, Consolas, monospace'
      ctx.fillText(text, 309, letterHeight / 2 - 2, 334)
    } else ctx.fillText(text, letterWidth / 2, letterHeight / 2 - 3, letterWidth - 32)
    ctx.translate(0, letterHeight)
    ctx.fillStyle = ['#10524e', '#16526b', '#125956', '#265164'][site.style % 4]
    ctx.fillRect(0, 0, letterWidth, tile - letterHeight)
    ctx.lineWidth = 4
    ctx.strokeStyle = ctx.fillStyle = '#ffefca'
    ctx.strokeRect(9, 9, letterWidth - 18, tile - letterHeight - 18)
    ctx.fillRect(82, 11, 3, tile - letterHeight - 22)
    ctx.fillRect(25, 39, 44, 35)
    ctx.fillRect(25, 32, 20, 13)
    ctx.font = 'bold 62px Menlo, Consolas, monospace'
    const dir = folder(site.file.path)
    const street = Array.from(dir === '.' ? '/' : dir)
    ctx.fillText(street.length <= 19 ? street.join('') : '…/' + street.slice(-14).join(''), 295, 52, 379)
    ctx.restore()
  }
  update(plan: Plan, camera: T.PerspectiveCamera, allow: boolean) {
    const eye = camera.position
    this.mesh.visible = allow && eye.y < 74
    if (!this.mesh.visible) return
    if (this.plan === plan && eye.distanceToSquared(this.previous) < 24) return
    if (this.plan !== plan) this.keep = []
    this.plan = plan
    this.previous.copy(eye)
    const dist = (s: Site) => (s.x - eye.x) ** 2 + (s.z - eye.z) ** 2
    const nearest = [...plan.sites.values()]
      .filter((s) => dist(s) < (s.use.landmark ? 105 : 42) ** 2)
      .sort((a, b) => Number(!!b.use.landmark) - Number(!!a.use.landmark) || dist(a) - dist(b))
      .slice(0, CAPACITY)
    const cache = new Map(this.keep.map((path, i) => [path, i]))
    const wanted = new Set(nearest.map((s) => s.file.path))
    let changed = false
    for (const s of nearest) {
      if (cache.has(s.file.path)) continue
      let i = this.keep.findIndex((path) => !wanted.has(path))
      if (i === -1) i = this.keep.length
      this.keep[i] = s.file.path
      this.sign(s, i)
      changed = true
    }
    if (changed) this.texture.needsUpdate = true
    for (let i = 0; i < this.keep.length; i++) {
      const key = this.keep[i]
      const s = plan.sites.get(key)
      const idx = i * vertices
      if (!s || !wanted.has(key)) {
        for (let j = 0; j < vertices; j++) this.positions.setXYZ(idx + j, 0, 0, 0)
        continue
      }
      if (s.use.landmark) {
        const sign = plaque(s)
        const y = sign.y + GROUND,
          z = s.z + s.front * (sign.z + 0.046),
          w = sign.w * 0.5 * s.front
        this.positions.setXYZ(idx, s.x - w, y - 0.207, z)
        this.positions.setXYZ(idx + 1, s.x + w, y - 0.207, z)
        this.positions.setXYZ(idx + 2, s.x + w, y + 0.207, z)
        this.positions.setXYZ(idx + 3, s.x - w, y + 0.207, z)
        for (let j = 4; j < vertices; j++) this.positions.setXYZ(idx + j, 0, 0, 0)
        continue
      }
      const y = GROUND + elevation(s).base * 0.86 + 0.159
      const width = s.w * 0.39 * s.front
      const z = s.z + s.front * (s.d / 2 + 0.224)
      const bottom = y - 0.135,
        top = y + 0.135
      this.positions.setXYZ(idx, s.x - width, bottom, z)
      this.positions.setXYZ(idx + 1, s.x + width, bottom, z)
      this.positions.setXYZ(idx + 2, s.x + width, top, z)
      this.positions.setXYZ(idx + 3, s.x - width, top, z)
      const height = GROUND + 2.08
      for (const side of [-1, 1]) {
        const n = idx + (side > 0 ? 4 : 8)
        const x = s.x + Math.sign(s.x - s.block.x) * s.w * 0.435 + side * 0.035
        const mid = s.z + s.front * (s.d * 0.5 + 0.726)
        const lo = mid + side * 0.546,
          hi = mid - side * 0.546
        this.positions.setXYZ(n, x, height - 0.123, lo)
        this.positions.setXYZ(n + 1, x, height - 0.123, hi)
        this.positions.setXYZ(n + 2, x, height + 0.123, hi)
        this.positions.setXYZ(n + 3, x, height + 0.123, lo)
      }
    }
    this.positions.needsUpdate = true
    this.mesh.geometry.setDrawRange(0, this.keep.length * 18)
  }
  dispose() {
    this.mesh.removeFromParent()
    this.mesh.geometry.dispose()
    this.mesh.material.dispose()
    this.texture.dispose()
  }
}
