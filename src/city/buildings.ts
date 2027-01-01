import { Batch, lit, mix, shade, tint } from './geometry.ts'
import type { Tint, XYZ } from './geometry.ts'
import { palette, random } from './layout.ts'
import type { Site } from './layout.ts'
import { architecture, arcade, awning, crown } from './architecture.ts'
import { civicBuilding } from './landmarks.ts'

export const PAVING = '#aaa49a'
export const GROUND = 0.115
const coping = '#c5bfaf',
  zinc = '#62747c',
  iron = '#263946',
  tar = '#3c4751',
  copper = '#427575'
const panes = ['#ffb756', '#ffd791', '#f39856', '#ffdc96', '#ffe3a5', '#e6cca0', '#9ccdd0']
const roofs = ['#b0573f', '#8d3d35', '#3a6570', '#815047', '#52767a']
const brick = ['#934936', '#b97550', '#a46351', '#ab6245', '#a05237']

export function elevation(site: Site) {
  const { height: h, seed, style } = site
  const { purpose, landmark } = site.use
  const family = architecture(site)
  const flat =
    purpose === 'lab' ||
    purpose === 'utility' ||
    purpose === 'data' ||
    purpose === 'guard' ||
    purpose === 'contract'
  const tower =
    !landmark &&
    (h > 12.4 || ((style === 0 || style === 7 || family === 'deco' || purpose === 'data') && h > 7.4))
  const mill =
    !landmark &&
    !flat &&
    !tower &&
    (purpose === 'workshop' || (family === 'industrial' && h < 6.3 && seed % 3 !== 1))
  const gable =
    !landmark &&
    !flat &&
    !tower &&
    !mill &&
    (h < 4.7 || (family === 'terrace' && h < 7.4)) &&
    family !== 'glass' &&
    seed % 4 !== 2
  const roof = mill ? Math.min(h * 0.23, 0.55) : gable ? Math.min(0.93, h * 0.29) : 0.085
  const top = h - roof,
    base = Math.min(tower ? 1.52 : 1.22, top * 0.87)
  const upper = Math.max(0, Math.round((top - base) / (tower ? 0.8 : 1.02)))
  return {
    family,
    tower,
    mill,
    gable,
    top,
    base,
    roof,
    floors: upper + 1,
    step: (top - base) / Math.max(upper, 1),
  } as const
}

