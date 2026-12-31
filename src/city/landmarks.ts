import { Batch, lit, shade } from './geometry.ts'
import type { Tint, XYZ } from './geometry.ts'
import type { Site } from './layout.ts'
import { random } from './layout.ts'

const limestone = '#e7cfac',
  ivory = '#fff0ca',
  brass = '#c28b47',
  bronze = '#946037',
  copper = '#297674',
  lead = '#233e45',
  slate = '#405760',
  glass = '#254459',
  umber = '#67443d'
const light = lit('#ffce80', 1),
  strip = lit('#ffb951', 0.69)
const signs = [-1, 1]
const tau = Math.PI * 2

/** Distances are relative to the main structure, whose storeys still follow the file's line count. */
export function silhouette(s: Site) {
  const extra = {
    hall: 6.22,
    station: 1.85,
    clinic: 1.65,
    works: 3.8,
    radio: 8.4,
    post: 2.13,
    registry: 1.19,
    forum: 1.38,
    market: 1.72,
    bureau: 1.49,
    records: 1.2,
  }
  return (
    s.height +
    (s.use.landmark
      ? extra[s.use.landmark]
      : s.use.purpose === 'lab'
        ? 1.12
        : s.use.purpose === 'contract'
          ? 0.89
          : 0.36)
  )
}

export function plaque(s: Site) {
  const hall = s.use.landmark === 'hall'
  return {
    y: hall
      ? Math.min(3.85, Math.max(1.75, s.height - 0.4))
      : Math.min(1.89, Math.max(1.36, s.height * 0.63)),
    w: (hall ? 3.34 : 3.08) * (s.compact ? s.w / (hall ? 8.56 : 7.82) : 1),
    z: s.d / 2 + (hall ? 1.03 : 0.65) * (s.compact ? s.d / 4.7 : 1),
  }
}

function hip(
  g: Batch,
  x: number,
  y: number,
  z: number,
  w: number,
  d: number,
  rise: number,
  roof: Tint,
  ridge = 0.66,
) {
  const a = w / 2,
    b = d / 2,
    r = ridge * a
  g.face([x - a, y, z + b], [x + a, y, z + b], [x + r, y + rise, z], [x - r, y + rise, z], roof)
  g.face([x + a, y, z - b], [x - a, y, z - b], [x - r, y + rise, z], [x + r, y + rise, z], roof)
  g.face([x + a, y, z + b], [x + a, y, z - b], [x + r, y + rise, z], null, shade(roof, 0.82))
  g.face([x - a, y, z - b], [x - a, y, z + b], [x - r, y + rise, z], null, shade(roof, 0.82))
  g.box(x, y + rise, z, 2 * r + 0.09, 0.078, 0.11, lead)
}

// A turned copper roof, finished with standing seams.
function dome(g: Batch, x: number, y: number, z: number, r: number, h: number, metal: Tint, seams: boolean) {
  const steps = [
    [0, 1],
    [0.12, 0.91],
    [0.34, 0.87],
    [0.51, 0.79],
    [0.72, 0.63],
    [0.91, 0.34],
    [1, 0.14],
  ]
  const at = (i: number, a: number): XYZ => [
    x + (r * steps[i][1] + 0.01) * Math.sin(a),
    y + h * steps[i][0],
    z + (r * steps[i][1] + 0.01) * Math.cos(a),
  ]
  for (let i = 1; i < steps.length; i++) {
    g.post(
      x,
      y + steps[i - 1][0] * h,
      z,
      steps[i - 1][1] * r,
      steps[i][1] * r,
      (steps[i][0] - steps[i - 1][0]) * h,
      metal,
      16,
    )
    if (seams)
      for (let k = 0; k < 16; k++)
        g.beam(at(i - 1, (k * tau) / 16), at(i, (k * tau) / 16), 0.021, shade(metal, 1.72), 4)
  }
}

