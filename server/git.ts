import { spawn } from 'node:child_process'
import { stat, realpath } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, isAbsolute } from 'node:path'
import type { Commit, Snapshot } from '../shared/model.ts'
import type { LogEntry } from '../shared/review.ts'
import { extensionless, inScope, language, shebang } from './languages.ts'
import { generatedContent, generatedPath } from './generated.ts'
import { manifestFor, manifestReader, manifestGroup, manifestNames } from './manifests.ts'

export interface Change {
  meta: Commit
  configs?: [string, string][]
  moves?: [from: string, to: string][]
  /** Total omitted paths in this revision, independent of the size of its diff. */
  excludedGenerated?: number
  omissions?: Snapshot['omissions']
  /** An empty hash removes a file. Both renames and mode changes are handled as tree edits. */
  updates: [string, string][]
}

export type BlobReader = (ids: string[]) => Promise<Map<string, string>>
export interface Contribution {
  author: string
  paths: string[]
}
export interface Project {
  worktree?: { root: string; known: Classification }
  name: string
  branches: Map<string, string>
  tags?: Map<string, string>
  current: string
  shallow: boolean
  scope: string
  demo: boolean
  sizes?: Map<string, number>
  history(head: string): Promise<Change[]>
  blobs: BlobReader
  manifests?: ReturnType<typeof manifestReader>
  assertReachable?(id: string, head: string): Promise<void>
  merged?(id: string): Promise<LogEntry[]>
  commit?(id: string): Promise<LogEntry>
  contributions?(changes: Change[]): Promise<Contribution[][]>
  differences?(left: string, right: string): Promise<{ moves: Map<string, string>; modes: Set<string> }>
}

export class UserError extends Error {}
export const MAX_BYTES = 1024 * 1024
type BlobKind = 'visible' | 'script' | 'generated' | 'binary' | 'oversized'
export function classify(bytes: Buffer): BlobKind {
  const head = bytes.toString('utf8', 0, 8192)
  return generatedContent(head) ? 'generated' : shebang(head) ? 'script' : 'visible'
}

// Shebangs are a property of a blob, acceptance of an extensionless script is path-specific.
export function kindFor(path: string, kind?: BlobKind) {
  if (kind === 'script') return 'visible'
  if (kind === 'visible' && !language(path)) return 'unsupported'
  return kind
}
export type Classification = Map<string, BlobKind>
const oid = /^[a-f0-9]{40}(?:[a-f0-9]{24})?$/
const regular = (mode: string) => mode === '100644' || mode === '100755'

// No checkout, git-show filters, user shell or code execution from the repository.
export function git(dir: string, args: string[], input?: string, max = 192 * 1024 * 1024) {
  return new Promise<Buffer>((resolve, reject) => {
    const env = {
      ...process.env,
      GIT_OPTIONAL_LOCKS: '0',
      GIT_NO_LAZY_FETCH: '1',
      GIT_TERMINAL_PROMPT: '0',
      GIT_NO_REPLACE_OBJECTS: '1',
      LC_ALL: 'C',
    }
    for (const key of ['GIT_DIR', 'GIT_INDEX_FILE', 'GIT_WORK_TREE', 'GIT_COMMON_DIR']) {
      Reflect.deleteProperty(env, key)
    }
    const child = spawn(
      'git',
      ['--no-pager', '-c', 'core.fsmonitor=false', '-c', 'log.showSignature=false', '-C', dir, ...args],
      { env, windowsHide: true, timeout: 120_000 },
    )
    let size = 0,
      err = ''
    const chunks: Buffer[] = []
    child.stdout.on('data', (buf: Buffer) => {
      size += buf.length
      if (size > max) {
        child.kill()
        reject(new UserError('读取的 Git 数据过多，请指定较小的源码目录。'))
      } else chunks.push(buf)
    })
    child.stderr.on('data', (s: Buffer) => {
      if (err.length < 1024) err += s.toString()
    })
    child.stdin.on('error', () => {
      /* failure is reported by close */
    })
    child.on('error', () => reject(new UserError('无法启动 Git，请确认已安装 Git。')))
    child.on('close', (code) => {
      if (code === 0) resolve(Buffer.concat(chunks))
      else if (err.includes('not a git repository'))
        reject(new UserError('该目录不是 Git 仓库，请选择包含 .git 的项目目录。'))
      else if (err.includes('dubious ownership'))
        reject(new UserError('Git 拒绝读取这个目录，请选择当前用户拥有的仓库。'))
      else reject(new UserError('Git 读取失败，请检查仓库权限、提交历史和本地对象是否完整。'))
    })
    child.stdin.end(input)
  })
}

