import type { SourceFile } from '../../shared/model.ts'
import { folder } from '../../shared/model.ts'

import { directory, districtLandmark, places } from './roles.ts'
import type { Address, Landmark } from './roles.ts'

// A civic building and its forecourt occupy a whole block. Other blocks have four street addresses.
export const PITCH = 14.2
export const HALF = PITCH / 2
export const SIDEWALK = 5.25
export const LOT = 2.42
// Enamel station colours and the building materials of their streets.
export const palette = [
  { dot: '#72cbd1', wall: '#84969d', glass: '#345772', trim: '#326785', roof: '#586c79' },
  { dot: '#95cc94', wall: '#9db8a5', glass: '#35596a', trim: '#417e72', roof: '#407669' },
  { dot: '#f8a070', wall: '#cd9372', glass: '#4e5264', trim: '#a04933', roof: '#b35039' },
  { dot: '#c0ade7', wall: '#b5afbc', glass: '#4d516e', trim: '#837198', roof: '#6c678a' },
  { dot: '#f1c468', wall: '#d5ae74', glass: '#4a535f', trim: '#bf7145', roof: '#ad543a' },
  { dot: '#6ac5b5', wall: '#b6b2a2', glass: '#365666', trim: '#277676', roof: '#536a6b' },
  { dot: '#f38a81', wall: '#c78872', glass: '#4e4560', trim: '#994a41', roof: '#8d493c' },
  { dot: '#90bfff', wall: '#86919d', glass: '#2d506b', trim: '#44789a', roof: '#455171' },
  { dot: '#bbcb7b', wall: '#b4ae93', glass: '#475764', trim: '#7b804f', roof: '#626749' },
  { dot: '#f58a72', wall: '#e6c298', glass: '#40546a', trim: '#bd5540', roof: '#91443b' },
] as const
export type Palette = (typeof palette)[number]
export type Point = { x: number; z: number }
export type Block = Point & {
  i: number
  j: number
  park: boolean
  landmark?: Landmark
  canal?: boolean
  crossing?: 'arch' | 'span'
}
export type Site = Point & {
  block: Block
  front: number
  w: number
  d: number
  height: number
  seed: number
  file: SourceFile
  use: Address
  clock?: number
  style: number
}
export interface District extends Point {
  path: string
  style: number
  sites: Site[]
  top: number
}
export interface Plan {
  blocks: Map<string, Block>
  sites: Map<string, Site>
  districts: District[]
  center: Point
  span: number
  signature: string
}

export function hash(input: string) {
  let h = 2166136261
  for (let i = 0; i < input.length; i++) h = Math.imul(h ^ input.charCodeAt(i), 16777619)
  return h >>> 0
}