function clock(g: Batch, y: number, z: number, minutes: number, detail: boolean) {
  const point = (side: number, x: number, v: number, depth: number): XYZ => [
    Math.sin(side) * depth + Math.cos(side) * x,
    y + v,
    z + Math.cos(side) * depth - Math.sin(side) * x,
  ]
  for (let k = 0; k < 4; k++) {
    const p = (x: number, v: number, d: number) => point((k * tau) / 4, x, v, d)
    const radial = (a: number, r: number, d: number) => p(Math.sin(a) * r, Math.cos(a) * r, d)
    for (const [r, d, c] of [
      [0.878, 1.092, lead],
      [0.806, 1.106, brass],
      [0.735, 1.12, lit('#ffe3a3', 0.93)],
    ] as const) {
      for (let i = 0; i < 32; i++)
        g.face(p(0, 0, d), radial((tau * (i + 1)) / 32, r, d), radial((tau * i) / 32, r, d), null, c)
    }
    for (let i = 0; i < 12; i++) {
      const a = (i * tau) / 12
      g.beam(
        radial(a, i % 3 === 0 ? 0.495 : 0.565, 1.135),
        radial(a, 0.675, 1.135),
        i % 3 === 0 ? 0.046 : 0.031,
        lead,
        4,
      )
    }
    if (detail)
      for (let i = 0; i < 60; i++)
        if (i % 5)
          g.beam(radial((i * tau) / 60, 0.655, 1.134), radial((i * tau) / 60, 0.689, 1.134), 0.008, bronze, 3)
    for (const [angle, len, width] of [
      [(minutes * tau) / 720, 0.414, 0.064],
      [(minutes * tau) / 60, 0.605, 0.042],
    ]) {
      g.beam(radial(angle, -0.11, 1.159), radial(angle, len, 1.159), width, '#1d2b31', 5)
    }
    g.rock(...p(0, 0, 1.19), 0.073, 0.073, 0.073, bronze)
  }
}

function belfry(g: Batch, s: Site, lod: number) {
  const y = s.height + 0.48,
    z = 1.36
  g.box(0, y + 0.65, z, 2.13, 3.234, 2.13, limestone)
  g.box(0, y - 0.109, z, 2.27, 0.643, 2.27, limestone)
  for (const [dy, w, h, c] of [
    [0.37, 2.55, 0.23, ivory],
    [0.53, 2.38, 0.096, brass],
    [2.3, 2.31, 0.15, brass],
    [2.43, 2.57, 0.16, ivory],
    [2.55, 2.7, 0.095, lead],
  ] as const)
    g.box(0, y + dy, z, w, h, w, c, false)
  for (const u of signs)
    for (const v of signs) {
      g.box(u * 1.012, y + 1.37, z + v * 1.012, 0.19, 1.92, 0.19, ivory)
      g.post(u * 1.09, y + 2.6, z + v * 1.09, 0.088, 0.06, 0.29, limestone, 6)
      g.rock(u * 1.09, y + 2.95, z + v * 1.09, 0.093, 0.11, 0.093, brass)
    }
  // The four dials are driven by the selected Git commit (same UTC as the timeline).
  clock(g, y + 1.394, z, s.clock ?? 0, lod === 0)
  g.post(0, y + 2.6, z, 1.19, 1.06, 0.19, copper, 16)
  g.post(0, y + 2.79, z, 0.963, 0.963, 0.5, lit('#ffc76d', 0.7), 16)
  for (let i = 0; i < 16; i++)
    g.post(
      Math.sin((i * tau) / 16) * 0.97,
      y + 2.77,
      z + Math.cos((i * tau) / 16) * 0.97,
      0.096,
      0.074,
      0.58,
      ivory,
      6,
    )
  g.post(0, y + 3.29, z, 1.09, 1.18, 0.16, brass, 16)
  dome(g, 0, y + 3.45, z, 1.24, 1.32, copper, lod < 2)
  g.post(0, y + 4.77, z, 0.23, 0.188, 0.19, brass, 12)
  g.post(0, y + 4.94, z, 0.102, 0.02, 0.804, brass, 8)
  g.rock(0, y + 5.15, z, 0.13, 0.14, 0.13, lit('#f9b737', 0.64))
}

