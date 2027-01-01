import type { Parcel, SourceFile, Theme } from '../../shared/model.ts'
import { folder } from '../../shared/model.ts'
import { Parcels, publicGarden, wholeBlock } from '../../shared/parcels.ts'
import { directory, places } from './roles.ts'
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
  fair?: boolean
  landmark?: Landmark
  plaza?: boolean
  vacant?: number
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
  compact?: boolean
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
// Keep the river in a fixed right-of-way. Expansion to the far bank will
// create a bridge but will never push a block out from under its tenants.
const river = 1
const physicalRow = (j: number) => (j >= river ? j + 1 : j)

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

/** Real snapshots carry their historical parcel. The in-memory form used by
 * previews and geometry tests replays a pair of virtual snapshots by the same rules. */
export class Atlas {
  private initial: SourceFile[]
  private selection: Theme
  constructor(files: SourceFile[], selection: Theme = 'auto') {
    this.initial = files
    this.selection = selection
  }

  private fallback(files: SourceFile[]) {
    const previous = new Set(this.initial.map((f) => f.path))
    const current = new Set(files.map((f) => f.path))
    const initial: [string, string][] = [...previous].map((p) => [p, '1'])
    const updates: [string, string][] = []
    for (const path of previous) if (!current.has(path)) updates.push([path, ''])
    for (const path of current) if (!previous.has(path)) updates.push([path, '2'])
    return new Parcels(
      [{ updates: initial }, { updates }],
      '',
      new Map([...this.initial, ...files].map((f) => [f.path, f.entry])),
    )
  }

  build(files: SourceFile[], seconds = 0, vacant: Parcel[] = []): Plan {
    const guide = directory(files, this.selection)
    const fallback = files.some((f) => !f.parcel) ? this.fallback(files) : null
    const blocks = new Map<string, Block>()
    const sites = new Map<string, Site>()
    const districts = new Map<string, District>()
    const address = (p: Point) => p.x + '/' + p.z
    for (const file of files) {
      const parcel = file.parcel ?? fallback!.at(file.path, 1)!
      const i = parcel.i,
        j = physicalRow(parcel.j)
      const key = blockId(i, j)
      const block = blocks.get(key) ?? makeBlock(i, j)
      const full = parcel.lot === wholeBlock
      const lot = full ? civicLot(block) : lots(block)[parcel.lot]
      const use = guide.byPath.get(file.path)!
      const { landmark } = use
      if (full) {
        block.plaza = true
        block.landmark = landmark
      }
      const path = folder(file.path)
      const style = landmark
        ? places[landmark].style
        : use.purpose === 'contract'
          ? 3
          : hash(use.area) % palette.length
      const seed = hash(file.path)
      const rng = random(seed)
      const height = groundHeight(file.lines)
      const width = height > 11 ? 3.78 : height > 5 ? 3.38 : 3.05
      const site: Site = {
        ...lot,
        use,
        clock: landmark === 'hall' ? Math.floor(seconds / 60) % 720 : undefined,
        height,
        seed,
        file,
        style,
        compact: !!landmark && !full,
        w: landmark ? (full ? (landmark === 'hall' ? 8.56 : 7.82) : 3.65) : width + (rng() - 0.5) * 0.55,
        d: landmark ? (full ? 4.7 : 2.28) : width + (rng() - 0.5) * 0.58,
      }
      sites.set(file.path, site)
      blocks.set(key, block)
      if (!districts.has(path)) districts.set(path, { path, x: 0, z: 0, style, top: 0, sites: [] })
      const district = districts.get(path)!
      district.sites.push(site)
      district.x += site.x
      district.z += site.z
      district.top = Math.max(district.top, height)
    }
    if (files.length >= 25) {
      const park = makeBlock(publicGarden.i, physicalRow(publicGarden.j), true)
      park.fair = true
      blocks.set(blockId(park.i, park.j), park)
    }
    // Only show traces within occupied blocks. An abandoned coast can recede.
    for (const lease of vacant) {
      const block = blocks.get(blockId(lease.i, physicalRow(lease.j)))
      if (block && !block.plaza && !block.park) block.vacant = (block.vacant ?? 0) | (1 << lease.lot)
    }
    if (!blocks.size) blocks.set('0,0', makeBlock(0, 0, true))
    joinIslands(blocks)
    cutCanal(blocks, river)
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
          (b.vacant ? 'v' + b.vacant : '') +
          (b.plaza ? 'square' : '') +
          (b.canal
            ? b.crossing || 'river'
            : b.park
              ? b.fair
                ? 'fair'
                : 'p'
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