export async function readHistory(
  dir: string,
  head: string,
  scope = '',
  known: Classification = new Map(),
  sizes?: Map<string, number>,
): Promise<Change[]> {
  if (!oid.test(head)) throw new UserError('分支指向无效。')
  // Parent manifests can change a scoped city's entrance or imports without
  // touching the files themselves. Keep them out of building statistics.
  const paths: string[] = []
  if (scope) {
    paths.push(scope + '/')
    let prefix = ''
    for (const dir of scope.split('/')) {
      for (const name of manifestNames) paths.push(prefix + name)
      prefix += dir + '/'
    }
  }
  const raw = await git(dir, [
    'log',
    '--first-parent',
    '--diff-merges=first-parent',
    '--root',
    '--find-renames=60%',
    '-l1500',
    '--no-ext-diff',
    '--no-textconv',
    '--no-abbrev',
    '--format=@%H%x00%P%x00%ct%x00%an%x00%s',
    '--raw',
    '-z',
    head,
    '--',
    ...paths.map((path) => ':(literal)' + path),
  ])
  const history: Change[] = []
  const unsupported = new Map<Change, number>()
  const unchecked = new Set<string>()
  const scoped = new Map<Change, { direct: boolean; groups: Set<string> }>()
  let offset = 0
  const next = () => {
    const end = raw.indexOf(0, offset)
    if (end === -1) throw new UserError('Git 日志格式异常。')
    const value = raw.toString('utf8', offset, end)
    offset = end + 1
    return value
  }
  function update(change: Change, path: string, oldMode: string, newMode: string, hash: string) {
    if (scope) {
      if (!scoped.has(change)) scoped.set(change, { direct: false, groups: new Set() })
      const touched = scoped.get(change)!
      if (path.startsWith(scope + '/')) touched.direct = true
      else touched.groups.add(manifestGroup(path))
    }
    if (!regular(oldMode) && !regular(newMode)) return
    const id = regular(newMode) ? hash : ''
    if (
      manifestNames.includes(basename(path)) &&
      !generatedPath(path) &&
      (inScope(path, scope) || paths.includes(path))
    ) {
      ;(change.configs ??= []).push([path, id])
      if (id && !known.has(id)) unchecked.add(id)
    }
    if (!inScope(path, scope)) return
    if (!language(path) && !extensionless(path)) {
      const delta = Number(regular(newMode)) - Number(regular(oldMode))
      if (delta) unsupported.set(change, (unsupported.get(change) ?? 0) + delta)
      return
    }
    if (id && !generatedPath(path) && !known.has(id)) unchecked.add(id)
    change.updates.push([path, id])
  }
  while (offset < raw.length) {
    const token = next().trimStart()
    if (token[0] === '@') {
      const meta = {
        id: token.slice(1),
        parents: next().split(' ').filter(Boolean),
        time: Number(next()),
        author: next(),
        message: next(),
        added: 0,
        edited: 0,
        removed: 0,
      }
      history.push({ meta, updates: [] })
    } else if (token[0] === ':') {
      const path = next()
      const change = history[history.length - 1]
      const [oldMode, newMode, , hash, status] = token.slice(1).split(' ')
      if (status.startsWith('R')) {
        const to = next()
        update(change, path, oldMode, '000000', '')
        update(change, to, '000000', newMode, hash)
        ;(change.moves ??= []).push([path, to])
      } else update(change, path, oldMode, newMode, hash)
    } else if (token) throw new UserError('Git 日志格式异常，请检查 Git 版本。')
  }
  // Path rules must not taint a blob reused in a handwritten location.
  for await (const { id, bytes } of sourceBlobs(dir, [...unchecked], 'headers', known, sizes)) {
    known.set(id, classify(bytes))
  }
  const changes = visibleHistory(history.reverse(), known, unsupported)
  // Preserve the value of an ancestor config created before a scoped
  // directory first appeared, without inventing an extra scoped commit.
  const activeConfigs = new Map<string, string>()
  for (const change of changes) {
    if (!change.configs) continue
    change.configs = change.configs.flatMap(([path, id]): [string, string][] => {
      const kind = known.get(id)
      const valid = (kind === 'visible' || kind === 'script') && (sizes?.get(id) ?? 0) <= 256 * 1024 ? id : ''
      if (valid === (activeConfigs.get(path) ?? '')) return []
      if (valid) activeConfigs.set(path, valid)
      else activeConfigs.delete(path)
      return [[path, valid]]
    })
    if (change.configs.length) change.meta.configs = change.configs.map(([path]) => path)
  }
  if (!scope) return changes
  const pendingConfigs = new Map<string, string>()
  const sources = new Map<string, Set<string>>()
  return changes.filter((change) => {
    const touched = scoped.get(change)
    if (!touched) return false
    if (!touched.direct && ![...touched.groups].some((name) => sources.get(name)?.size)) {
      for (const [path, id] of change.configs ?? []) pendingConfigs.set(path, id)
      return false
    }
    if (pendingConfigs.size) {
      change.configs = [...pendingConfigs, ...(change.configs ?? [])]
      pendingConfigs.clear()
    }
    for (const [path, id] of change.updates) {
      const name = manifestFor(path)
      if (!name) continue
      if (!sources.has(name)) sources.set(name, new Set())
      if (id) sources.get(name)!.add(path)
      else sources.get(name)!.delete(path)
    }
    return true
  })
}