function porch(g: Batch, s: Site) {
  const { y, w, z } = plaque(s)
  const hall = s.use.landmark === 'hall',
    edge = s.d / 2
  const foot = hall ? 0.31 : 0.125,
    top = hall ? Math.min(2.06, y - 0.26) : y - 0.225
  const paint = hall ? lead : s.use.landmark === 'works' ? '#742d21' : '#194a50'
  // A clear line along x=0 connects the road to a real set of doors.
  for (let i = 0; i < (hall ? 5 : 2); i++) {
    const h = (foot * (i + 1)) / (hall ? 5 : 2)
    g.box(
      0,
      h / 2,
      edge + 0.72 - i * 0.062,
      (hall ? 5.12 : 3.68) - 0.098 * i,
      h,
      1.78 - 0.166 * i,
      i % 2 ? limestone : '#bead92',
    )
  }
  g.box(0, (foot + top) / 2, edge + 0.092, 1.63, top - foot, 0.184, lead)
  for (const j of signs) {
    g.box(j * 0.348, (foot + top) / 2, edge + 0.19, 0.607, top - foot - 0.156, 0.044, lit('#df934b', 0.44))
    g.box(j * 0.348, foot + 0.165, edge + 0.22, 0.584, 0.284, 0.061, umber)
    g.box(j * 0.143, foot + 0.52, edge + 0.258, 0.031, 0.27, 0.041, ivory)
    g.box(j * 0.348, top - 0.31, edge + 0.226, 0.624, 0.044, 0.036, lead)
    g.box(j * 0.925, (foot + top) / 2, edge + 0.13, 0.16, top - foot + 0.09, 0.26, hall ? limestone : slate)
  }
  if (hall) {
    for (const i of signs)
      for (const x of [0.98, 1.55, 2.12]) {
        g.box(x * i, 0.474, edge + 0.648, 0.368, 0.336, 0.38, limestone)
        g.post(x * i, 0.63, edge + 0.648, 0.19, 0.166, 0.153, ivory, 10)
        g.post(
          x * i,
          0.78,
          edge + 0.648,
          0.135,
          0.106,
          y - 1.18,
          lit(ivory, 0.153),
          10,
          shade(limestone, 0.84),
        )
        g.post(x * i, y - 0.407, edge + 0.648, 0.143, 0.19, 0.187, limestone, 10)
        g.box(x * i, y - 0.252, edge + 0.648, 0.37, 0.09, 0.378, ivory)
      }
    if (y > 3.13) {
      // A fanlight over the double doors.
      const pivot: XYZ = [0, top + 0.054, edge + 0.159]
      const pt = (a: number): XYZ => [0.85 * Math.cos(a), top + 0.054 + 0.85 * Math.sin(a), edge + 0.16]
      for (let k = 0; k < 16; k++) {
        const a = pt((k * Math.PI) / 16),
          b = pt(((k + 1) * Math.PI) / 16)
        g.face(pivot, a, b, null, lit('#ffb970', 0.682))
        g.beam(a, b, 0.049, lead, 5)
        if (k % 2 === 0) g.beam(pivot, a, 0.025, lead, 4)
      }
      g.box(0, top + 0.034, edge + 0.174, 1.842, 0.084, 0.108, lead)
    }
    g.box(0, y, edge + 0.414, 4.86, 0.483, 1.13, lit(limestone, 0.086), false)
    g.box(0, y - 0.229, edge + 0.468, 5.02, 0.074, 1.16, ivory, false)
    g.box(0, y + 0.247, edge + 0.453, 5.13, 0.099, 1.196, lit(ivory, 0.12), false)
    const a: XYZ = [-2.53, y + 0.29, z],
      b: XYZ = [2.53, y + 0.29, z],
      c: XYZ = [0, y + 1.085, z]
    g.face(a, b, c, null, limestone)
    g.face(c, b, a, null, limestone)
    for (const e of [a, b]) {
      const q: XYZ = [e[0], e[1], edge - 0.26],
        r: XYZ = [0, c[1], edge - 0.26]
      if (e[0] < 0) g.face(e, c, r, q, copper)
      else g.face(c, e, q, r, copper)
      g.beam(e, c, 0.1, ivory, 5)
    }
    g.rock(0, y + 0.566, z + 0.05, 0.249, 0.249, 0.081, bronze)
    g.rock(0, y + 0.566, z + 0.11, 0.159, 0.159, 0.053, lit('#ffca60', 0.54))
    for (const i of signs) {
      g.box(i * 1.036, 1.47, edge + 0.863, 0.064, 0.249, 0.054, light)
      for (let n = 0; n < 5; n++)
        g.box(i * (0.36 + n * 0.211), y + 0.56 - 0.028 * n, z + 0.043, 0.128, 0.099, 0.054, ivory)
    }
  } else {
    g.box(0, y - 0.045, edge + 0.204, w + 0.51, 0.185, 0.77, lead, false)
    g.box(0, y - 0.168, edge + 0.449, w + 0.4, 0.04, 0.095, strip, false)
    for (const j of signs) g.post(j * 1.46, 0, edge + 0.502, 0.061, 0.051, y - 0.124, lead, 6)
  }
  g.box(0, y, z - 0.028, w + 0.116, 0.481, 0.082, brass, false)
  g.box(0, y, z + 0.013, w + 0.058, 0.437, 0.035, paint, false)
}

