import { createHash, hash } from 'node:crypto'
import { constants } from 'node:fs'
import { lstat, open, realpath } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { base, folder, type Preview } from '../shared/model.ts'
import { City } from './city.ts'
import {
  classify,
  git,
  kindFor,
  localProject,
  MAX_BYTES,
  sourceBlobs,
  UserError,
  type Change,
  type Classification,
  type Project,
} from './git.ts'
import { generatedPath } from './generated.ts'
import { extensionless, inScope, language } from './languages.ts'
import { manifestNames, manifestSet } from './manifests.ts'

type Tree = Map<string, string>
interface Layer {
  files: Tree
  configs: Tree
  modes: Tree
  generated: number
  omissions: { binary: number; oversized: number; unsupported: number }
}
const layer = (): Layer => ({
  files: new Map(),
  configs: new Map(),
  modes: new Map(),
  generated: 0,
  omissions: { binary: 0, oversized: 0, unsupported: 0 },
})
interface Candidate {
  path: string
  config: boolean
  source: boolean
  inside: boolean
  generated: boolean
  intent?: boolean
  index?: { id: string; mode: string; skip: boolean }
}
type Kind = NonNullable<ReturnType<Classification['get']>>
interface LocalFile {
  stamp: string
  size: number
  kind: Kind
  mode: string
  id: string
  body?: string
}
const sourceMode = (mode: string) => mode === '100644' || mode === '100755'
const sourceLimit = 96 * MAX_BYTES
const refreshError = '文件正在写入，请稍后刷新工作区。'

function selected(path: string, scope: string) {
  if (
    !path ||
    path.endsWith('/') ||
    path.includes('\ufffd') ||
    path.split('/').some((p) => !p || p === '..' || p === '.' || p.toLowerCase() === '.git')
  )
    return
  const inside = inScope(path, scope)
  const dir = folder(path)
  const config =
    manifestNames.includes(base(path)) &&
    (inside || (!!scope && (dir === '.' || scope.startsWith(dir + '/'))))
  if (!inside && !config) return
  const source = inside && (!!language(path) || extensionless(path))
  return { path, config, source, inside, generated: generatedPath(path) }
}

/** ls-files enumerates the index and honours Git's ignore rules for new files.
 * Never invoke a working-tree filter, refresh the index, or create a Git object. */
async function inventory(root: string, scope: string) {
  const paths: string[] = []
  if (scope) {
    paths.push(':(literal)' + scope + '/')
    let prefix = ''
    for (const dir of scope.split('/')) {
      for (const name of manifestNames) paths.push(':(literal)' + prefix + name)
      prefix += dir + '/'
    }
  }
  const [tracked, others] = await Promise.all([
    git(root, ['ls-files', '--stage', '-v', '-z', '--', ...paths]),
    git(root, ['ls-files', '--others', '--exclude-standard', '-z', '--', ...paths]),
  ])
  const candidates = new Map<string, Candidate>()
  for (const row of tracked.toString().split('\0')) {
    if (!row) continue
    const split = row.indexOf('\t')
    const [flag, mode, id, stage] = row.slice(0, split).split(' ')
    const path = row.slice(split + 1)
    const item = selected(path, scope)
    if (!item || !sourceMode(mode)) continue
    if (stage !== '0') throw new UserError('暂存区有未解决的合并冲突，请解决后再刷新。')
    candidates.set(path, { ...item, index: { id, mode, skip: flag.toUpperCase() === 'S' } })
  }
  for (const path of others.toString().split('\0')) {
    const item = selected(path, scope)
    if (item && !candidates.has(path)) candidates.set(path, item)
  }
  return [...candidates.values()].sort((a, b) => (a.path < b.path ? -1 : 1))
}

