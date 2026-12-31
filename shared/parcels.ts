import { base, folder } from './model.ts'
import { entryRank, neighborhood, purpose } from './zoning.ts'
import type { Parcel, SourceFile } from './model.ts'

// One block has four numbered lots. A public building takes the whole block.
// Physical dimensions and the river are applied only after allocating streets.
export const wholeBlock = 4
export const maxBuildings = 4000
export const publicGarden = { i: 0, j: 1 }
type Cell = { i: number; j: number; used: number; area: string }
type Change = { updates: [string, string][] }
type Arrival = { path: string; area: string; rank: number; publicSite: boolean; side: number; sector: number }
const byName = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)

function direction(key: string) {
  let h = 5381
  for (let i = 0; i < key.length; i++) h = (Math.imul(h, 33) ^ key.charCodeAt(i)) >>> 0
  return ((h % 360) * Math.PI) / 180
}

function arrival(path: string, scope: string, entry?: boolean): Arrival {
  const relative = scope ? path.slice(scope.length + 1) : path
  const { area, service } = neighborhood(path, relative)
  const rank = entryRank(relative, entry)
  const role = purpose(relative, entry)
  const side = area === 'pkg' || role === 'workshop' ? 1 : role === 'contract' ? -1 : 0
  return {
    path,
    area,
    rank,
    publicSite: isFinite(rank) || isFinite(service),
    side,
    sector: direction(base(area)),
  }
}

/** Replay additions and removals in first-parent order. No placement decision
 * depends on the opening commit, the order of seeks or a future branch tip.
 * One record per birth, never a copy of the city per commit. */
export class Parcels {
  private births = new Map<string, Parcel[]>()
  private ended = new WeakMap<Parcel, number>()
  private removals = new Map<number, Parcel[]>()

  constructor(changes: Change[], scope = '', hints?: Map<string, boolean | undefined>) {
    const live = new Map<string, { parcel: Parcel; cell: Cell }>()
    const waiting = new Set<string>()
    const open = new Set<Cell>()
    const centers = new Map<string, Cell>()
    const lastLot = new Map<string, Cell>()
    let radius = -1
    const expand = () => {
      radius++
      for (let i = -radius; i <= radius; i++)
        for (let j = -radius; j <= radius; j++) {
          if (Math.max(Math.abs(i), Math.abs(j)) !== radius) continue
          if (i === publicGarden.i && j === publicGarden.j) continue
          open.add({ i, j, used: 0, area: '' })
        }
    }
    const release = (path: string, index: number) => {
      waiting.delete(path)
      const previous = live.get(path)
      if (!previous) return
      const { parcel, cell } = previous
      this.ended.set(parcel, index)
      cell.used &= ~(parcel.lot === wholeBlock ? 15 : 1 << parcel.lot)
      if (!cell.used) cell.area = ''
      open.add(cell)
      live.delete(path)
      if (!this.removals.has(index)) this.removals.set(index, [])
      this.removals.get(index)!.push(parcel)
    }
    const settle = (item: Arrival, index: number, extent: number) => {
      const { path, area, rank, publicSite, side, sector } = item
      const civic = Number.isFinite(rank)
      const block = centers.get(area)
      const street = lastLot.get(folder(path))
      // Prefer a neighbour on the same street. Industry grows across the
      // water, and a district entrance attracts later development around it.
      let u = Math.cos(sector) * extent * 0.74,
        v = (side || Math.sin(sector)) * extent * 0.72
      if (block) {
        u = block.i
        v = block.j
      }
      if (street && !publicSite) {
        u = u * 0.38 + street.i * 0.62
        v = v * 0.38 + street.j * 0.62
      }
      if (civic) u = v = 0
      let best: Cell | undefined,
        cost = Infinity
      do {
        if (!open.size) expand()
        for (const cell of open) {
          if (publicSite && cell.used) continue
          const { i, j } = cell
          if (!civic && i === 0 && j === 0) continue
          const close = (i - u) ** 2 + (j - v) ** 2
          const spread = i * i + j * j
          const share = cell.used ? (cell.area === area ? -6 : -0.8) : 0
          const frontage = publicSite && j > 0 ? 0.82 : 0
          const score = close + spread * (block ? 0.27 : 0.15) + share + frontage
          if (score < cost) {
            cost = score
            best = cell
          }
        }
        if (!best) expand()
      } while (!best)
      const cell = best
      const lot = publicSite ? wholeBlock : [0, 2, 1, 3].find((n) => !(cell.used & (1 << n)))!
      cell.used |= publicSite ? 15 : 1 << lot
      if (cell.used === 15) open.delete(cell)
      if (!cell.area) cell.area = area
      if (!block || publicSite) centers.set(area, cell)
      lastLot.set(folder(path), cell)
      const parcel = { i: cell.i, j: cell.j, lot, born: index }
      live.set(path, { parcel, cell })
      if (!this.births.has(path)) this.births.set(path, [])
      this.births.get(path)!.push(parcel)
    }
    for (const [index, change] of changes.entries()) {
      for (const [path, hash] of change.updates) {
        if (!hash) release(path, index)
        else if (!live.has(path)) waiting.add(path)
      }
      const size = live.size + waiting.size
      // Oversize frames cannot be displayed. Do not spend quadratic work
      // assigning plots to them. Surviving tenants keep their old lease.
      if (!waiting.size || size > maxBuildings) continue
      const next = [...waiting].map((path) => arrival(path, scope, hints?.get(path)))
      const civicCount = next.filter((n) => n.publicSite).length
      const extent = Math.max(1, Math.ceil((Math.sqrt(size / 4 + civicCount * 0.75 + 2) - 1) / 2))
      while (radius < extent) expand()
      next.sort(
        (a, b) =>
          a.rank - b.rank ||
          Number(b.publicSite) - Number(a.publicSite) ||
          byName(a.area, b.area) ||
          byName(a.path, b.path),
      )
      for (const item of next) settle(item, index, extent)
      waiting.clear()
    }
  }

  at(path: string, index: number) {
    const arr = this.births.get(path)
    if (!arr) return
    let lo = 0,
      hi = arr.length
    while (lo < hi) {
      const mid = (lo + hi) >>> 1
      if (arr[mid].born <= index) lo = mid + 1
      else hi = mid
    }
    const parcel = arr[lo - 1]
    return parcel && (this.ended.get(parcel) ?? Infinity) > index ? parcel : undefined
  }

  /** Vacant foundations are a short-lived visual layer, never a building. */
  vacant(index: number, files: SourceFile[]) {
    const occupied = new Map<string, number>()
    for (const { parcel } of files) {
      if (!parcel) continue
      const key = parcel.i + ',' + parcel.j
      occupied.set(key, (occupied.get(key) ?? 0) | (parcel.lot === wholeBlock ? 15 : 1 << parcel.lot))
    }
    const visible: Parcel[] = []
    for (let i = index; i >= 0 && i > index - 12; i--) {
      for (const parcel of this.removals.get(i) ?? []) {
        const key = parcel.i + ',' + parcel.j
        const mask = occupied.get(key) ?? 0
        if (parcel.lot === wholeBlock || mask & (1 << parcel.lot)) continue
        visible.push(parcel)
        occupied.set(key, mask | (1 << parcel.lot))
        if (visible.length === 24) return visible
      }
    }
    return visible
  }
}