const finishes = {
  hall: [limestone, copper],
  station: ['#cda079', '#28637a'],
  works: ['#af563a', '#6f3930'],
  clinic: ['#f1eddd', '#268776'],
  forum: ['#dea27a', '#ad4834'],
  registry: ['#a7b9b8', '#2a5c76'],
  post: ['#c7794d', '#265f54'],
  radio: ['#c2ad92', '#884739'],
  market: ['#c9ad7b', '#3a6c62'],
  bureau: ['#c5c3a1', '#415957'],
  records: ['#b39475', '#623e41'],
} as const

/** All four elevations have windows, including the back seen from the opposite bank. */
function facade(g: Batch, s: Site, lod: number, storeys: number) {
  const { w, d, height: h } = s,
    kind = s.use.landmark!,
    rng = random(s.seed)
  const [wall, trim] = finishes[kind]
  const hall = kind === 'hall',
    works = kind === 'works',
    modern = kind === 'registry' || kind === 'clinic' || kind === 'station'
  const top = h - 0.14,
    step = top / storeys
  g.plane(0, 0.004, 0, w + 0.42, d + 0.36, '#63584c')
  g.box(0, top / 2, 0, w, top, d, hall ? lit(wall, 0.109) : wall, true, shade(wall, 0.74))
  g.box(0, 0.149, 0, w + 0.103, 0.297, d + 0.103, shade(wall, 0.56))
  g.box(0, top - 0.04, 0, w + 0.25, 0.13, d + 0.24, trim, false)
  g.box(0, h - 0.067, 0, w + 0.36, 0.13, d + 0.36, hall ? ivory : wall, false)
  g.plane(0, h + 0.007, 0, w - 0.11, d - 0.11, slate)
  for (let k = 0; k < storeys; k++) {
    const y = (k + 0.56) * step,
      wh = step * (works ? 0.61 : 0.535)
    if (k)
      g.box(0, k * step, 0, w + 0.1, modern ? 0.124 : 0.072, d + 0.097, modern ? trim : shade(wall, 0.81))
    for (const front of signs)
      for (const xAxis of [true, false]) {
        const len = xAxis ? w : d,
          depth = (xAxis ? d : w) / 2
        const count = xAxis ? (works ? 7 : 10) : 5
        const box = (u: number, yy: number, out: number, a: number, b: number, c: number, col: Tint) =>
          g.box(
            xAxis ? u : front * (depth + out),
            yy,
            xAxis ? front * (depth + out) : u,
            xAxis ? a : c,
            b,
            xAxis ? c : a,
            col,
          )
        for (let i = 0; i < count; i++) {
          const pitch = (len - 0.48) / count,
            x = (i - (count - 1) * 0.5) * pitch,
            ww = pitch * (modern ? 0.94 : works ? 0.78 : 0.55)
          if (xAxis && front > 0 && Math.abs(x) < (hall ? 2.44 : 1.64) && (hall || k === 0)) continue
          const warm = rng() > 0.42
          const pane = warm ? lit(rng() > 0.45 ? '#ffc175' : '#ffda89', 0.54 + rng() * 0.54) : glass
          box(x, y, 0.018, ww + 0.08, wh + 0.108, 0.044, lead)
          box(x, y, 0.048, ww, wh, 0.023, pane)
          if (lod < 2) {
            box(x, y, 0.069, 0.036, wh + 0.05, 0.021, lead)
            if (hall || works || !lod) box(x, y + 0.127 * step, 0.072, ww, 0.04, 0.026, lead)
            if (!modern)
              box(x, y - wh * 0.5 - 0.062, 0.063, ww + 0.209, 0.08, 0.154, hall ? ivory : limestone)
            if (hall && k === storeys - 1) box(x, y + wh * 0.5 + 0.064, 0.061, ww + 0.17, 0.083, 0.133, ivory)
          }
        }
        for (const side of signs)
          box(side * (len * 0.5 - 0.117), top * 0.5, 0.057, 0.218, top, 0.124, hall ? ivory : trim)
      }
  }
  if (hall) {
    for (const j of signs) {
      g.box(j * 3.15, 0.32, d / 2 + 0.166, 1.6, 0.082, 0.351, strip)
      for (const i of [-1, 0, 1])
        g.box(j * (3.27 + 0.797 * i), top / 2, d / 2 + 0.083, 0.144, top, 0.18, limestone)
    }
    hip(g, 0, h, 0, w + 0.38, d + 0.42, 0.827, copper, 0.71)
    for (const j of signs)
      for (const side of signs) {
        const x = j * 3.64,
          z = side * 1.57
        g.box(x, h + 0.347, z, 0.36, 0.76, 0.389, limestone)
        g.box(x, h + 0.768, z, 0.461, 0.101, 0.483, ivory)
      }
    belfry(g, s, lod)
  }
}

