import * as T from 'three'

export type Tint = string | number | T.Color
export type XYZ = [number, number, number]
const colors = new Map<string | number, T.Color>()
export function tint(value: Tint) {
  if (value instanceof T.Color) return value
  let c = colors.get(value)
  if (!c) {
    c = new T.Color(value)
    colors.set(value, c)
  }
  return c
}
export function mix(a: Tint, b: Tint, factor: number) {
  return tint(a).clone().lerp(tint(b), factor)
}
export const shade = (color: Tint, factor: number) => tint(color).clone().multiplyScalar(factor)
/** Lit surfaces inherit the same diffuse colour, with a separate lamp intensity for the night shader. */
export function lit(value: Tint, intensity = 1) {
  return Object.assign(tint(value).clone(), { emission: intensity })
}
const ico = new T.IcosahedronGeometry(1, 0).getAttribute('position')
const a = new T.Vector3(),
  b = new T.Vector3(),
  normal = new T.Vector3()
const up = new T.Vector3(0, 1, 0)
const right = new T.Vector3(1, 0, 0)

/** Flat-shaded, indexed geometry. All scenery in a batch shares a single draw call. */
export class Batch {
  private coords: number[] = []
  private normals: number[] = []
  private rgb: number[] = []
  private emission: number[] = []
  private indices: number[] = []

  private vertex(p: XYZ, col: T.Color, n: T.Vector3) {
    this.coords.push(p[0], p[1], p[2])
    this.normals.push(n.x, n.y, n.z)
    this.rgb.push(col.r, col.g, col.b)
    this.emission.push((col as T.Color & { emission?: number }).emission ?? 0)
  }

  face(p: XYZ, q: XYZ, r: XYZ, s: XYZ | null, color: Tint, bottom?: Tint) {
    const i = this.coords.length / 3
    a.set(q[0] - p[0], q[1] - p[1], q[2] - p[2])
    b.set(r[0] - p[0], r[1] - p[1], r[2] - p[2])
    normal.crossVectors(a, b).normalize()
    const c = tint(color),
      low = bottom ? tint(bottom) : c
    this.vertex(p, low, normal)
    this.vertex(q, low, normal)
    this.vertex(r, c, normal)
    this.indices.push(i, i + 1, i + 2)
    if (s) {
      this.vertex(s, c, normal)
      this.indices.push(i, i + 2, i + 3)
    }
  }

  plane(x: number, y: number, z: number, w: number, d: number, c: Tint, angle = 0) {
    const u = (Math.cos(angle) * w) / 2,
      v = (Math.sin(angle) * w) / 2
    const p = (-Math.sin(angle) * d) / 2,
      q = (Math.cos(angle) * d) / 2
    this.face(
      [x - u + p, y, z - v + q],
      [x + u + p, y, z + v + q],
      [x + u - p, y, z + v - q],
      [x - u - p, y, z - v - q],
      c,
    )
  }

  box(x: number, y: number, z: number, w: number, h: number, d: number, c: Tint, noBase = true, low?: Tint) {
    const l = x - w / 2,
      r = x + w / 2,
      m = y - h / 2,
      n = y + h / 2,
      f = z + d / 2,
      k = z - d / 2
    this.face([l, m, f], [r, m, f], [r, n, f], [l, n, f], c, low)
    this.face([r, m, k], [l, m, k], [l, n, k], [r, n, k], c, low)
    this.face([r, m, f], [r, m, k], [r, n, k], [r, n, f], c, low)
    this.face([l, m, k], [l, m, f], [l, n, f], [l, n, k], c, low)
    this.face([l, n, f], [r, n, f], [r, n, k], [l, n, k], c)
    if (!noBase) this.face([l, m, k], [r, m, k], [r, m, f], [l, m, f], c)
  }