// Replay the *visible* tree before building checkpoints and commit statistics.
// A path may alternate between handwritten and generated during its lifetime.
function visibleHistory(history: Change[], kinds: Classification, unsupported: Map<Change, number>) {
  const visible = new Set<string>()
  const hidden = new Map<string, 'binary' | 'oversized' | 'generated' | 'unsupported'>()
  const totals = { generated: 0, binary: 0, oversized: 0, unsupported: 0 }
  for (const change of history) {
    totals.unsupported += unsupported.get(change) ?? 0
    const updates: Change['updates'] = []
    for (const [path, id] of change.updates) {
      const previous = hidden.get(path)
      if (previous) {
        totals[previous]--
        hidden.delete(path)
      }
      const kind = !id ? null : generatedPath(path) ? 'generated' : kindFor(path, kinds.get(id))
      if (kind === undefined) throw new UserError('无法确认源码对象的类型，请检查本地历史是否完整。')
      if (kind && kind !== 'visible') {
        totals[kind]++
        hidden.set(path, kind)
      }
      if (kind === 'visible') {
        if (visible.has(path)) change.meta.edited++
        else change.meta.added++
        visible.add(path)
        updates.push([path, id])
      } else if (visible.delete(path)) {
        change.meta.removed++
        updates.push([path, ''])
      }
    }
    change.updates = updates
    change.excludedGenerated = totals.generated
    change.omissions = { binary: totals.binary, oversized: totals.oversized, unsupported: totals.unsupported }
  }
  return history
}

// Git sends complete blobs. Keep historical reads in bounded batches and only
// decode a small prefix for classification, even when a branch spans many GiB.
export async function* sourceBlobs(
  dir: string,
  ids: string[],
  mode: 'headers' | 'source',
  known?: Classification,
  measured?: Map<string, number>,
) {
  if (!ids.length) return
  if (ids.some((id) => !oid.test(id))) throw new Error('Invalid object id')
  const sizes = (
    await git(dir, ['cat-file', '--batch-check=%(objecttype) %(objectsize)'], ids.join('\n') + '\n')
  )
    .toString()
    .trimEnd()
    .split('\n')
  const batches: string[][] = []
  let total = 0,
    batchBytes = 0
  ids.forEach((id, index) => {
    const [type, size] = sizes[index].split(' ')
    if (type !== 'blob') throw new UserError('本地缺少部分 Git 对象。')
    if (Number(size) > MAX_BYTES) {
      known?.set(id, 'oversized')
      return
    }
    measured?.set(id, Number(size))
    total += Number(size)
    if (!batches.length || batchBytes + Number(size) > 8 * MAX_BYTES || batches.at(-1)!.length >= 4096) {
      batches.push([])
      batchBytes = 0
    }
    batchBytes += Number(size)
    batches.at(-1)!.push(id)
  })
  if (mode === 'source' && total > 96 * MAX_BYTES)
    throw new UserError('当前版本的源码超过 96 MiB，请指定较小的目录。')
  for (const batch of batches) {
    const buf = await git(dir, ['cat-file', '--batch'], batch.join('\n') + '\n')
    let offset = 0
    for (const id of batch) {
      const end = buf.indexOf(10, offset)
      const [hash, type, size] = buf.toString('ascii', offset, end).split(' ')
      if (hash !== id || type !== 'blob') throw new UserError('本地缺少部分 Git 对象。')
      const bytes = buf.subarray(end + 1, end + 1 + Number(size))
      if (bytes.includes(0)) known?.set(id, 'binary')
      else yield { id, bytes }
      offset = end + 2 + Number(size)
    }
  }
}