function concourse(g: Batch, s: Site) {
  const { height: h, d } = s
  const radius = 3.49,
    front = d / 2 + 0.18
  const p = (t: number, z: number): XYZ => [Math.cos(t) * radius, h + 0.018 + 1.78 * Math.sin(t), z]
  for (let i = 0; i < 20; i++) {
    const a = (i * Math.PI) / 20,
      b = ((i + 1) * Math.PI) / 20
    const panel = i > 5 && i < 14 ? lit('#71b7bb', 0.34) : i % 2 ? '#3d7478' : '#38686c'
    g.face(p(b, front), p(a, front), p(a, -front), p(b, -front), panel)
    for (const j of signs) {
      const a0 = p(a, j * front),
        a1 = p(b, j * front)
      const origin: XYZ = [0, h, j * front]
      if (j === 1) g.face(origin, a0, a1, null, lit('#ffc973', 0.7))
      else g.face(origin, a1, a0, null, glass)
      if (i % 2 === 0) g.beam(origin, a0, 0.04, lead)
      for (let k = 0; k <= 3; k++)
        g.beam(
          p(a, (k * j * front) / 3),
          p(b, (k * j * front) / 3),
          k === 3 ? 0.095 : 0.047,
          k === 3 ? limestone : lead,
        )
    }
  }
  for (const side of signs) {
    g.box(side * 3.54, h + 0.07, 0, 0.47, 0.211, d + 0.66, limestone)
    g.box(side * 3.54, h + 0.09, front + 0.118, 0.23, 0.122, 0.086, light)
    g.box(side * 3.54, h * 0.5, front - 0.066, 0.317, h, 0.374, limestone)
  }
  g.box(0, h - 0.122, front, 7.22, 0.147, 0.18, strip, false)
  // Passenger concourse and the roof over the platform.
  g.box(0, 1.29, front + 0.406, 7.72, 0.11, 1.368, '#427478', false)
  g.box(0, 1.244, front + 1.09, 7.72, 0.063, 0.065, strip, false)
  for (const x of [-3.55, -2.3, 2.3, 3.55]) {
    g.post(x, 0, front + 0.96, 0.082, 0.06, 1.23, lead)
    g.beam([x, 0.86, front + 0.96], [x, 1.236, front + 0.25], 0.04, lead)
  }
}