async function headAt(root: string) {
  const [id, ref, index] = (
    await git(root, ['rev-parse', 'HEAD', '--symbolic-full-name', 'HEAD', '--git-path', 'index'])
  )
    .toString()
    .trimEnd()
    .split('\n')
  const info = await lstat(resolve(root, index), { bigint: true }).catch(() => undefined)
  const stamp = info ? [info.dev, info.ino, info.size, info.ctimeNs].join(':') : ''
  return {
    id,
    stamp,
    branch: ref === 'HEAD' ? 'HEAD · ' + id.slice(0, 7) : ref?.replace(/^refs\/heads\//, ''),
  }
}

async function modesAt(root: string, id: string, scope: string) {
  if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(id)) throw new UserError('找不到工作区的基准版本。')
  const raw = await git(root, [
    'ls-tree',
    '-r',
    '-z',
    id,
    '--',
    ...(scope ? [':(literal)' + scope + '/'] : []),
  ])
  const modes: Tree = new Map()
  for (const row of raw.toString().split('\0')) {
    const mode = row.slice(0, 6)
    if (sourceMode(mode)) modes.set(row.slice(row.indexOf('\t') + 1), mode)
  }
  return modes
}

function include(output: Layer, item: Candidate, id: string, mode: string, kind: Kind, size: number) {
  const { path, config, source, inside } = item
  if (config && (kind === 'visible' || kind === 'script') && size <= 256 * 1024) output.configs.set(path, id)
  if (!inside) return
  if (!source) {
    output.omissions.unsupported++
    return
  }
  const visibility = kindFor(path, kind)
  if (visibility === 'visible') {
    output.files.set(path, id)
    output.modes.set(path, mode)
  } else if (visibility === 'generated') output.generated++
  else if (visibility) output.omissions[visibility]++
}

function delta(before: Tree, after: Tree, modes?: [Tree, Tree]) {
  const result: Change['updates'] = []
  for (const [path, id] of after) {
    if (before.get(path) !== id || (modes && modes[0].get(path) !== modes[1].get(path)))
      result.push([path, id])
  }
  for (const path of before.keys()) if (!after.has(path)) result.push([path, ''])
  return result
}
function version(preview: Preview, parent: string, before: Layer, after: Layer, untracked?: number): Change {
  const updates = delta(before.files, after.files, [before.modes, after.modes])
  const configs = delta(before.configs, after.configs)
  const stamp = hash(
    'sha256',
    JSON.stringify([
      parent,
      updates,
      configs,
      updates.map(([p]) => after.modes.get(p)),
      after.generated,
      after.omissions,
      untracked,
    ]),
  )
  const meta: Change['meta'] = {
    preview,
    id: preview + '-' + stamp,
    parents: [parent],
    message: preview === 'index' ? '暂存区' : '工作区',
    author: '本地预览',
    time: Math.floor(Date.now() / 1000),
    added: 0,
    edited: 0,
    removed: 0,
    untracked,
    configs: configs.length ? configs.map(([name]) => name) : undefined,
  }
  for (const [p, id] of updates) {
    if (!id) meta.removed++
    else if (before.files.has(p)) meta.edited++
    else meta.added++
  }
  return { meta, updates, configs, excludedGenerated: after.generated, omissions: after.omissions }
}
/** Check the parent once per directory, reject symlinks, and compare the open
 * descriptor with the file observed before the read. Cache content only while
 * the stamp still matches. No pending editor changes are read from an index. */