export async function readBlobs(dir: string, ids: string[]) {
  const data = new Map<string, string>()
  for await (const { id, bytes } of sourceBlobs(dir, ids, 'source')) data.set(id, bytes.toString('utf8'))
  return data
}

/**
 * Map every reachable, non-merge edit to the earliest visible mainline
 * commit that contains it. Topological order visits all children before a
 * parent, even for skewed author dates and branches merged more than once.
 * Header classification is shared with readHistory, so ignored generated
 * work and permission-only diffs never produce activity.
 */
async function contributions(
  root: string,
  changes: Change[],
  known: Classification,
  sizes: Map<string, number>,
  scope: string,
) {
  const columns = changes.map(() => [] as Contribution[])
  const integrated = new Map<string, number>()
  const candidates = new Set<string>()
  for (const [i, c] of changes.entries()) {
    integrated.set(c.meta.id, i)
    for (const [path, id] of c.updates) if (id) candidates.add(path)
  }
  const head = changes.at(-1)?.meta.id
  if (!head || !oid.test(head)) throw new UserError('找不到分支历史。')
  const raw = await git(root, [
    'log',
    '--topo-order',
    // Keep the full ancestry for integration dates while limiting the raw
    // file changes to the selected directory, even in a large monorepo.
    ...(scope ? ['--full-history', '--sparse'] : []),
    '--root',
    '--diff-merges=off',
    '--find-renames=60%',
    '-l1500',
    '--no-textconv',
    '--no-ext-diff',
    '--no-abbrev',
    '--raw',
    '-z',
    '--format=@%H%x00%P%x00%an',
    head,
    '--',
    ...(scope ? [':(literal)' + scope + '/'] : []),
  ])
  const pending = new Map<string, { path: string; entry: Contribution }[]>()
  let cursor = 0,
    entry: Contribution | undefined
  const field = () => {
    const end = raw.indexOf(0, cursor)
    if (end === -1) throw new UserError('贡献记录格式异常。')
    const text = raw.toString('utf8', cursor, end)
    cursor = end + 1
    return text
  }
  while (cursor < raw.length) {
    const token = field().trimStart()
    if (token[0] === '@') {
      const id = token.slice(1)
      const parents = field().split(' ').filter(Boolean),
        author = field()
      const i = integrated.get(id)
      if (i === undefined) throw new UserError('分支归属信息不完整。')
      integrated.delete(id)
      for (const parent of parents) integrated.set(parent, Math.min(i, integrated.get(parent) ?? Infinity))
      entry = parents.length < 2 ? { author, paths: [] } : undefined
      if (entry) columns[i].push(entry)
    } else if (token[0] === ':') {
      const [, mode, before, id, status] = token.slice(1).split(' ')
      const first = field()
      const path = status.startsWith('R') ? field() : first
      if (!entry || !candidates.has(path)) continue
      if (!regular(mode) || id === before) continue
      if (known.has(id)) {
        if (kindFor(path, known.get(id)) === 'visible') entry.paths.push(path)
      } else {
        if (!pending.has(id)) pending.set(id, [])
        pending.get(id)!.push({ path, entry })
      }
    }
  }
  for await (const { id, bytes } of sourceBlobs(root, [...pending.keys()], 'headers', known, sizes)) {
    const kind = classify(bytes)
    known.set(id, kind)
    for (const { path, entry } of pending.get(id)!)
      if (kindFor(path, kind) === 'visible') entry.paths.push(path)
  }
  return columns.map((rows) => rows.filter((c) => c.paths.length))
}

