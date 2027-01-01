import type { Presentation } from './city/chapter.ts'
import type { OpenOptions } from '../shared/model.ts'
import type { CameraPosition } from './city/camera.ts'
import type { Layers } from './city/transport.ts'
import type { RouteKind } from './city/atlas.ts'
import type { HeatMode, Period, ComparisonRequest, Delta, Endpoint } from '../shared/review.ts'

export interface Navigation {
  from?: string
  to?: string
  choose?: 'from' | 'to'
  imports?: boolean
}
export function waypoint(nav: Navigation, path: string): Navigation {
  const side = nav.choose ?? (nav.from ? 'to' : 'from')
  const other = side === 'from' ? 'to' : 'from'
  return { ...nav, [side]: path, choose: nav[other] ? undefined : other }
}
export interface StudyState {
  tab: 'areas' | 'routes' | 'functions' | 'health'
  symbol?: string
  functionQuery?: string
  functionTrail?: string[]
  functionDepth?: import('./city/impact.ts').Depth
  path?: string
  area?: string
  areaQuery?: string
  route?: string
  routeType?: RouteKind | ''
  routeQuery?: string
  nav?: Navigation
  mode?: HeatMode
  period?: Period
  author?: string
  includeMerged?: boolean
  hideTests?: boolean
  heatQuery?: string
  heatBucket?: string
}

export interface ReviewState {
  request: ComparisonRequest
  returnPreview?: { branch: string; commit: string; paused: boolean }
  side?: 'A' | 'B' | 'changes' | 'impact'
  depth?: import('./city/impact.ts').Depth
  imports?: boolean
  category?: 'all' | 'tests' | 'upstream' | 'links'
  site?: number
  impactQuery?: string
  impactRoot?: string
  kind?: Delta['kind']
  query?: string
  path?: string
  diff?: string
  camera?: CameraPosition
}
export interface Reading {
  path: string
  line?: number
}
export interface Resume {
  request: OpenOptions
  selected?: string
  destination?: string
  district?: string
  back?: Endpoint
  review?: ReviewState
  fromDiff?: ReviewState
  speed?: number
  skip?: boolean
  paused?: boolean
  reading?: Reading
  camera?: CameraPosition
  layers?: Layers
  study?: StudyState
  presentation?: Presentation
}
const key = 'git-city.tab.v1'

/** Deliberately tab-local. Never persist source, diffs, or transient server IDs. */
export function resume(): Resume | undefined {
  try {
    const raw = sessionStorage.getItem(key)
    if (!raw) return
    const data = JSON.parse(raw)
    if (!data?.request || typeof data.request.commit !== 'string' || typeof data.request.branch !== 'string')
      return
    if (typeof data.destination !== 'string') delete data.destination
    const validEndpoint = (v: Endpoint) => v && typeof v.id === 'string' && typeof v.branch === 'string'
    for (const key of ['review', 'fromDiff']) {
      const review = data[key]
      if (
        review &&
        (!validEndpoint(review.request?.left) ||
          !validEndpoint(review.request?.right) ||
          (review.returnPreview &&
            (typeof review.returnPreview.branch !== 'string' ||
              typeof review.returnPreview.commit !== 'string' ||
              typeof review.returnPreview.paused !== 'boolean')) ||
          (review.query !== undefined && typeof review.query !== 'string') ||
          (review.depth !== undefined && ![1, 2, 3, 5].includes(review.depth)) ||
          (review.site !== undefined && (!Number.isSafeInteger(review.site) || review.site < 0)) ||
          (review.impactRoot !== undefined && typeof review.impactRoot !== 'string') ||
          (review.impactQuery !== undefined && typeof review.impactQuery !== 'string') ||
          (review.category !== undefined &&
            !['all', 'tests', 'upstream', 'links'].includes(review.category)) ||
          (review.side && !['A', 'B', 'changes', 'impact'].includes(review.side)))
      )
        delete data[key]
    }
    if (
      data.study &&
      (!['areas', 'health', 'routes', 'functions'].includes(data.study.tab) ||
        (data.study.functionTrail !== undefined &&
          (!Array.isArray(data.study.functionTrail) ||
            data.study.functionTrail.some((s: unknown) => typeof s !== 'string'))) ||
        (data.study.functionDepth !== undefined && ![1, 2, 3, 5].includes(data.study.functionDepth)) ||
        ['symbol', 'functionQuery', 'areaQuery', 'routeQuery', 'heatQuery', 'path', 'area', 'author'].some(
          (k) => data.study[k] !== undefined && typeof data.study[k] !== 'string',
        ) ||
        (data.study.period !== undefined && ![0, 30, 90].includes(data.study.period)) ||
        (data.study.routeType &&
          !['startup', 'rpc', 'implements', 'schema', 'call', 'import'].includes(data.study.routeType)) ||
        (data.study.mode && !['changes', 'age', 'authors', 'incoming', 'recency'].includes(data.study.mode)))
    )
      delete data.study
    if (
      data.layers &&
      ['labels', 'calls', 'traffic', 'all', 'metro', 'daylight'].some(
        (k) => typeof data.layers[k] !== 'boolean',
      )
    )
      delete data.layers
    if (
      data.reading &&
      (typeof data.reading.path !== 'string' ||
        (data.reading.line !== undefined &&
          (!Number.isSafeInteger(data.reading.line) || data.reading.line < 1)))
    )
      delete data.reading
    const tour = data.presentation
    const validChapter = (s: any) =>
      s?.mode === 'story' &&
      Number.isSafeInteger(s.index) &&
      s.index >= 0 &&
      (s.before === undefined || typeof s.before === 'boolean')
    if (
      tour &&
      !validChapter(tour) &&
      !(
        tour.mode === 'route' &&
        (tour.id === undefined || typeof tour.id === 'string') &&
        (tour.origin === undefined || typeof tour.origin === 'string') &&
        (tour.back === undefined || validChapter(tour.back))
      )
    )
      delete data.presentation
    if (![0, 0.5, 1, 2, 4, 8].includes(data.speed)) delete data.speed
    if (typeof data.paused !== 'boolean') delete data.paused
    if (typeof data.skip !== 'boolean') delete data.skip
    return data
  } catch {
    return
  }
}

export function remember(state: Resume) {
  try {
    sessionStorage.setItem(key, JSON.stringify(state))
  } catch {
    // Browsing still works with storage disabled.
  }
}