function radio(g: Batch, s: Site) {
  const y = s.height
  const widths = [1.27, 0.96, 0.62, 0.43, 0.29, 0.19, 0.118],
    levels = [0.02, 1.43, 2.71, 3.96, 5.11, 6.07, 6.92]
  const p = (a: number, b: number, k: number): XYZ => [a * widths[k], y + levels[k], b * widths[k]]
  for (let i = 0; i < 6; i++) {
    const col = i % 2 ? '#f4e3c0' : '#dd4529'
    for (const a of signs)
      for (const b of signs) {
        g.beam(p(a, b, i), p(a, b, i + 1), 0.111 - i * 0.012, col, 5)
        g.beam(p(a, b, i), p(a, -b, i + 1), 0.037, col, 4)
        g.beam(p(a, b, i), p(-a, b, i + 1), 0.037, col, 4)
      }
    const w = 2 * widths[i]
    g.box(0, y + levels[i] + 0.068, 0, w + 0.23, 0.132, w + 0.23, i === 2 || i === 4 ? strip : col, false)
  }
  g.post(0, y + 6.83, 0, 0.084, 0.032, 1.52, ivory, 6)
  for (let k = 0; k < 4; k++) g.post(0, y + 6.99 + k * 0.357, 0, 0.13, 0.103, 0.15, '#cf3d2a', 6)
  g.rock(0, y + 8.352, 0, 0.108, 0.113, 0.108, lit('#ff360a', 2.9))
  for (const j of signs) {
    g.post(2.76 * j, y, 0, 0.068, 0.068, 0.64, lead, 6)
    g.post(2.76 * j, y + 0.49, 0, 0.096, 0.76, 0.45, limestone, 12)
    g.beam([2.76 * j, y + 0.9, 0], [2.76 * j, y + 1.46, 0], 0.045, lead)
  }
}

function factory(g: Batch, s: Site) {
  const { height: h, d, w } = s
  for (let i = 0; i < 4; i++) {
    const x = -w / 2 + (i * w) / 4,
      b = d / 2 + 0.06,
      m = x + w / 4 - 0.254,
      r = x + w / 4
    g.face([x, h, b], [m, h + 0.92, b], [m, h + 0.92, -b], [x, h, -b], '#873d32')
    g.face([m, h + 0.92, b], [r, h, b], [r, h, -b], [m, h + 0.92, -b], lit('#ffbd77', 0.73))
    g.face([x, h, b], [r, h, b], [m, h + 0.92, b], null, '#bf643b')
    g.face([r, h, -b], [x, h, -b], [m, h + 0.92, -b], null, '#bf643b')
    g.box(m, h + 0.92, 0, 0.108, 0.077, d + 0.23, slate)
    for (let k = -2; k <= 2; k++) g.beam([m, h + 0.92, k], [r, h, k], 0.032, lead)
  }
  for (const j of signs) {
    const x = 2.62 * j
    g.box(x, 0.864, d / 2 + 0.142, 1.72, 1.74, 0.269, umber)
    for (let i = 0; i < 11; i++) g.box(x, 0.086 + i * 0.14, d / 2 + 0.29, 1.5, 0.122, 0.075, '#78818a')
    g.box(x, 1.682, d / 2 + 0.31, 1.89, 0.136, 0.28, brass)
    const height = j > 0 ? 3.74 : 2.75
    g.post(x, h, -1.49, 0.427, 0.265, height, '#b14b33', 12)
    for (let k = 0; k < 3; k++)
      g.post(x, h + height - 0.36 - k * 0.614, -1.49, 0.298 + k * 0.027, 0.287 + k * 0.027, 0.227, ivory, 12)
    g.post(x, h + height - 0.072, -1.49, 0.347, 0.336, 0.136, lead, 12)
  }
}

function postOffice(g: Batch, s: Site) {
  const h = s.height,
    z = s.d / 2
  hip(g, 0, h, 0, s.w + 0.44, s.d + 0.48, 0.974, '#2d6659')
  for (const j of signs) {
    g.box(j * 3.08, h + 0.35, 0, 1.34, 0.75, 2.24, limestone)
    hip(g, j * 3.08, h + 0.72, 0, 1.68, 2.48, 0.963, copper, 0.09)
    g.post(j * 3.08, h + 1.65, 0, 0.056, 0.024, 0.475, brass)
    g.box(j * 2.246, h * 0.5, z + 0.146, 0.212, h, 0.297, limestone)
  }
  // A folded envelope, visible from both the plaza and the map.
  g.box(0, h + 0.268, z - 0.18, 2.194, 1.511, 0.39, '#225645', false)
  g.box(0, h + 0.311, z + 0.04, 1.787, 1.031, 0.092, light)
  for (const j of signs) {
    g.beam([0, h + 0.196, z + 0.117], [j * 0.896, h + 0.818, z + 0.117], 0.05, lead)
    g.beam([j * 0.184, h + 0.282, z + 0.117], [j * 0.896, h - 0.199, z + 0.117], 0.045, lead)
  }
}