  post(
    x: number,
    y: number,
    z: number,
    r: number,
    top: number,
    h: number,
    color: Tint,
    count = 8,
    low?: Tint,
  ) {
    for (let i = 0; i < count; i++) {
      const t = (i * 2 * Math.PI) / count,
        u = ((i + 1) * 2 * Math.PI) / count
      const c = Math.cos(t),
        s = Math.sin(t),
        v = Math.cos(u),
        w = Math.sin(u)
      const p: XYZ = [x + top * c, y + h, z + top * s],
        q: XYZ = [x + top * v, y + h, z + top * w]
      this.face([x + r * v, y, z + r * w], [x + r * c, y, z + r * s], p, top ? q : null, color, low)
      if (top) this.face([x, y + h, z], q, p, null, color)
    }
  }

  beam(start: XYZ, end: XYZ, radius: number, col: Tint, sides = 5) {
    const head = new T.Vector3(...start),
      tail = new T.Vector3(...end)
    const v = tail.clone().sub(head).normalize()
    const nx = new T.Vector3()
      .crossVectors(v, Math.abs(v.y) > 0.96 ? right : up)
      .normalize()
      .multiplyScalar(radius)
    const nz = new T.Vector3().crossVectors(v, nx)
    const point = (index: number, origin: T.Vector3): XYZ => {
      const angle = (2 * Math.PI * index) / sides
      return origin
        .clone()
        .addScaledVector(nx, Math.cos(angle))
        .addScaledVector(nz, Math.sin(angle))
        .toArray()
    }
    for (let i = 0; i < sides; i++)
      this.face(point(i, head), point(i + 1, head), point(i + 1, tail), point(i, tail), col)
  }

  rock(
    x: number,
    y: number,
    z: number,
    rx: number,
    ry: number,
    rz: number,
    col: Tint,
    rot = 0,
    contrast = 0.4,
  ) {
    const c = Math.cos(rot),
      s = Math.sin(rot)
    const point = (i: number): XYZ => [
      x + rx * (ico.getX(i) * c - ico.getZ(i) * s),
      y + ry * ico.getY(i),
      z + rz * (ico.getX(i) * s + ico.getZ(i) * c),
    ]
    for (let i = 0; i < ico.count; i += 3) {
      const factor = 1 + ((ico.getY(i) + ico.getY(i + 1) + ico.getY(i + 2)) / 3) * contrast
      this.face(point(i), point(i + 1), point(i + 2), null, shade(col, factor))
    }
  }

  /** Ground-hugging soft contact shade with vertex gradients. */
  shadow(x: number, y: number, z: number, w: number, d: number, base: Tint, dark: Tint = 0.64) {
    const center = typeof dark === 'number' ? shade(base, dark) : tint(dark)
    const outer = tint(base)
    for (let i = 0; i < 10; i++) {
      const u = (Math.PI * i) / 5,
        v = (Math.PI * (i + 1)) / 5
      const n = this.coords.length / 3
      this.vertex([x, y, z], center, up)
      this.vertex([x + w * Math.cos(v), y, z + d * Math.sin(v)], outer, up)
      this.vertex([x + w * Math.cos(u), y, z + d * Math.sin(u)], outer, up)
      this.indices.push(n, n + 1, n + 2)
    }
  }

  get length() {
    return this.indices.length
  }

  geometry() {
    const geo = new T.BufferGeometry()
    geo.setAttribute('position', new T.Float32BufferAttribute(this.coords, 3))
    geo.setAttribute('normal', new T.Float32BufferAttribute(this.normals, 3))
    geo.setAttribute('color', new T.Float32BufferAttribute(this.rgb, 3))
    geo.setAttribute('incandescence', new T.Float32BufferAttribute(this.emission, 1))
    geo.setIndex(this.indices)
    this.coords = []
    this.normals = []
    this.rgb = []
    this.emission = []
    this.indices = []
    return geo
  }

  mesh(material: T.Material, cast = true) {
    const mesh = new T.Mesh(this.geometry(), material)
    mesh.castShadow = cast
    mesh.receiveShadow = true
    return mesh
  }
}

export function disposeTree(root: T.Object3D) {
  root.traverse((child) => {
    if (child instanceof T.InstancedMesh) child.dispose()
    if (child instanceof T.Mesh || child instanceof T.Line || child instanceof T.Points)
      child.geometry.dispose()
  })
  root.removeFromParent()
  root.clear()
}
