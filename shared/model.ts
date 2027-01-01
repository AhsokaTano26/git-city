/** Data shared by the local Git reader and the canvas. All paths use Git's '/' separator. */
export type Preview = 'index' | 'worktree'
export interface Commit {
  preview?: Preview
  untracked?: number
  id: string
  parents?: string[]
  time: number
  author: string
  message: string
  added: number
  edited: number
  removed: number
  configs?: string[]
}

export type Theme = 'auto' | 'general' | 'harbor'

/** A construction milestone. Counts refer to the same filtered tree as the map. */
export interface Chapter {
  index: number
  kind: 'opening' | 'growth' | 'demolition' | 'refactor' | 'language' | 'majority' | 'release' | 'latest'
  before: number
  after: number
  districts: number
  previousDistricts: number
  language?: string
  count?: number
  previousCount?: number
  version?: string
  focus?: string
  previousFocus?: string
  highlight?: boolean
}

export interface Revision {
  chapters: Chapter[]
  theme?: Theme
  name: string
  branch: string
  branches: string[]
  scope: string
  demo: boolean
  session: string
  /** Only available on the checked-out branch of a local, non-bare repository. */
  canPreview?: boolean
  /** Stable across immutable updates to a single workspace. */
  workspace?: string
  commits: Commit[]
  shallow: boolean
  canPickDirectory: boolean
  anchor?: string
}

export interface SourceFile {
  /** A removed site, drawn only on the comparison map. */
  ghost?: boolean
  parcel?: Parcel
  path: string
  hash: string
  language: string
  analysis?: 'syntax' | 'rules' | 'text'
  lines: number
  /** Confirmed (or explicitly ruled out) by a package manifest or the syntax tree. */
  entry?: boolean
  /** A repository path is never rewritten for history or source requests. */
  relative?: string
  incoming?: number
}

export interface Parcel {
  i: number
  j: number
  lot: number
  born: number
}

/** The index in a file's outline plus one. Zero denotes code outside a known function.
 * IDs only identify functions within a single snapshot. */
export interface Routine {
  id: number
  name: string
  receiver?: string
  line: number
  end: number
  /** Body fingerprint for version comparisons, independent of the declaration line. */
  digest?: string
  local?: [target: number, line: number][]
}
export interface FileRoutines {
  path: string
  items: Routine[]
  topLevel?: [target: number, line: number][]
}

export interface Connection {
  from: string
  to: string
  kind: 'call' | 'import'
  names: string[]
  module?: string
  inferred?: boolean
  /** Exact declaration chosen per symbol, including disambiguated methods. */
  declarations?: {
    name: string
    line: number
    receiver?: string
    callLine?: number
    callers?: [owner: number, site: number][]
    targetId?: number
    sites?: [ownerId: number, line: number][]
  }[]
}

export interface Edit {
  path: string
  kind: 'add' | 'edit' | 'remove'
}

export interface FileChange {
  index: number
  kind: Edit['kind'] | 'rename'
  path?: string
  oldPath?: string
}

export interface Snapshot {
  vacant?: Parcel[]
  theme?: Theme
  index: number
  files: SourceFile[]
  links: Connection[]
  excludedGenerated: number
  skipped: number
  omissions?: { binary: number; oversized: number; unsupported: number }
  edits: Edit[]
  overflow?: { total: number; reason: 'count' | 'bytes' }
  business?: BusinessLink[]
  routines?: FileRoutines[]
}

export interface OutlineItem {
  name: string
  receiver?: string
  line: number
  kind: 'function' | 'class' | 'type'
}

export interface Excerpt {
  start: number
  rows: string[]
}

export interface DocumentContent {
  file?: SourceFile
  content: string
  outline: OutlineItem[]
  occurrences: {
    target: string
    name: string
    line: number
    targetLine?: number
    receiver?: string
    owner?: number
  }[]
}

export interface BusinessLink {
  kind: 'startup' | 'rpc' | 'implements' | 'schema'
  from: string
  to: string
  name: string
  line: number
  targetLine: number
  /** Enclosing handler from the syntax tree. */
  callerLine?: number
  inferred?: boolean
}

export type OpenOptions = {
  live?: boolean
  theme?: Theme
  path?: string
  scope?: string
  branch?: string
  session?: string
  anchor?: string
  commit?: string
  demo?: boolean
}

export function revisionLabel(id: string) {
  return id.startsWith('index-') ? '暂存区' : id.startsWith('worktree-') ? '工作区' : id.slice(0, 7)
}

export function folder(file: string): string {
  const slash = file.lastIndexOf('/')
  return slash === -1 ? '.' : file.slice(0, slash)
}

export function base(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1)
}

export function lineCount(code: string): number {
  if (code.length === 0) return 0
  let n = code.endsWith('\n') ? 0 : 1
  for (let i = 0; i < code.length; i++) if (code.charCodeAt(i) === 10) n++
  return n
}
