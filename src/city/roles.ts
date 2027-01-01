import { entryRank, isTest, neighborhood, purpose } from '../../shared/zoning.ts'
import type { Purpose } from '../../shared/zoning.ts'
import type { Snapshot, SourceFile, Theme } from '../../shared/model.ts'
import { landmarkFor, places, resolveTheme } from './themes.ts'
import type { Landmark } from './themes.ts'

export { places } from './themes.ts'
export type { Landmark } from './themes.ts'
export type { Purpose } from '../../shared/zoning.ts'

const buildings: Record<Purpose, string> = {
  office: '办公楼',
  archive: '档案库',
  lab: '实验楼',
  utility: '配电站',
  workshop: '工坊',
  exchange: '中转站',
  guard: '检查站',
  counter: '办事处',
  data: '数据中心',
  branch: '分局',
  contract: '接口馆',
}

export type Address = {
  area: string
  purpose: Purpose
  landmark?: Landmark
  zone?: string
  name: string
}
export type Place = { path: string; kind: Landmark; area: string }
export type Directory = { byPath: Map<string, Address>; places: Place[]; theme: Theme }
const cache = new WeakMap<SourceFile[], Map<Theme, Directory>>()

/** A library without an executable starts at a substantial implementation
 * that connects many other files, not a barrel or an empty declaration. */
export function walkStart(frame: Snapshot) {
  const hall = directory(frame.files, frame.theme).places.find((place) => place.kind === 'hall')
  if (hall) return hall.path
  const outgoing = new Map<string, number>()
  for (const l of frame.links) if (l.kind === 'call') outgoing.set(l.from, (outgoing.get(l.from) ?? 0) + 1)
  let best = 0,
    start: string | undefined
  for (const file of frame.files) {
    if (isTest(file.path) || file.path.endsWith('.d.ts') || !outgoing.has(file.path)) continue
    const score = (1 + outgoing.get(file.path)!) * Math.log1p(file.lines)
    if (score > best) {
      best = score
      start = file.path
    }
  }
  return start
}

/** Elect a single public entrance for each service. Keep all other source
 * files, including any secondary entry points, at their own addresses. */
export function directory(files: SourceFile[], selection: Theme = 'auto'): Directory {
  const cached = cache.get(files)?.get(selection)
  if (cached) return cached
  const byPath = new Map<string, Address>()
  const candidates = new Map<string, { path: string; rank: number; incoming: number }>()
  let entry = '',
    best = Infinity
  for (const file of files) {
    const { path, relative = path } = file
    const { area, service } = neighborhood(path, relative, file.entry)
    const role = purpose(relative, file.entry)
    byPath.set(path, { area, purpose: role, name: buildings[role] })
    const rank = entryRank(relative, file.entry)
    if (rank < best || (rank === best && path < entry)) {
      best = rank
      entry = path
    }
    if (!Number.isFinite(service) || isTest(path)) continue
    const prev = candidates.get(area)
    const incoming = file.incoming ?? 0
    if (
      !prev ||
      service < prev.rank ||
      (service === prev.rank &&
        (incoming > prev.incoming || (incoming === prev.incoming && path < prev.path)))
    ) {
      candidates.set(area, { path, rank: service, incoming })
    }
  }
  const theme = resolveTheme([...candidates.keys()], selection)
  const list: Place[] = []
  const appoint = (path: string, kind: Landmark, name: string, zone: string) => {
    const address = byPath.get(path)!
    address.landmark = kind
    address.name = name
    address.zone = zone
    list.push({ path, kind, area: address.area })
  }
  if (entry) appoint(entry, 'hall', places.hall.name, places.hall.zone)
  const order = Object.keys(places)
  for (const [area, { path }] of candidates) {
    if (path === entry) continue
    const { kind, name, zone } = landmarkFor(area, theme)
    appoint(path, kind, name, zone)
  }
  list.sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind) || a.path.localeCompare(b.path))
  const result = { byPath, places: list, theme }
  if (!cache.has(files)) cache.set(files, new Map())
  cache.get(files)!.set(selection, result)
  return result
}