/** Use only full object IDs. Secondary history is read on demand and never checked out. */
function comparisons(root: string, scope: string) {
  async function log(id: string, range: string[]) {
    if (!oid.test(id)) throw new UserError('找不到该提交。')
    const raw = await git(root, [
      'log',
      '--topo-order',
      '--reverse',
      '-z',
      '--format=%H%x00%ct%x00%an%x00%s%x00%P',
      ...range,
      '--',
    ])
    const tokens = raw.toString('utf8').split('\0')
    const entries: LogEntry[] = []
    for (let i = 0; i + 4 < tokens.length; i += 5) {
      entries.push({
        id: tokens[i],
        time: Number(tokens[i + 1]),
        author: tokens[i + 2],
        message: tokens[i + 3],
        parents: tokens[i + 4].split(' ').filter(Boolean),
      })
    }
    return entries
  }
  return {
    async assertReachable(id: string, head: string) {
      if (!oid.test(id) || !oid.test(head)) throw new UserError('请使用完整的提交编号。')
      await git(root, ['merge-base', '--is-ancestor', id, head]).catch(() => {
        throw new UserError('该提交不在所选分支中。')
      })
    },
    async commit(id: string) {
      return (await log(id, ['-1', id]))[0]
    },
    async merged(id: string) {
      return (await log(id, [id, '^' + id + '^1'])).filter((entry) => entry.id !== id)
    },
    async differences(left: string, right: string) {
      if (!oid.test(left) || !oid.test(right)) throw new UserError('请选取两个有效提交。')
      const raw = await git(root, [
        'diff-tree',
        '--no-commit-id',
        '-r',
        '-z',
        '--raw',
        '--find-renames=60%',
        '-l1500',
        '--no-abbrev',
        '--no-ext-diff',
        '--no-textconv',
        left,
        right,
        '--',
        ...(scope ? [':(literal)' + scope + '/'] : []),
      ])
      const fields = raw.toString('utf8').split('\0')
      const moves = new Map<string, string>(),
        modes = new Set<string>()
      for (let i = 0; i < fields.length - 1; ) {
        const [a, b, , , kind] = fields[i++].slice(1).split(' ')
        const first = fields[i++]
        const last = kind?.startsWith('R') ? fields[i++] : first
        if (!regular(a) || !regular(b)) continue
        if (last !== first) moves.set(last, first)
        if (a !== b) modes.add(last)
      }
      return { moves, modes }
    },
  }
}