function clinic(g: Batch, s: Site) {
  const h = s.height
  const mint = lit('#55e2b2', 0.68)
  g.box(0, h + 0.459, -0.06, 3.15, 0.93, 2.67, '#d5dac9')
  g.box(0, h + 0.981, -0.06, 3.361, 0.148, 2.74, '#1c8077')
  for (const j of signs) {
    const z = j * (s.d / 2 + 0.078)
    g.box(0, h + 0.145, z, 1.869, 1.911, 0.214, '#16685d', false)
    for (const d of [true, false])
      g.box(0, h + 0.154, z + j * 0.136, d ? 0.451 : 1.33, d ? 1.33 : 0.451, 0.1, mint)
    g.box(j * (s.w / 2 + 0.049), h - 0.48, 0, 0.071, 0.764, 0.274, mint)
    g.box(j * (s.w / 2 + 0.053), h - 0.48, 0, 0.071, 0.238, 0.857, mint)
    const x = 2.73 * j
    g.post(x, h + 0.02, 0, 0.85, 0.85, 0.154, '#347c72', 16)
    for (const xx of signs) g.plane(x + xx * 0.25, h + 0.18, 0, 0.17, 0.96, ivory)
    g.plane(x, h + 0.183, 0, 0.5, 0.154, ivory)
  }
}

function assembly(g: Batch, s: Site) {
  const { d, w, height: h } = s
  if (s.use.landmark === 'forum') {
    for (let i = 0; i < 4; i++)
      g.post(
        0,
        h + i * 0.212,
        0,
        2.231 - i * 0.226,
        2.19 - i * 0.226,
        0.23,
        i % 2 ? '#a25339' : limestone,
        12,
      )
    dome(g, 0, h + 0.854, 0, 1.46, 0.51, '#b65537', true)
    for (const j of signs)
      for (const x of [1.91, 2.78, 3.64]) g.post(x * j, 0, d / 2 + 0.207, 0.159, 0.139, h, limestone, 8)
    g.box(0, h - 0.095, d / 2 + 0.224, 7.74, 0.237, 0.693, '#ab4225', false)
  } else {
    for (const j of signs)
      for (let i = 0; i < 5; i++) {
        const x = j * (w / 2 - i * 0.506)
        g.box(x, h * 0.512, d / 2 + 0.168, 0.11, h * 1.025, 0.455, i % 2 ? '#6da0ae' : '#a5b9ba')
      }
    g.box(0, h + 0.092, 0, 5.984, 0.172, d + 0.73, ivory, false)
    g.box(0, h + 0.485, -0.156, 3.55, 0.648, 3.32, lit('#6591a0', 0.33))
    for (let i = -3; i <= 3; i++) g.box(i * 0.51, h + 0.542, -0.195, 0.09, 0.707, 3.53, lead)
    g.box(0, h + 0.929, -0.156, 4.27, 0.112, 3.719, slate, false)
    for (const i of signs) g.box(i * 1.697, h * 0.5, d / 2 + 0.184, 0.082, h, 0.154, strip)
  }
}