// A slender riveted radio mast, water tank, or bank of fans breaks up the roof silhouette.
function equipment(g: Batch, site: Site, w: number, d: number, detail: boolean) {
  const { height: y, seed } = site
  const sign = seed % 2 ? 1 : -1
  const px = -w * 0.168 * sign,
    pz = -d * 0.139
  if (site.use.purpose === 'contract') {
    // Two pitched glass leaves like an open folio, joined by a brass spine.
    for (const side of [-1, 1]) {
      const x = w * 0.37 * side,
        z = d * 0.34
      g.box(x * 0.5, y + 0.17, 0, Math.abs(x), 0.32, z * 2, iron)
      g.face(
        [0, y + 0.36, z * side],
        [x, y + 0.84, z * side],
        [x, y + 0.84, -z * side],
        [0, y + 0.36, -z * side],
        lit('#80bebd', 0.4),
      )
      for (const offset of [-z, 0, z]) g.beam([0, y + 0.38, offset], [x, y + 0.86, offset], 0.046, zinc)
    }
    g.box(0, y + 0.42, 0, 0.089, 0.16, d * 0.76, '#cd9953')
    return
  }
  // Small substations carry paired insulators, switchgear and a bus bar.
  if (site.use.purpose === 'utility') {
    for (const x of [-0.662, 0.662]) {
      g.box(x, y + 0.263, 0, 0.769, 0.483, 1.839, '#61787a')
      for (const dz of [-0.567, 0, 0.567]) {
        g.post(x, y + 0.481, dz, 0.089, 0.066, 0.527, '#455f68', 6)
        for (let i = 0; i < (detail ? 4 : 2); i++)
          g.post(x, y + 0.607 + i * (detail ? 0.086 : 0.176), dz, 0.139, 0.115, 0.052, coping, 6)
        if (x > 0) g.box(0, y + 1.026, dz, 1.423, 0.061, 0.064, '#bd8552')
      }
      g.box(x, y + 0.207, -1.032, 0.893, 0.175, 0.081, lit('#ffb347', 0.63))
    }
    return
  }
  if (site.use.purpose === 'data' || (site.use.purpose === 'lab' && seed % 3 !== 1)) {
    // Cooling stacks alongside blue glazed skylights on the smaller labs.
    const data = site.use.purpose === 'data'
    for (const side of [-1, 1]) {
      const x = w * 0.22 * side
      if (side > 0 || data) {
        for (const k of [-1, 1]) {
          g.box(x, y + 0.248, k * 0.62, 0.979, 0.488, 1.072, '#8c9999')
          g.post(x, y + 0.492, k * 0.62, 0.413, 0.413, 0.096, iron, 10)
          g.post(x, y + 0.596, k * 0.62, 0.102, 0.099, 0.045, coping, 6)
          if (detail)
            for (const j of [-1, 1]) g.box(x, y + 0.599, k * 0.62 + j * 0.191, 0.148, 0.037, 0.28, zinc)
        }
      } else {
        g.box(x, y + 0.178, 0, 1.181, 0.326, 2.308, '#3b666e')
        for (let k = 0; k < 5; k++)
          g.box(x, y + 0.361, (k - 2) * 0.447, 1.108, 0.044, 0.391, lit('#96cfbf', 0.273))
      }
    }
    return
  }
  if (site.use.purpose === 'lab') {
    // White observation domes distinguish the other laboratories.
    const r = Math.min(0.646, w * 0.206)
    g.post(px, y + 0.028, pz, r, r, 0.264, '#7c9da5', 10)
    g.post(px, y + 0.292, pz, r * 1.01, r * 1.02, 0.113, lit('#89ccc3', 0.5), 10)
    g.post(px, y + 0.405, pz, r, r * 0.892, r * 0.458, '#d6e6da', 10)
    g.post(px, y + 0.405 + r * 0.458, pz, r * 0.892, r * 0.624, r * 0.308, '#d6e6da', 10)
    g.post(px, y + 0.405 + r * 0.766, pz, r * 0.624, r * 0.169, r * 0.217, '#e1e9de', 10)
    for (let i = 0; i < 3; i++) g.box(-px * 1.59, y + 0.199, (i - 1) * 0.724, 0.655, 0.341, 0.612, '#516d81')
    if (detail)
      for (let i = 0; i < 3; i++) g.post(-px * 1.59, y + 0.373, (i - 1) * 0.724, 0.231, 0.231, 0.03, iron)
    return
  }
  if (y > 17.6) {
    const h = y > 20 ? 4.08 : 2.6
    const foot = y + 0.36
    g.box(0, y + 0.245, 0, w * 0.62, 0.51, d * 0.54, zinc)
    g.box(0, y + 0.54, 0, w * 0.66, 0.086, d * 0.58, coping)
    const base = y > 20 ? 0.54 : 0.32
    const point = (i: number, j: number, k: number): XYZ => [
      i * base * (1 - k * 0.225),
      foot + h * k * 0.211,
      j * base * (1 - k * 0.225),
    ]
    for (let k = 0; k < 4; k++) {
      const c = k % 2 ? '#d8dbd1' : '#df472a'
      for (const i of [-1, 1])
        for (const j of [-1, 1]) {
          g.beam(point(i, j, k), point(i, j, k + 1), 0.052, c, 4)
          if (detail) {
            g.beam(point(i, j, k), point(-i, j, k), 0.032, c, 4)
            g.beam(point(i, j, k), point(i, -j, k + 1), 0.029, c, 4)
          }
        }
    }
    g.post(0, foot + h * 0.82, 0, 0.082, 0.027, h * 0.28, coping, 5)
    g.post(0, foot + h * 1.09, 0, 0.096, 0.078, 0.16, lit('#ff4128', 2.4), 6)
    return
  }
  if (w > 2.2 && seed % 4 === 0 && y > 3.1) {
    const r = Math.min(0.52, w * 0.21)
    for (const sx of [-1, 1])
      for (const sz of [-1, 1])
        g.box(px + sx * r * 0.58, y + 0.31, pz + sz * r * 0.58, 0.07, 0.63, 0.07, iron)
    g.post(px, y + 0.49, pz, r, r, 0.92, '#915539', 10, shade('#84482b', 0.73))
    for (const k of [0.52, 0.86, 1.36]) g.post(px, y + k, pz, r + 0.02, r + 0.02, 0.043, iron, 10)
    g.post(px, y + 1.41, pz, r * 1.11, 0.05, 0.32, zinc, 10)
  } else {
    const h = y > 10 ? 0.96 : 0.5
    g.box(px, y + h * 0.5, pz, w * 0.38, h, d * 0.39, '#949691')
    g.box(px, y + h, pz, w * 0.4, 0.072, d * 0.42, coping)
    g.box(px, y + h * 0.52, pz + d * 0.196, w * 0.17, h * 0.7, 0.02, iron)
    if (seed % 3 === 1 && detail) {
      g.post(px, y + h, pz, 0.03, 0.022, 1.21, zinc, 4)
      for (const a of [0.7, 1.02]) g.box(px - 0.12, y + h + a, pz, 0.68, 0.035, 0.031, coping)
    }
  }
  if (!detail) return
  const count = 1 + (seed % 3)
  for (let k = 0; k < count; k++) {
    const x = 0.54 * (k - count / 2 + 0.5)
    g.box(x, y + 0.14, d * 0.27, 0.47, 0.265, 0.44, '#9da4a1')
    g.post(x, y + 0.278, d * 0.27, 0.156, 0.154, 0.018, iron, 8)
    g.post(x, y + 0.303, d * 0.27, 0.042, 0.041, 0.015, coping, 5)
  }
  if (seed % 4 >= 2) {
    const x = w * 0.29 * sign
    g.box(x, y + 0.09, -0.12, 0.26, 0.16, 1.12, zinc)
    for (const a of [-1, 1]) g.box(x, y + 0.17, -0.12 + 0.57 * a, 0.28, 0.33, 0.29, coping)
  }
}