export async function localProject(path: string, folder = ''): Promise<Project> {
  if (!path.trim()) throw new UserError('请输入本地仓库路径。')
  const expanded = path.trim().replace(/^~(?=\/)/, homedir())
  if (!isAbsolute(expanded)) throw new UserError('请填写绝对路径，或使用 ~/project 这样的路径。')
  const dir = await realpath(expanded).catch(() => '')
  if (!dir || !(await stat(dir)).isDirectory()) throw new UserError('找不到该目录，请检查路径和访问权限。')
  const scope = folder
    .trim()
    .replace(/^\.?\//, '')
    .replace(/\/+$/, '')
  if (scope.split('/').includes('..') || scope.includes('\0'))
    throw new UserError('源码目录应为仓库内的相对路径。')
  const bare = (await git(dir, ['rev-parse', '--is-bare-repository'])).toString().trim() === 'true'
  const root = bare ? dir : (await git(dir, ['rev-parse', '--show-toplevel'])).toString().trim()
  const refs = (
    await git(root, [
      'for-each-ref',
      '--sort=-committerdate',
      '--format=%(refname)%00%(objectname)%00%(HEAD)%00%(symref)%00%(*objectname)',
      'refs/heads',
      'refs/remotes',
      'refs/tags',
    ])
  ).toString()
  const branches = new Map<string, string>()
  const tags = new Map<string, string>()
  let current = ''
  for (const row of refs.split('\n')) {
    const [ref, hash, star, symbolic, peeled] = row.split('\0')
    if (!ref || symbolic || !oid.test(hash)) continue
    if (ref.startsWith('refs/tags/')) {
      const name = ref.slice('refs/tags/'.length)
      if (/^v?\d+\.\d+(?:\.\d+)?$/i.test(name)) tags.set(peeled || hash, name)
      continue
    }
    const remote = ref.startsWith('refs/remotes/')
    const short = ref.replace(/^refs\/(heads|remotes)\//, '')
    branches.set(remote ? 'remotes/' + short : short, hash)
    if (star === '*') current = short
  }
  if (!current) {
    const head = (await git(root, ['rev-parse', '--verify', 'HEAD']).catch(() => '')).toString().trim()
    if (oid.test(head)) {
      current = 'HEAD · ' + head.slice(0, 7)
      branches.set(current, head)
    }
  }
  if (!branches.size) throw new UserError('这个仓库还没有提交，请在首次提交后再打开。')
  const shallow = (await git(root, ['rev-parse', '--is-shallow-repository'])).toString().trim() === 'true'
  const generated: Classification = new Map()
  const sizes = new Map<string, number>()
  return {
    name: basename(root).replace(/\.git$/, ''),
    current: current || [...branches.keys()][0],
    branches,
    tags,
    shallow,
    scope,
    demo: false,
    worktree: bare ? undefined : { root, known: generated },
    sizes,
    ...comparisons(root, scope),
    contributions: (changes) => contributions(root, changes, generated, sizes, scope),
    history: (head) => readHistory(root, head, scope, generated, sizes),
    manifests: manifestReader(root, git, readBlobs),
    blobs: (ids) => readBlobs(root, ids),
  }
}

export function applyChange(tree: Map<string, string>, change: Change) {
  for (const [path, id] of change.updates) {
    if (id) tree.set(path, id)
    else tree.delete(path)
  }
}

/** Store a sparse index rather than a full file tree for every single commit. */
export class Timeline {
  changes: Change[]
  readonly moves = new Map<number, Map<string, string>>()
  private checkpoints = new Map<number, Map<string, string>>()
  private last = -1
  private tree = new Map<string, string>()

  constructor(changes: Change[]) {
    if (!changes.length) throw new UserError('没有找到该分支或目录的提交。')
    this.changes = changes
    const tree = new Map<string, string>()
    this.checkpoints.set(-1, new Map())
    const step = Math.max(128, Math.ceil(changes.length / 48))
    changes.forEach((entry, i) => {
      // Never carry a file through an excluded or missing revision.
      if (entry.meta.removed && entry.meta.added) {
        const lost = new Map<string, string | null>(),
          found = new Map<string, string | null>()
        const removed = new Set<string>(),
          added = new Set<string>()
        for (const [path, id] of entry.updates) {
          if (id && tree.has(path)) continue
          const hash = id || tree.get(path)
          if (!hash) continue
          const pool = id ? found : lost
          if (id) added.add(path)
          else removed.add(path)
          pool.set(hash, pool.has(hash) ? null : path)
        }
        const pairs = new Map<string, string>()
        for (const [from, to] of entry.moves ?? []) {
          if (!removed.has(from) || !added.has(to)) continue
          const previous = tree.get(from)!
          if (lost.get(previous) === null || found.get(previous) === null) continue
          pairs.set(to, from)
        }
        const used = new Set(pairs.values())
        for (const [hash, to] of found) {
          const from = lost.get(hash)
          if (to && from && !used.has(from) && !pairs.has(to)) pairs.set(to, from)
        }
        if (pairs.size) this.moves.set(i, pairs)
      }
      applyChange(tree, entry)
      if (i % step === step - 1) this.checkpoints.set(i, new Map(tree))
    })
  }

  configAt(index: number) {
    const result = new Map<string, string>()
    for (let i = 0; i <= index; i++)
      for (const [name, id] of this.changes[i].configs ?? []) {
        if (id) result.set(name, id)
        else result.delete(name)
      }
    return result
  }

  at(index: number) {
    if (!Number.isInteger(index) || index < 0 || index >= this.changes.length)
      throw new UserError('提交编号不存在。')
    let start = -1
    for (const key of this.checkpoints.keys()) if (key <= index) start = key
    if (this.last > index || this.last < start) {
      this.last = start
      this.tree = new Map(this.checkpoints.get(start))
    }
    while (this.last < index) applyChange(this.tree, this.changes[++this.last])
    return new Map(this.tree)
  }
}
