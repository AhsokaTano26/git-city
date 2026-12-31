import { base, folder } from '../../shared/model.ts'
import type { SourceFile } from '../../shared/model.ts'

// Only actual entry points can occupy landmark sites. A test, a client of a
// service, or e.g. gateway/hertz_handler/clinic is never a second hospital.
export const places = {
  hall: { name: '市政厅', zone: '市政广场', style: 4, u: 0, v: 0.23 },
  station: { name: '交通总站', zone: '枢纽区', style: 0, u: 0.37, v: 0.09 },
  clinic: { name: '义诊中心', zone: '义诊区', style: 1, u: 0.33, v: -0.36 },
  works: { name: '维修总厂', zone: '工单区', style: 2, u: -0.4, v: 0.1 },
  radio: { name: '广播电台', zone: '公告区', style: 6, u: -0.025, v: -0.41 },
  post: { name: '邮电局', zone: '邮电区', style: 5, u: 0.14, v: 0.16 },
  registry: { name: '市民中心', zone: '用户区', style: 7, u: -0.36, v: -0.34 },
  forum: { name: '民意厅', zone: '反馈区', style: 9, u: -0.075, v: -0.02 },
} as const
export type Landmark = keyof typeof places
const services = new Map<string, Landmark>([
  ['gateway', 'station'],
  ['clinic', 'clinic'],
  ['sheet', 'works'],
  ['announcement', 'radio'],
  ['notifier', 'post'],
  ['user', 'registry'],
  ['feedback', 'forum'],
])
const buildings = {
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
}
export type Purpose = keyof typeof buildings
export type Address = {
  area: string
  purpose: Purpose
  landmark?: Landmark
  name: string
}
export type Place = { path: string; kind: Landmark; area: string }
export type Directory = { byPath: Map<string, Address>; places: Place[] }
const cache = new WeakMap<SourceFile[], Directory>()

function serviceArea(path: string) {
  return path.match(/^(?:(?:src|internal)\/)?(?:apps?|services?|modules)\/[^/]+(?=\/)/)?.[0]
}

export function districtLandmark(area: string) {
  return services.get(base(area).toLowerCase())
}

function isTest(path: string) {
  return /(^|\/)(?:tests?|__tests__|specs?|testdata|fixtures?|mocks?)(\/|$)|(?:^|\/)test_[^/]+$|[._-](?:test|spec|mock)s?\.[^/]+$/.test(
    path,
  )
}

function entryRank(path: string) {
  if (
    !/^(?:__main__\.py|main\.(?:go|py|rs|js|mjs|ts|tsx|jsx|c|cpp|cc|java|kt|swift|dart)|program\.cs|[\w]*application\.java)$/.test(
      base(path),
    )
  )
    return Infinity
  if (
    isTest(path) ||
    /(^|\/)(?:examples?|_?templates?|demos?|samples?|tools?|scripts?|migrations?|vendor|benchmarks?|generated|docs)(\/|$)/.test(
      path,
    )
  )
    return Infinity
  if (/^cmd\/app\/main\.go$/.test(path)) return 0
  if (!path.includes('/')) return 1
  if (/^(?:src|cmd|app|lib)\//.test(path) && path.split('/').length === 2) return 2
  if (/^cmd\/(?:server|api|web|main)\//.test(path)) return 3
  return (path.startsWith('cmd/') ? 4 : 10) + path.split('/').length
}

function useOf(path: string): Purpose {
  if (isTest(path)) return 'lab'
  if (entryRank(path) !== Infinity) return 'branch'
  if (/(^|\/)(?:dal|schema|migrations?|models?|repo|repository|storage)(\/|$)|_repo\./.test(path))
    return 'archive'
  if (/(^|\/)(?:cache|database|redis|telemetry)(\/|$)/.test(path)) return 'data'
  if (/(^|\/)(?:conf|config|wire|provider|bootstrap)([/.]|$)/.test(path)) return 'utility'
  if (/(^|\/)(?:auth|middleware|hertz_router|guards?)([/.]|$)/.test(path)) return 'guard'
  if (/(^|\/)(?:pack|rpc|mq|queue|client|hertz_handler|router|routes)([/.]|$)/.test(path)) return 'exchange'
  if (/(^|\/)(?:tools?|scripts?|utils?|build|generate)([/.]|$)/.test(path)) return 'workshop'
  if (/(^|\/)(?:handlers?|controllers?|services?|biz|server)([/.]|$)/.test(path)) return 'counter'
  return 'office'
}

export function directory(files: SourceFile[]): Directory {
  const cached = cache.get(files)
  if (cached) return cached
  const byPath = new Map<string, Address>()
  const candidates = new Map<string, { place: Place; rank: number }>()
  let entry = '',
    best = Infinity
  for (const { path } of files) {
    const lower = path.toLowerCase()
    const service = serviceArea(path)
    const area =
      service ||
      (path.includes('/') && /^(pkg|tools|tests|deploy|scripts)\//.test(path) ? 'pkg' : folder(path))
    const purpose = useOf(lower)
    byPath.set(path, { area, purpose, name: buildings[purpose] })
    const rank = entryRank(lower)
    if (rank < best || (rank === best && path < entry)) {
      best = rank
      entry = path
    }
    if (!service || isTest(lower)) continue
    const kind = districtLandmark(service)
    if (!kind) continue
    const rel = path.slice(service.length + 1).toLowerCase()
    const priority = /^(?:server|main)\.(go|py|rs|ts|js)$/.test(rel)
      ? 0
      : /^(?:cmd\/[^/]+\/main|internal\/server\/server)\.go$/.test(rel)
        ? 1
        : Infinity
    const prev = candidates.get(service)
    if (priority < (prev?.rank ?? Infinity) || (priority === prev?.rank && path < prev.place.path)) {
      candidates.set(service, { place: { path, kind, area: service }, rank: priority })
    }
  }
  const list: Place[] = []
  if (entry) list.push({ path: entry, area: byPath.get(entry)!.area, kind: 'hall' })
  const order = Object.keys(places)
  for (const { place } of [...candidates.values()].sort(
    (a, b) =>
      order.indexOf(a.place.kind) - order.indexOf(b.place.kind) || a.place.path.localeCompare(b.place.path),
  )) {
    if (place.path !== entry) list.push(place)
  }
  for (const { path, kind } of list) {
    const address = byPath.get(path)!
    address.landmark = kind
    address.name = places[kind].name
  }
  const result = { byPath, places: list }
  cache.set(files, result)
  return result
}