function diskReader(root: string, head: string, previous: Map<string, LocalFile>, fileMode: boolean) {
  const dirs = new Map<string, Promise<boolean>>()
  const cache = new Map<string, LocalFile>()
  let used = 0
  const missing = (error: unknown) => {
    if (['ENOTDIR', 'ENOENT', 'ELOOP'].includes((error as NodeJS.ErrnoException).code ?? '')) return
    throw new UserError('部分工作区文件暂时无法读取，请检查访问权限并刷新。')
  }
  async function read(item: Candidate): Promise<LocalFile | undefined> {
    const { path, index } = item
    const full = join(root, path)
    const dir = dirname(full)
    if (!dirs.has(dir))
      dirs.set(
        dir,
        realpath(dir)
          .then((p) => p === dir, missing)
          .then(Boolean),
      )
    if (!(await dirs.get(dir))) return
    const info = await lstat(full, { bigint: true }).catch(missing)
    if (!info?.isFile()) return
    const size = Number(info.size)
    const mode = fileMode ? (Number(info.mode) & 0o100 ? '100755' : '100644') : (index?.mode ?? '100644')
    const stamp = [info.dev, info.ino, info.size, info.ctimeNs, info.mtimeNs, mode, index?.id].join(':')
    const old = previous.get(path)
    if (old?.stamp === stamp) {
      cache.set(path, old)
      if (old.body !== undefined) used += old.size
      if (used > sourceLimit) throw new UserError('工作区改动超过 96 MiB，请选择较小的源码目录。')
      return old
    }
    const file: LocalFile = { stamp, mode, size, id: '', kind: 'visible' }
    if (item.generated) file.kind = 'generated'
    else if (size > MAX_BYTES) file.kind = 'oversized'
    else if (item.source || item.config) {
      const handle = await open(
        full,
        constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0),
      ).catch(missing)
      if (!handle) return
      try {
        const opened = await handle.stat({ bigint: true })
        if (
          !opened.isFile() ||
          opened.ino !== info.ino ||
          opened.dev !== info.dev ||
          opened.ctimeNs !== info.ctimeNs
        )
          throw new UserError(refreshError)
        const bytes = Buffer.alloc(size)
        let offset = 0
        while (offset < size) {
          const { bytesRead } = await handle.read(bytes, offset, size - offset, offset)
          if (!bytesRead) throw new UserError(refreshError)
          offset += bytesRead
        }
        if ((await handle.stat({ bigint: true })).ctimeNs !== info.ctimeNs) throw new UserError(refreshError)
        file.id = createHash(head.length === 64 ? 'sha256' : 'sha1')
          .update('blob ' + size + '\0')
          .update(bytes)
          .digest('hex')
        file.kind = bytes.includes(0) ? 'binary' : classify(bytes)
        if (
          file.id !== index?.id &&
          (file.kind === 'visible' || file.kind === 'script') &&
          ((item.source && kindFor(path, file.kind) === 'visible') || (item.config && size <= 256 * 1024))
        ) {
          used += size
          if (used > sourceLimit) throw new UserError('工作区改动超过 96 MiB，请选择较小的源码目录。')
          file.body = bytes.toString('utf8')
        }
      } finally {
        await handle.close()
      }
    }
    cache.set(path, file)
    return file
  }
  return { cache, read }
}

function overlayProject(
  base: Project,
  views: Map<string, Layer>,
  bodies: Tree,
  sizes: Map<string, number>,
  head: string,
  committed: Layer,
): Project {
  const { root } = base.worktree!
  const blobs: Project['blobs'] = async (ids) => {
    const data = await base.blobs(ids.filter((id) => !bodies.has(id)))
    for (const id of ids) if (bodies.has(id)) data.set(id, bodies.get(id)!)
    return data
  }
  const modes = async (id: string) =>
    views.get(id)?.modes ?? (id === head ? committed.modes : await modesAt(root, id, base.scope))
  return {
    ...base,
    blobs,
    sizes,
    async manifests(id, paths) {
      const view = views.get(id)
      if (!view) return base.manifests!(id, paths)
      return manifestSet(paths, async (wanted) => {
        const names = wanted.filter((p) => view.configs.has(p))
        const data = await blobs([...new Set(names.map((p) => view.configs.get(p)!))])
        const files = new Map<string, string>()
        for (const name of names) {
          const raw = data.get(view.configs.get(name)!)
          if (raw !== undefined) files.set(name, raw)
        }
        return files
      })
    },
    async differences(a, b) {
      if (!views.has(a) && !views.has(b)) return base.differences!(a, b)
      const [left, right] = await Promise.all([modes(a), modes(b)])
      return {
        moves: new Map(),
        modes: new Set([...right].filter(([p, m]) => left.has(p) && left.get(p) !== m).map(([p]) => p)),
      }
    },
  }
}

/** Each refresh either reuses the immutable old city or returns a fresh
 * session. A diff or source request in flight keeps its original contents. */