export function random(seed: number) {
  let a = seed
  return () => {
    a |= 0
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export const blockId = (i: number, j: number) => i + ',' + j
export const dist2 = (a: Point, b: Point) => (a.x - b.x) ** 2 + (a.z - b.z) ** 2
export const groundHeight = (lines: number) => {
  // Monotonic, with a softer slope for unusually large generated or declaration files.
  const n = Math.max(0, lines)
  return (
    1.24 +
    0.29 * Math.sqrt(Math.min(1600, n)) +
    0.0033 * Math.min(1600, n) +
    3.6 * Math.log1p(Math.max(0, n - 1600) / 1200)
  )
}
const makeBlock = (i: number, j: number, park = false): Block => ({ i, j, x: PITCH * i, z: PITCH * j, park })

type Lot = Point & { block: Block; front: number }
function lots(block: Block): Lot[] {
  return [-1, 1].flatMap((a) =>
    [-1, 1].map((b) => ({
      block,
      x: block.x + a * LOT,
      z: block.z + b * LOT,
      front: b,
    })),
  )
}

const civicLot = (block: Block): Lot => ({ block, x: block.x, z: block.z - 1.53, front: 1 })
const civicId = (use: Address) => (use.landmark === 'hall' ? 'hall' : use.landmark + '/' + use.area)

function groups(files: SourceFile[], owner = (file: SourceFile) => folder(file.path)) {
  const map = new Map<string, SourceFile[]>()
  for (const file of files) {
    const path = owner(file)
    if (!map.has(path)) map.set(path, [])
    map.get(path)!.push(file)
  }
  return [...map.entries()]
    .map(([path, entries]) => ({
      path,
      files: entries.sort((a, b) => b.lines - a.lines || a.path.localeCompare(b.path)),
      weight: Math.sqrt(entries.reduce((v, f) => v + f.lines, 0)) / 28 + entries.length,
    }))
    .sort((a, b) => b.weight - a.weight || a.path.localeCompare(b.path))
}

const neighborhoods = [
  [0, 0],
  [-0.34, -0.11],
  [-0.3, 0.38],
  [0.3, -0.42],
  [0.37, 0.25],
  [-0.31, -0.48],
  [0.46, -0.04],
  [0.01, -0.14],
  [-0.08, 0.46],
  [0.07, -0.49],
]

function lattice(n: number) {
  const w = Math.max(1, Math.ceil(Math.sqrt(n * 1.09)))
  const h = Math.ceil(n / w)
  const offset = { x: (w - 1) / 2, z: (h - 1) / 2 }
  const cells: Block[] = []
  for (let x = 0; x < w; x++) for (let z = 0; z < h; z++) cells.push(makeBlock(x, z))
  cells.sort((a, b) => dist2({ x: a.i, z: a.j }, offset) - dist2({ x: b.i, z: b.j }, offset) || b.j - a.j)
  return { cells: cells.slice(0, n), center: { x: offset.x * PITCH, z: offset.z * PITCH }, w, h }
}

function allocate(files: SourceFile[]) {
  const guide = directory(files)
  const civic = !!guide.places.length
  const use = (file: SourceFile) => guide.byPath.get(file.path)!
  const folders = groups(
    files.filter((f) => !use(f).landmark),
    (f) => (civic ? use(f).area : folder(f.path)),
  )
  const reservePark = files.length >= 25
  const separate = civic
    ? folders.length <= 64
    : folders.length > 0 && folders.length <= 20 && folders.length <= Math.ceil(files.length / 3)
  const count =
    guide.places.length +
    (separate
      ? folders.reduce((n, d) => n + Math.ceil(d.files.length / 4), 0)
      : Math.ceil((files.length - guide.places.length) / 4))
  const { cells, center, w, h } = lattice(Math.max(count + Number(reservePark), 1))
  const river = w >= 4 && h >= 3 && count < 220 ? h - (h >= 7 ? 2 : 1) : null
  const park = reservePark
    ? cells.splice(
        cells.findIndex((c) => c.j === h - 1 && c.i === Math.floor(w / 2)),
        1,
      )[0]
    : null
  if (park) park.park = true
  const styles = new Map<string, number>()
  const origins = new Map<string, Point>()
  const anchors = new Map<string, Lot>()
  const civicLots = new Map<string, Lot>()
  const point = (u: number, v: number) => ({ x: center.x + u * w * PITCH, z: center.z + v * h * PITCH })
  for (const { kind, path } of guide.places) {
    const { u, v } = places[kind]
    const aim = point(u, v)
    if (kind === 'hall') {
      // The town hall faces the central quay, with the river as an open view corridor.
      aim.x = Math.floor((w - 1) / 2) * PITCH
      aim.z = (river !== null ? river - 1 : Math.floor(h / 2)) * PITCH
    } else {
      // Present the public entrance towards the front of its district.
      aim.z += PITCH * 0.52
    }
    const nearest = cells.reduce((best, b) => (dist2(b, aim) < dist2(best, aim) ? b : best))
    cells.splice(cells.indexOf(nearest), 1)
    civicLots.set(civicId(guide.byPath.get(path)!), civicLot(nearest))
  }
  const free = cells.flatMap(lots)
  const tallest = Math.max(...files.map((f) => f.lines), 0)

  folders.forEach((group, i) => {
    let [u, v] = neighborhoods[i] || [0.44 * Math.cos(i * 2.4), 0.43 * Math.sin(i * 2.4)]
    let style = [0, 1, 2, 3, 4, 5, 4, 4, 2, 9][i] ?? i % palette.length
    if (style === 4 && i >= 6) {
      u = i === 6 ? 0.36 : 0.45
      v = i === 6 ? 0.19 : 0.38
    }
    if (i && tallest > 950 && group.files[0].lines === tallest) {
      u = -0.01
      v = -0.14
      style = 7
    }
    if (civic) {
      const landmark = districtLandmark(group.path)
      if (landmark) ({ u, v, style } = places[landmark])
      else if (group.path === 'pkg') {
        u = 0
        v = 1.23
        style = 5
      }
    }
    // An offshore pull puts shared infrastructure on the opposite bank first.
    const origin = point(u, v)
    origins.set(group.path, origin)
    for (const file of group.files) {
      origins.set(folder(file.path), origin)
      styles.set(folder(file.path), style)
    }
  })
  // Assign one block per district per round, so the centre cannot swallow the smaller districts.
  if (separate) {
    const batches = folders.map(() => [] as Lot[])
    for (let pass = 0; cells.length; pass++) {
      for (const [i, group] of folders.entries()) {
        if (pass * 4 >= group.files.length) continue
        const origin = origins.get(group.path)!
        let near = 0
        for (let k = 1; k < cells.length; k++)
          if (dist2(cells[k], origin) < dist2(cells[near], origin)) near = k
        batches[i].push(...lots(cells.splice(near, 1)[0]))
        if (!cells.length) break
      }
    }
    // A local swap pass brings the last unassigned edge blocks back to their own neighborhoods.
    // It is bounded to a handful of rounds, and is skipped for very large layouts.
    if (count < 160)
      for (let pass = 0; pass < 5; pass++) {
        let swapped = false
        for (let i = 0; i < batches.length; i++)
          for (let j = i + 1; j < batches.length; j++) {
            const left = batches[i],
              right = batches[j]
            const a = origins.get(folders[i].path)!,
              b = origins.get(folders[j].path)!
            for (let k = 0; k < left.length; k += 4)
              for (let m = 0; m < right.length; m += 4) {
                const x = left[k].block,
                  y = right[m].block
                if (dist2(x, b) + dist2(y, a) + 0.01 < dist2(x, a) + dist2(y, b)) {
                  for (let n = 0; n < 4; n++) [left[k + n], right[m + n]] = [right[m + n], left[k + n]]
                  swapped = true
                }
              }
          }
        if (!swapped) break
      }
    // Keep the skyline behind the public entrances. A wide street or the
    // river already provides clearance, so only the next land row needs a setback.
    const forecourts = new Set(
      [...civicLots.values()]
        .filter((l) => l.block.j + 1 !== river)
        .map((l) => blockId(l.block.i, l.block.j + 1)),
    )
    const lowRise = (lot: Lot) => forecourts.has(blockId(lot.block.i, lot.block.j))
    folders.forEach((group, i) => {
      const origin = origins.get(group.path)!
      const batch = batches[i].sort(
        (a, b) => dist2(a, origin) * 0.36 + dist2(a, center) - (dist2(b, origin) * 0.36 + dist2(b, center)),
      )
      if (civic) {
        // Keep each subdirectory together within its service. Test files get
        // the closest free address to their implementation.
        batch.sort((a, b) => Number(lowRise(a)) - Number(lowRise(b)))
        for (const street of groups(group.files).sort((a, b) => b.files[0].lines - a.files[0].lines)) {
          const start = batch[0]
          for (const file of street.files.sort(
            (a, b) => Number(a.path.endsWith('_test.go')) - Number(b.path.endsWith('_test.go')),
          )) {
            const neighbor = anchors.get(file.path.replace(/_test\.go$/, '.go')) ?? start
            const setback = file.lines > 135 ? PITCH * PITCH * 24 : 0
            const cost = (l: Lot) => dist2(l, neighbor) + (setback && lowRise(l) ? setback : 0)
            let k = 0
            for (let n = 1; n < batch.length; n++) if (cost(batch[n]) < cost(batch[k])) k = n
            anchors.set(file.path, batch.splice(k, 1)[0])
          }
        }
      } else
        group.files.forEach((file, j) =>
          anchors.set(file.path, batch[Math.floor((j * batch.length) / group.files.length)]),
        )
    })
  } else {
    for (const group of folders) {
      const origin = origins.get(group.path)!
      for (const file of group.files) {
        let near = 0
        for (let k = 1; k < free.length; k++) if (dist2(free[k], origin) < dist2(free[near], origin)) near = k
        anchors.set(file.path, free.splice(near, 1)[0])
      }
    }
  }
  return { anchors, civicLots, origins, styles, park, center, w, h, river }
}

function joinIslands(blocks: Map<string, Block>) {
  // Fill gaps with parks. Scrubbing backwards never leaves an inaccessible floating lot.
  const rows = new Map<number, number[]>()
  for (const b of blocks.values()) {
    if (!rows.has(b.j)) rows.set(b.j, [])
    rows.get(b.j)!.push(b.i)
  }
  let prev: { lo: number; hi: number; j: number } | undefined
  function add(i: number, j: number) {
    if (!blocks.has(blockId(i, j))) blocks.set(blockId(i, j), makeBlock(i, j, true))
  }
  for (const j of [...rows.keys()].sort((a, b) => a - b)) {
    const row = rows.get(j)!
    const lo = Math.min(...row),
      hi = Math.max(...row)
    for (let i = lo; i <= hi; i++) add(i, j)
    if (prev) {
      const bridge = Math.min(prev.hi, Math.max(prev.lo, Math.floor((lo + hi) / 2)))
      for (let k = prev.j + 1; k < j; k++) add(bridge, k)
      for (let i = Math.min(bridge, lo); i <= Math.max(bridge, hi); i++) add(i, j)
    }
    prev = { lo, hi, j }
  }
}

/** Both banks share junctions. Bridges are on the west edge of the marked water cells.
 * Keeping these spans in the plan makes pedestrians and the pathfinder agree. */
function cutCanal(blocks: Map<string, Block>, j: number) {
  const north: number[] = [],
    south: number[] = [],
    joins: number[] = []
  for (const b of blocks.values()) {
    if (b.j === j - 1) north.push(b.i)
    if (b.j === j + 1) south.push(b.i)
    if (b.j === j) joins.push(b.i)
  }
  if (!north.length || !south.length) return
  const left = Math.max(Math.min(...north), Math.min(...south))
  const right = Math.min(Math.max(...north), Math.max(...south))
  // At a sparse revision a single strip of reclaimed land can be the only viable crossing.
  if (left > right) return
  const low = Math.min(...joins, left),
    high = Math.max(...joins, right)
  const main = left + Math.floor((right - left + 1) / 2)
  for (let i = low; i <= high; i++) {
    const cell = makeBlock(i, j)
    cell.canal = true
    if (i === main) cell.crossing = 'arch'
    else if (
      i >= left &&
      i <= right &&
      (Math.abs(i - main) % 3 === 0 || (Math.abs(i - main) >= 2 && (i === left || i === right)))
    )
      cell.crossing = 'span'
    blocks.set(blockId(i, j), cell)
  }
}

export const bridgeHalfWidth = (crossing: Block['crossing']) =>
  crossing === 'arch' ? 1.48 : crossing === 'span' ? 1.22 : 0

export function onLand(plan: Plan, x: number, z: number) {
  const i = Math.round(x / PITCH),
    j = Math.round(z / PITCH)
  const cell = plan.blocks.get(blockId(i, j))
  if (cell && !cell.canal) return true
  // Allow the quay footpath and the full length of each crossing up to its railings.
  for (let u = i - 1; u <= i + 1; u++)
    for (let v = j - 1; v <= j + 1; v++) {
      const b = plan.blocks.get(blockId(u, v))
      if (b && !b.canal && Math.abs(b.x - x) < HALF + 0.56 && Math.abs(b.z - z) < HALF + 0.56) return true
      if (
        b?.crossing &&
        Math.abs(x - b.x + HALF) < bridgeHalfWidth(b.crossing) - 0.16 &&
        Math.abs(z - b.z) <= HALF
      )
        return true
    }
  return false
}

/** Addresses are anchored to the opening revision. A seek is independent of the playback path. */
export class Atlas {
  private baseline: ReturnType<typeof allocate>
  constructor(files: SourceFile[]) {
    this.baseline = allocate(files)
  }

  build(files: SourceFile[], seconds = 0): Plan {
    const { anchors, civicLots, park, center, styles, origins, w, h, river } = this.baseline
    const guide = directory(files)
    const reserved = new Set<string>()
    const blocks = new Map<string, Block>()
    const sites = new Map<string, Site>()
    const districts = new Map<string, District>()
    const occupied = new Set<string>()
    const address = (p: Point) => p.x + '/' + p.z
    const shifted = (b: Block) => (river !== null && b.j >= river ? makeBlock(b.i, b.j + 1, b.park) : b)
    const place = (file: SourceFile, lot: Lot) => {
      occupied.add(address(lot))
      const use = guide.byPath.get(file.path)!
      const { landmark } = use
      const block = landmark ? { ...shifted(lot.block), landmark } : shifted(lot.block)
      if (landmark) reserved.add(blockId(lot.block.i, lot.block.j))
      const path = folder(file.path)
      const style = landmark ? places[landmark].style : (styles.get(path) ?? hash(path) % palette.length)
      const seed = hash(file.path)
      const rng = random(seed)
      const height = groundHeight(file.lines)
      const width = height > 11 ? 3.78 : height > 5 ? 3.38 : 3.05
      const site = {
        ...lot,
        block,
        z: landmark ? block.z - 1.53 : block.z + lot.front * LOT,
        use,
        clock: landmark === 'hall' ? Math.floor(seconds / 60) % 720 : undefined,
        height,
        seed,
        file,
        style,
        w: landmark ? (landmark === 'hall' ? 8.56 : 7.82) : width + (rng() - 0.5) * 0.55,
        d: landmark ? 4.7 : width + (rng() - 0.5) * 0.58,
      }
      sites.set(file.path, site)
      blocks.set(blockId(block.i, block.j), block)
      if (!districts.has(path)) districts.set(path, { path, x: 0, z: 0, style, top: 0, sites: [] })
      const district = districts.get(path)!
      district.sites.push(site)
      district.x += lot.x
      district.z += site.z
      district.top = Math.max(district.top, height)
    }
    const extra = files.filter((file) => {
      const use = guide.byPath.get(file.path)!
      const lot = use.landmark ? civicLots.get(civicId(use)) : anchors.get(file.path)
      if (lot) place(file, lot)
      return !lot
    })
    const hasPark = park && files.length >= 25
    if (hasPark) {
      const b = shifted(park)
      blocks.set(blockId(b.i, b.j), b)
    }
    if (extra.length) {
      const spare: Lot[] = []
      const unplaced = extra.filter((f) => guide.byPath.get(f.path)!.landmark)
      const ordinary = extra.filter((f) => !guide.byPath.get(f.path)!.landmark)
      const empty: Block[] = []
      function ring(r: number) {
        for (let i = -r; i < w + r; i++)
          for (let j = -r; j < h + r; j++) {
            if (r && i > -r && j > -r && i < w + r - 1 && j < h + r - 1) continue
            if (hasPark && i === park!.i && j === park!.j) continue
            if (reserved.has(blockId(i, j))) continue
            const b = makeBlock(i, j)
            const available = lots(b).filter((lot) => !occupied.has(address(lot)))
            if (available.length === 4) empty.push(b)
            else spare.push(...available)
          }
      }
      for (
        let r = 0;
        empty.length < unplaced.length ||
        spare.length + 4 * (empty.length - unplaced.length) < ordinary.length;
        r++
      )
        ring(r)
      for (const f of unplaced) {
        const origin = origins.get(guide.byPath.get(f.path)!.area) ?? center
        const nearest = empty.reduce((best, b) => (dist2(b, origin) < dist2(best, origin) ? b : best))
        place(f, civicLot(nearest))
        empty.splice(empty.indexOf(nearest), 1)
      }
      for (const b of empty) spare.push(...lots(b))
      for (const group of groups(ordinary)) {
        const origin = origins.get(group.path) ?? center
        for (const file of group.files) {
          let near = 0
          for (let i = 1; i < spare.length; i++)
            if (dist2(spare[i], origin) < dist2(spare[near], origin)) near = i
          place(file, spare.splice(near, 1)[0])
        }
      }
    }
    if (!blocks.size) blocks.set('0,0', makeBlock(0, 0, true))
    joinIslands(blocks)
    if (river !== null) cutCanal(blocks, river)
    const list = [...blocks.values()]
    const xs = list.map((b) => b.x),
      zs = list.map((b) => b.z)
    const dx = Math.max(...xs) - Math.min(...xs),
      dz = Math.max(...zs) - Math.min(...zs)
    const addresses = new Set([...sites.values()].map(address))
    const signature = [...blocks]
      .map(
        ([id, b]) =>
          id +
          (b.canal
            ? b.crossing || 'river'
            : b.park
              ? 'p'
              : (b.landmark ??
                lots(b)
                  .map((l) => Number(addresses.has(address(l))))
                  .join(''))),
      )
      .sort()
      .join(';')
    for (const d of districts.values()) {
      d.x /= d.sites.length
      d.z /= d.sites.length
    }
    return {
      blocks,
      sites,
      signature,
      districts: [...districts.values()].sort((a, b) => b.sites.length - a.sites.length),
      center: { x: Math.min(...xs) + dx / 2, z: Math.min(...zs) + dz / 2 },
      span: Math.max(dx, dz) + PITCH,
    }
  }
}
