import type { Commit, Snapshot } from './model.ts'
import { maxBuildings } from './parcels.ts'

export interface Endpoint {
  branch: string
  /** Exact Git ID. A short hash is never a storage key. */
  id: string
  anchor?: string
}
export type LogEntry = Pick<Commit, 'id' | 'time' | 'message' | 'author' | 'parents'>
export interface ComparisonRequest {
  left: Endpoint
  right: Endpoint
}
export interface Delta {
  path: string
  oldPath?: string
  kind: 'add' | 'edit' | 'remove' | 'rename' | 'mode' | 'config'
  before?: number
  after?: number
  modeChanged?: boolean
}
export interface Comparison {
  left: Snapshot
  right: Snapshot
  before: Commit
  after: Commit
  changes: Delta[]
  calls: { added: number; removed: number }
  imports: { added: number; removed: number }
}
/** Both endpoints can fit the map separately while their union does not.
 * In that case keep a renderable endpoint ready for the A and B switches. */
export function comparisonMap({ left, right }: Pick<Comparison, 'left' | 'right'>) {
  if (left.overflow || right.overflow)
    return { frame: right.overflow ? left : right, limit: left.overflow ?? right.overflow, combined: false }
  const paths = new Set(right.files.map((x) => x.path))
  const old = left.files.filter((x) => !paths.has(x.path))
  const total = right.files.length + old.length
  if (total > maxBuildings)
    return { frame: right, limit: { total, reason: 'count' as const }, combined: true }
  return {
    frame: { ...right, files: [...right.files, ...old.map((x) => ({ ...x, ghost: true }))] },
    limit: undefined,
    combined: false,
  }
}
export interface DiffPart {
  kind: 'same' | 'add' | 'remove'
  text: string
}
export interface FileDiff {
  path: string
  oldPath?: string
  config?: boolean
  parts: DiffPart[]
  tooLarge?: boolean
  /** A large unrelated pair is shown as two complete texts. */
  fallback?: [string, string]
}
export interface Activity {
  path: string
  born: number
  bornPath?: string
  lastPath?: string
  last: number
  changes: number
  touches: number
  authors: [string, number][]
}
export interface Insights {
  start: number
  end: number
  files: Activity[]
  integratedCommits?: number
}
export type HeatMode = 'changes' | 'age' | 'recency' | 'incoming' | 'authors'
export type Period = 0 | 30 | 90