export class Workspace {
  base: City
  private pending?: Promise<City>
  private latest?: City
  private cache = new Map<string, LocalFile>()
  private initial?: Promise<{ committed: Layer; fileMode: boolean }>
  constructor(base: City) {
    if (!base.project.worktree || !base.revision.canPreview || base.revision.workspace)
      throw new UserError('请在本地仓库当前检出的分支上开启工作区预览。')
    this.base = base
  }
  refresh() {
    this.pending ??= this.read()
      .catch((e) => {
        // Git or an editor can replace a file while we scan. Capture a
        // consistent second snapshot before asking for a manual refresh.
        if (e instanceof UserError && e.message === refreshError) return this.read()
        throw e
      })
      .finally(() => {
        this.pending = undefined
      })
    return this.pending
  }
  private async read() {
    const { root } = this.base.project.worktree!
    const { id, branch, stamp } = await headAt(root)
    if (branch !== this.base.revision.branch) throw new UserError('本地已切换分支，请重新打开仓库。')
    if (id !== this.base.project.branches.get(branch)) {
      const project = await localProject(root, this.base.project.scope)
      if (project.current !== branch || project.branches.get(branch) !== id) throw new UserError(refreshError)
      this.base = await City.open(project, branch, this.base.revision.theme)
      this.initial = undefined
    }
    const { project, timeline } = this.base
    const { known } = project.worktree!
    this.initial ??= Promise.all([
      modesAt(root, id, project.scope),
      git(root, ['config', '--type=bool', '--default=true', '--get', 'core.filemode']),
    ])
      .then(([modes, flag]) => {
        const last = timeline.changes.length - 1
        const committed = { ...layer(), files: timeline.at(last), configs: timeline.configAt(last), modes }
        return { committed, fileMode: flag.toString().trim() !== 'false' }
      })
      .catch((e) => {
        this.initial = undefined
        throw e
      })
    const [{ committed, fileMode }, list] = await Promise.all([this.initial, inventory(root, project.scope)])
    const empty = hash(id.length === 64 ? 'sha256' : 'sha1', 'blob 0\0')
    const possible = list.filter((p) => p.index?.id === empty && !committed.modes.has(p.path))
    if (possible.length) {
      const raw = await git(root, [
        'diff',
        '--cached',
        '--ita-invisible-in-index',
        '--name-only',
        '--no-ext-diff',
        '--no-textconv',
        '--no-renames',
        '--diff-filter=A',
        '-z',
        id,
        '--',
      ])
      const added = new Set(raw.toString().split('\0'))
      for (const item of possible)
        if (!added.has(item.path)) {
          item.intent = true
          delete item.index
        }
    }
    const staged = layer(),
      working = layer()
    const missing = new Set<string>()
    for (const { index, generated, config, source } of list) {
      if (index && !generated && (config || source) && !known.has(index.id)) missing.add(index.id)
    }
    for await (const entry of sourceBlobs(root, [...missing], 'headers', known, project.sizes))
      known.set(entry.id, classify(entry.bytes))
    const reader = diskReader(root, id, this.cache, fileMode)
    const sizes = new Map(project.sizes)
    const bodies: Tree = new Map()
    let untracked = 0
    // Bound simultaneously open file handles. Keep tree iteration deterministic
    // even when file reads finish in a different order on different disks.
    for (let i = 0; i < list.length; i += 32) {
      const batch = list.slice(i, i + 32)
      const contents = await Promise.all(
        batch.map((item) => (item.index?.skip ? undefined : reader.read(item))),
      )
      for (const [j, item] of batch.entries()) {
        const { path, index } = item
        if (index) {
          const kind = item.generated ? 'generated' : (known.get(index.id) ?? 'visible')
          const size = sizes.get(index.id) ?? 0
          include(staged, item, index.id, index.mode, kind, size)
          if (index.skip) {
            include(working, item, index.id, index.mode, kind, size)
            continue
          }
        }
        const file = contents[j]
        if (!file) continue
        include(working, item, file.id, file.mode, file.kind, file.size)
        if (!item.intent && !index && (working.files.has(path) || working.configs.has(path))) untracked++
        if (file.body !== undefined) {
          bodies.set(file.id, file.body)
          sizes.set(file.id, file.size)
        }
      }
    }
    const finalHead = await headAt(root)
    if (finalHead.id !== id || finalHead.branch !== branch || finalHead.stamp !== stamp)
      throw new UserError(refreshError)
    const a = version('index', id, committed, staged)
    const b = version('worktree', a.meta.id, staged, working, untracked)
    this.cache = reader.cache
    if (this.latest && this.latest.revision.commits.at(-1)?.id === b.meta.id) return this.latest
    const views = new Map([
      [a.meta.id, staged],
      [b.meta.id, working],
    ])
    const overlay = overlayProject(project, views, bodies, sizes, id, committed)
    const next = await this.base.preview(overlay, a, b)
    if (this.latest) next.revision.workspace = this.latest.revision.workspace
    this.latest = next
    return next
  }
}