// A trading hall with a glazed lantern and portico, an archive with north-facing
// skylights, and a smaller civic service office with a raised rooftop garden.
function exchange(g: Batch, s: Site) {
  const { height: h, w, d } = s
  hip(g, 0, h, 0, w + 0.38, d + 0.45, 0.96, copper, 0.69)
  g.box(0, h + 1, 0, 4.65, 0.64, 1.43, lit('#f2b469', 0.67))
  for (let k = -4; k <= 4; k++) g.box(k * 0.54, h + 1, 0, 0.089, 0.71, 1.58, lead)
  hip(g, 0, h + 1.29, 0, 4.99, 1.72, 0.38, '#416d69')
  for (const side of signs)
    for (const dx of [1.92, 2.72, 3.52]) {
      g.post(dx * side, 0, d / 2 + 0.53, 0.164, 0.137, h, ivory, 8)
      for (const y of [0.09, h - 0.16]) g.box(dx * side, y, d / 2 + 0.53, 0.47, 0.18, 0.47, limestone)
    }
  g.box(0, h - 0.056, d / 2 + 0.41, w, 0.29, 0.98, limestone)
  const z = d / 2 + 0.91
  g.face([-3.89, h + 0.08, z], [3.89, h + 0.08, z], [0, h + 1.2, z], null, ivory)
  for (const side of signs) g.beam([3.92 * side, h + 0.09, z], [0, h + 1.24, z], 0.11, copper)
  g.box(0, h + 0.52, z + 0.05, 0.471, 0.47, 0.09, brass)
}

function archive(g: Batch, s: Site) {
  const { height: h, w, d } = s
  for (const side of signs) {
    const x = side * (w / 2 - 0.46)
    g.box(x, h / 2, d / 2 + 0.14, 0.76, h + 0.31, 0.51, limestone)
    for (const dx of [-0.16, 0, 0.16]) g.box(x + dx, h / 2, d / 2 + 0.411, 0.066, h, 0.065, umber)
    g.box(x, h + 0.21, d / 2 + 0.13, 0.95, 0.156, 0.69, lead)
  }
  for (let k = -2; k <= 2; k++) {
    const x = k * 1.4
    g.box(x, h + 0.27, 0, 1.17, 0.54, 3.61, '#773e34')
    g.box(x, h + 0.66, 0, 0.92, 0.285, 3.28, lit('#89c0b6', 0.34))
    hip(g, x, h + 0.809, 0, 1.17, 3.56, 0.32, lead, 0.58)
    for (const z of [-1.26, 0, 1.26]) g.box(x, h + 0.72, z, 1.02, 0.38, 0.058, brass)
  }
}

function office(g: Batch, s: Site) {
  const { height: h, d } = s
  g.box(0, h + 0.36, -0.46, 5.8, 0.69, 2.71, '#57746d')
  for (let i = -4; i <= 4; i++) g.box(i * 0.608, h + 0.4, 0.921, 0.46, 0.37, 0.078, i % 3 ? glass : light)
  g.box(0, h + 0.79, -0.46, 6.15, 0.164, 2.99, lead)
  for (const side of signs) {
    g.box(side * 2.56, h / 2, d / 2 + 0.11, 1.02, h, 0.28, '#587463')
    g.box(side * 2.56, h / 2, d / 2 + 0.268, 0.096, h, 0.059, strip)
    g.box(side * 2.72, h + 0.16, 1.66, 1.74, 0.32, 0.67, '#90593f')
    for (let k = -1; k <= 1; k++)
      g.rock(side * 2.72 + k * 0.48, h + 0.462, 1.66, 0.41, 0.38, 0.438, '#548558')
  }
  g.post(0, h + 0.87, -0.37, 0.46, 0.36, 0.56, brass, 8)
}

export function civicBuilding(s: Site, lod: number, floors: number): ReturnType<Batch['geometry']> {
  // An existing ordinary building can become a package entry when a manifest
  // changes. Preserve its address, width and door direction in that case.
  if (s.compact) {
    const full = { ...s, compact: false, w: s.use.landmark === 'hall' ? 8.56 : 7.82, d: 4.7 }
    const geometry = civicBuilding(full, lod, floors)
    geometry.scale(s.w / full.w, 1, s.d / full.d)
    if (s.front < 0) geometry.rotateY(Math.PI)
    return geometry
  }
  const g = new Batch()
  facade(g, s, lod, floors)
  switch (s.use.landmark) {
    case 'market':
      exchange(g, s)
      break
    case 'records':
      archive(g, s)
      break
    case 'bureau':
      office(g, s)
      break
    case 'station':
      concourse(g, s)
      break
    case 'works':
      factory(g, s)
      break
    case 'clinic':
      clinic(g, s)
      break
    case 'post':
      postOffice(g, s)
      break
    case 'radio':
      radio(g, s)
      break
    case 'forum':
    case 'registry':
      assembly(g, s)
      break
  }
  porch(g, s)
  return g.geometry()
}