type Tier = { first: number; end: number; bottom: number; top: number; w: number; d: number }
function tiers(site: Site): Tier[] {
  const { w, d, seed, height: h } = site
  const { family, top, base, step, floors, tower } = elevation(site)
  const n = floors - 1
  const breaks =
    tower && n > 8
      ? h > 19
        ? [0, Math.floor(n * 0.57), n - 4, n - 2, n]
        : seed % 4 === 0
          ? [0, Math.floor(n * 0.29), n - 2, n]
          : seed % 4 === 1
            ? [0, n - 3, n]
            : [0, Math.floor(n * 0.21), n]
      : family === 'deco' && n >= 4
        ? [0, n - 1, n]
        : family === 'terrace' && n >= 5 && seed % 2 === 0
          ? [0, n - 2, n]
          : [0, n]
  return breaks.slice(1).map((end, i) => ({
    first: breaks[i],
    end,
    bottom: i === 0 ? 0 : base + breaks[i] * step,
    top: end === n ? top : base + end * step,
    w: w * (1 - i * (h > 19 ? 0.14 : 0.115)),
    d: d * (1 - i * 0.116),
  }))
}

/** A file is always exactly one address. Its floor plan, glazing, lights and
 * fittings are a stable function of the path, its roofline of the line count. */
export function building(site: Site, lod: number) {
  if (site.use.landmark) return civicBuilding(site, lod, elevation(site).floors)
  const { w, d, front, seed, style, height: h } = site
  const { family, tower, mill, gable, top, base, step, roof } = elevation(site)
  const g = new Batch(),
    p = palette[style],
    rng = random(seed)
  const warehouse =
    mill ||
    (site.use.purpose !== 'lab' && !tower && (site.use.purpose === 'archive' || family === 'industrial'))
  const stone =
    family === 'glass'
      ? mix('#83acb8', '#d0e1dc', 0.39)
      : family === 'arcade'
        ? mix('#d29263', '#ebca98', rng())
        : family === 'deco'
          ? mix('#b7aa93', p.wall, 0.5)
          : mix(p.wall, '#ebc799', 0.14 + rng() * 0.285)
  const wall =
    site.use.purpose === 'lab'
      ? mix(p.wall, '#d6e0d8', 0.65)
      : warehouse
        ? tint(brick[seed % brick.length])
        : tower
          ? mix(p.glass, p.wall, 0.14 + rng() * 0.26)
          : stone
  const cap = gable || mill ? roofs[seed % roofs.length] : p.roof
  const trim = tower ? mix(coping, p.wall, 0.51) : mix(coping, p.wall, 0.21)
  const concrete = shade(wall, 0.69)
  const ribbed = tower && (seed % 3 !== 0 || family === 'deco')
  const apartments = !tower && !warehouse && h > 4.4 && family === 'terrace'
  const canopy = base * 0.86

  g.plane(0, 0.003, 0, w + 0.34, d + 0.34, '#625e5b')
  if (lod === 2) {
    g.box(0, h / 2, 0, w, h, d, wall, true, concrete)
    g.box(0, h - 0.03, 0, w + 0.12, 0.115, d + 0.12, family === 'glass' ? copper : cap)
    if (family === 'deco' || family === 'industrial')
      g.box(0, h + 0.138, 0, w * 0.55, 0.279, d * 0.58, family === 'deco' ? trim : zinc)
    for (let k = base; k < h - 0.06; k += 1.98) {
      g.box(0, k, 0, w + 0.031, 0.172, d + 0.031, rng() > 0.64 ? lit('#efbd73', 0.61) : p.glass)
    }
    g.box(0, base * 0.41, front * (d / 2 + 0.03), 0.94, base * 0.82, 0.08, lit('#efa364', 0.5))
    return g.geometry()
  }
  // Street-only props must not consume the sequence that lights the next
  // pane. The same façade is rebuilt when a block enters or leaves close-up.
  const detail = random(~seed)
  const levels = tiers(site)
  for (const [ti, tier] of levels.entries()) {
    const { bottom, top: lip, w: tw, d: td } = tier
    const hh = lip - bottom
    g.box(0, bottom + hh / 2, 0, tw, hh, td, wall, true, concrete)
    if (family === 'deco' && lip > base + 0.51) {
      for (const s of [-1, 1]) {
        const low = Math.max(bottom, base + 0.211)
        const extent = lip - low
        for (const end of [-1, 1]) {
          g.box(s * (tw * 0.5 - 0.166), low + extent / 2, end * td * 0.5, 0.148, extent, 0.197, '#d7c095')
          g.box(
            s * (tw * 0.5 - 0.166),
            lip - 0.091,
            end * td * 0.5,
            0.176,
            0.134,
            0.214,
            lit('#f4b959', 0.51),
          )
        }
      }
    }
    if (ti < levels.length - 1) {
      g.box(0, lip, 0, tw + 0.09, 0.105, td + 0.09, trim)
      g.plane(0, lip + 0.06, 0, tw - 0.14, td - 0.14, zinc)
    }
    for (let side = 0; side < 4; side++) {
      const sign = side < 2 ? 1 : -1
      const alongX = side % 2 === 0
      const width = alongX ? tw : td,
        depth = alongX ? td : tw
      const point = (u: number, y: number, v: number): XYZ =>
        alongX ? [sign * u, y, sign * (depth / 2 + v)] : [sign * (depth / 2 + v), y, -sign * u]
      function panel(u: number, y: number, width: number, height: number, v: number, c: Tint, low?: Tint) {
        g.face(
          point(u - width / 2, y, v),
          point(u + width / 2, y, v),
          point(u + width / 2, y + height, v),
          point(u - width / 2, y + height, v),
          c,
          low,
        )
      }
      function box(u: number, y: number, v: number, w: number, h: number, d: number, c: Tint) {
        g.box(...point(u, y, v), alongX ? w : d, h, alongX ? d : w, c, false)
      }
      const entrance = alongX && front === sign
      const cols = Math.max(
        2,
        Math.floor(width / (tower ? 0.52 : warehouse ? 0.83 : apartments ? 0.915 : 0.82)),
      )
      const stride = (width - (tower ? 0.13 : 0.32)) / cols
      const glass = mix(p.glass, '#283344', 0.52)
      const light = rng() * 0.18 + (tower ? 0.242 : 0.18)
      for (let k = tier.first; k < tier.end; k++) {
        const level = base + k * step
        const height = step * (ribbed ? 0.8 : tower ? 0.77 : warehouse ? 0.675 : 0.606)
        const strip = rng() < 0.15 && tower
        const y = level + (step - height) * 0.43
        if (tower) panel(0, level, width - 0.075, 0.04, 0.012, ribbed ? iron : zinc)
        for (let i = 0; i < cols; i++) {
          const x = stride * (i + 0.5 - cols / 2),
            paneW = stride * (tower ? 0.91 : warehouse ? 0.66 : 0.72)
          const lamp = strip || rng() < light
          const c = panes[Math.floor(rng() * panes.length)]
          const value = lamp ? (strip ? 0.4 : 0.29) + rng() ** 1.5 * 0.79 : 0
          const sky = mix(
            glass,
            side === 0 ? '#ce8681' : '#6596bd',
            (0.038 + (k / Math.max(1, tier.end)) * 0.19) * (0.65 + 0.6 * rng()),
          )
          const head = lamp ? lit(c, value * 0.71) : sky
          const foot = lamp ? lit(c, value) : shade(glass, 0.72)
          panel(x, y, paneW, height, 0.022, head, foot)
          if (!lod) {
            if (!tower || lamp || i % 3 === 1) panel(x, y, paneW, 0.035, 0.026, iron)
            if (!tower || i % 2 === 0) panel(x, y, 0.025, height, 0.029, tower ? zinc : concrete)
            if (warehouse) panel(x, y + height * 0.68, paneW, 0.041, 0.032, iron)
            if (!tower && !apartments) panel(x, y - 0.055, paneW + 0.115, 0.06, 0.028, trim)
            if (detail() < 0.24) panel(x, y + height * 0.64, paneW, height * 0.36, 0.035, shade(sky, 0.95))
          }
        }
        if (family === 'glass' && (k % 2 || !tower))
          box(0, level + 0.073, 0.086, width + 0.149, 0.093, 0.253, '#dae4de')
        if (family === 'arcade' && k % 2 === 1) box(0, level, 0.079, width + 0.046, 0.135, 0.176, trim)
        if (lod) continue
        if (apartments && alongX) {
          box(0, level + 0.06, 0.105, width - 0.14, 0.096, 0.32, trim)
          box(0, level + 0.315, 0.234, width - 0.18, 0.05, 0.032, iron)
          for (let i = 0; i <= cols; i++)
            box((i - cols / 2) * stride, level + 0.19, 0.225, 0.032, 0.27, 0.032, iron)
          if (k % 2 === 0)
            panel(stride * 0.49, level + 0.12, stride * 0.75, 0.2, 0.26, seed % 2 ? copper : '#dcaa83')
        } else if (tower && !ribbed && k % 3 === 1) box(0, level, 0.045, width, 0.095, 0.115, zinc)
        else if (k % 4 === 1 && !tower) panel(0, level - 0.058, width, 0.075, 0.019, trim)
      }
      if (ribbed || warehouse) {
        for (let i = 0; i <= cols; i += !lod ? 1 : cols) {
          const x = stride * (i - cols / 2)
          const h = lip - Math.max(bottom, base * 0.95)
          if (h > 0.1)
            box(
              x,
              lip - h / 2,
              0.038,
              warehouse ? 0.093 : 0.058,
              h,
              warehouse ? 0.079 : 0.087,
              warehouse ? concrete : trim,
            )
        }
      }
      if (ti === 0) {
        panel(0, 0.01, width, 0.134, 0.02, tar)
        const shop = entrance || ((seed + side) % 3 === 0 && !tower)
        for (const dir of [-1, 1]) {
          const cw = width / 2 - 0.62
          const cx = dir * (0.5 + cw / 2)
          const bright = shop && (dir > 0 || seed % 3 > 0)
          const lamp = seed % 3 === 1 && dir === 1 ? '#95d8cd' : '#ffb35b'
          panel(
            cx,
            0.147,
            cw,
            canopy - 0.23,
            0.034,
            bright ? lit(lamp, 0.85) : glass,
            bright ? lit('#e78b46', 0.46) : iron,
          )
          panel(cx, 0.14, 0.044, canopy - 0.2, 0.04, iron)
          if (!lod && bright) {
            panel(cx, canopy * 0.71, cw, 0.038, 0.052, iron)
            const counter = canopy * 0.316
            panel(cx, 0.135, cw, counter - 0.08, 0.057, iron)
            panel(cx, counter, cw, 0.041, 0.061, trim)
            for (let j = 0; j < 7; j++) {
              const x = cx + (j - 3) * cw * 0.124
              const color = ['#8c4630', '#343d3e', '#bb7c43', '#435355', '#a05839'][(seed + j) % 5]
              panel(x, counter + 0.035, cw * 0.098, 0.052 + detail() * 0.137, 0.06, color)
            }
            panel(cx, canopy * 0.933, cw, 0.034, 0.061, lit('#ffe7ac', 1.08))
          }
        }
        if (entrance) {
          if (site.use.purpose === 'guard') {
            for (const s of [-1, 1]) {
              box(s * 0.776, 0.318, 0.469, 0.117, 0.616, 0.144, iron)
              for (let k = 0; k < 3; k++)
                box(s * 0.776, 0.102 + k * 0.192, 0.469, 0.129, 0.092, 0.152, '#ffc254')
              box(s * 0.776, 0.663, 0.469, 0.127, 0.08, 0.144, lit(s === 1 ? '#55e2ad' : '#ed5a43', 1.28))
              box(s * 0.889, canopy + 0.082, 0.36, 0.424, 0.135, 0.134, '#38567d')
            }
          }
          g.box(0, 0.047, front * (d / 2 + 0.13), 1.42, 0.092, 0.48, '#968a79')
          box(0, canopy * 0.48, 0.039, 0.983, canopy, 0.055, iron)
          panel(0, 0.095, 0.832, canopy - 0.14, 0.073, lit('#ffda8e', 0.75), lit('#a95734', 0.46))
          panel(0, 0.095, 0.043, canopy - 0.14, 0.078, iron)
          panel(0, 0.104, 0.844, 0.06, 0.081, tar)
          for (const side of [-1, 1])
            box(side * 0.065, canopy * 0.42, 0.105, 0.027, canopy * 0.24, 0.043, '#ffda93')
          panel(0, canopy * 0.79, 0.84, 0.036, 0.082, iron)
          panel(-0.224, canopy * 0.63, 0.21, 0.114, 0.082, '#e4c684')
          for (let j = 0; j < 3; j++)
            panel(-0.224, canopy * 0.63 + 0.021 + j * 0.024, 0.143, 0.012, 0.084, '#664134')
          box(0, canopy + 0.006, 0.146, width * 0.936, 0.093, 0.42, warehouse ? '#992e22' : p.trim)
          box(0, canopy - 0.044, 0.318, width * 0.84, 0.028, 0.056, lit('#ffc573', 1.17))
          if (!lod) {
            if (family === 'arcade') arcade(g, point, width, canopy, trim)
            if (family === 'terrace' && h >= 2) awning(g, point, width, canopy, seed % 2 ? copper : '#a84e33')
            // Brackets on the outer side of the shop support a two-sided directory blade.
            const outer = front * Math.sign(site.x - site.block.x)
            const x = outer * w * 0.435
            box(x, 2.08, 0.726, 0.061, 0.263, 1.11, iron)
            box(x, 2.24, 0.655, 0.058, 0.045, 1.312, iron)
            for (const k of [0.342, 1.163]) box(x, 2.17, k, 0.027, 0.158, 0.029, iron)
            box(x, 2.209, 0.726, 0.078, 0.025, 1.07, lit('#ffce7c', 0.82))
            if (h < 2.35) box(x, 1.129, 0.101, 0.061, 2.27, 0.07, iron)
            const c = seed % 2 === 0 ? '#944733' : '#37534a'
            box(-outer * (w * 0.5 - 0.31), 0.173, 0.235, 0.38, 0.316, 0.25, c)
            box(-outer * (w * 0.5 - 0.31), 0.296, 0.27, 0.42, 0.066, 0.343, iron)
            for (let k = -1; k <= 1; k++)
              g.rock(
                ...point(-outer * (w * 0.5 - 0.31) + k * 0.118, 0.36 + 0.113 * detail(), 0.23),
                0.13,
                0.21,
                0.117,
                k % 2 ? '#5f7a4a' : '#496134',
                detail(),
              )
          }
          if (!lod && h > 2) {
            // Backboard for the street-level sign. Each face carries its own filename.
            box(0, canopy + 0.151, 0.169, width * 0.79, 0.292, 0.081, iron)
            for (const u of [-1, 1])
              box(u * (width / 2 - 0.154), canopy * 0.5, 0.05, 0.097, canopy, 0.15, concrete)
          }
        } else {
          panel(0, 0.11, 0.92, canopy - 0.14, 0.024, iron)
          if (!lod && !tower && !alongX) {
            const x = (width / 2 - 0.097) * sign
            box(x, top * 0.5, 0.07, 0.059, top, 0.06, zinc)
            for (let j = 1; j < tier.end; j += 3) box(x, base + j * step, 0.074, 0.088, 0.055, 0.087, iron)
          }
        }
      }
    }
  }
  const final = levels.at(-1)!
  const rw = final.w,
    rd = final.d
  if (mill || gable) {
    g.box(0, top, 0, w + 0.232, 0.085, d + 0.212, iron, false)
    const a = w * 0.5 + 0.14,
      b = d * 0.5 + 0.12
    if (mill) {
      const rise = roof
      for (let j = 0; j < 3; j++) {
        const x = -a + (j * w) / 3 + j * 0.092,
          r = x + w / 3 + 0.092,
          m = r - 0.25
        g.face([x, top, b], [m, top + rise, b], [m, top + rise, -b], [x, top, -b], shade(cap, 0.81))
        g.face([m, top + rise, b], [r, top, b], [r, top, -b], [m, top + rise, -b], lit('#f8b977', 0.38))
        for (const sign of [-1, 1]) {
          g.face([x, top, sign * b], [r, top, sign * b], [m, top + rise, sign * b], null, wall)
          g.face([r, top, sign * b], [x, top, sign * b], [m, top + rise, sign * b], null, wall)
        }
        g.box(m, h, 0, 0.063, 0.056, 2 * b, zinc)
      }
      if (seed % 2 === 1 && !lod) {
        g.post(a * 0.51, top, -b * 0.53, 0.175, 0.119, 1.35, '#7e4336', 7)
        g.post(a * 0.51, top + 1.29, -b * 0.53, 0.149, 0.146, 0.13, iron, 7)
      }
    } else {
      const r = a * (seed % 3 === 0 ? 0.91 : 0.54)
      g.face([-a, top, b], [a, top, b], [r, h, 0], [-r, h, 0], cap)
      g.face([a, top, -b], [-a, top, -b], [-r, h, 0], [r, h, 0], cap)
      g.face([a, top, b], [a, top, -b], [r, h, 0], null, shade(cap, 0.86))
      g.face([-a, top, -b], [-a, top, b], [-r, h, 0], null, cap)
      g.box(0, h, 0, 2 * r + 0.075, 0.092, 0.106, shade(cap, 0.74))
      if (!lod)
        for (const dir of [-1, 1])
          for (let i = 1; i <= 6; i++) {
            const k = i / 7
            g.box(0, top + k * roof, dir * b * (1 - k), 2 * (a + (r - a) * k), 0.036, 0.047, shade(cap, 0.77))
          }
      if (seed % 3 === 1) g.box(0.83, h - 0.108, -0.64, 0.25, 0.71, 0.27, brick[2])
    }
  } else {
    g.box(0, top - 0.024, 0, rw + 0.13, 0.13, rd + 0.13, trim, false)
    g.plane(0, h + 0.003, 0, rw - 0.1, rd - 0.1, tar)
    for (const s of [-1, 1]) {
      g.box((s * rw) / 2, h + 0.021, 0, 0.086, 0.16, rd + 0.09, zinc)
      g.box(0, h + 0.021, (s * rd) / 2, rw + 0.09, 0.16, 0.086, zinc)
      if (tower) {
        g.box(
          s * (rw / 2 + 0.077),
          top - 0.095,
          0,
          0.026,
          0.073,
          rd,
          lit(seed % 2 ? '#96cccb' : '#ffb05a', 0.97),
        )
        g.box(
          0,
          top - 0.095,
          s * (rd / 2 + 0.077),
          rw,
          0.073,
          0.026,
          lit(seed % 2 ? '#96cccb' : '#ffb05a', 0.97),
        )
        g.post(s * (rw / 2 - 0.08), h + 0.113, rd / 2 - 0.08, 0.064, 0.054, 0.125, lit('#ff5730', 2), 5)
      }
    }
    if (
      h > 17.6 ||
      !['office', 'counter', 'branch'].includes(site.use.purpose) ||
      seed % 4 === 1 ||
      !crown(g, family, rw, rd, h, front, p.trim)
    )
      equipment(g, site, rw, rd, !lod)
  }
  return g.geometry()
}
