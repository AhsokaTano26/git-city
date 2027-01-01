import type {
  DocumentContent,
  Excerpt,
  Edit,
  FileChange,
  Revision,
  Snapshot,
  SourceFile,
} from '../shared/model.ts'
import { Timeline, UserError } from './git.ts'
import { chapters } from './story.ts'
import type { Change, Project } from './git.ts'
import { language } from './languages.ts'
import { document } from './notebooks.ts'
import { routineIndex } from './routines.ts'
import { connect, parseFile } from './analysis.ts'
import type { Parsed } from './analysis.ts'
import { randomUUID } from 'node:crypto'
import { boundedSet } from '../shared/cache.ts'
import type { Theme } from '../shared/model.ts'
import { Parcels, maxBuildings } from '../shared/parcels.ts'
import { MAX_BYTES } from './git.ts'

const registries = new WeakMap<Project, Promise<Parcels>>()
const parsedByProject = new WeakMap<Project, Map<string, Parsed>>()
// Equal blobs can be a header in one directory and a script in another.
const sourceKey = (path: string, hash: string) =>
  hash + ':' + (language(path) ?? 'script') + ':' + (path.match(/\.[^./]+$/)?.[0] ?? '')
const isGoEntry = (info: Parsed) =>
  !!info.go && !info.go.toolOnly && info.go.pkg === 'main' && info.go.functions.has('main')
const entryHint = (info: Parsed, path: string, entries?: Set<string>) =>
  info.go ? isGoEntry(info) : entries?.has(path) ? true : info.entry
const totalBytes = (project: Project, tree: Map<string, string>) =>
  [...new Set(tree.values())].reduce((n, id) => n + (project.sizes?.get(id) ?? 0), 0)

function cacheFor(project: Project) {
  if (!parsedByProject.has(project)) parsedByProject.set(project, new Map())
  return parsedByProject.get(project)!
}
function ledgerFor(project: Project, head: string, timeline: Timeline) {
  const old = registries.get(project)
  if (old) return old
  const pending = (async () => {
    const anchor =
      project.branches.get('main') ?? project.branches.get('master') ?? project.branches.get(project.current)!
    const changes = anchor === head ? timeline.changes : await project.history(anchor)
    const baseline = changes.length ? new Timeline(changes) : timeline
    const tip = baseline.at(baseline.changes.length - 1)
    const scope = project.demo ? '' : project.scope
    const paths = tip.size <= maxBuildings ? [...tip.keys()] : []
    // Give confirmed executables the central plot even if their file name is unconventional.
    const hints = new Map<string, boolean>()
    if (paths.length && project.manifests && totalBytes(project, tip) <= 96 * MAX_BYTES) {
      const cache = cacheFor(project)
      const candidates = paths.filter((p) =>
        /\.(go|pyw?|java|kt|cs|swift|dart|rs|scala|c|m|mm|cc|cpp|cxx|vb|rb|zig|fsx?|hs|f(?:or|77|90|95|03|08|18)?|groovy|jl|gleam|erl|exs?|pas|dpr|asm|s|sh|bash)$/i.test(
          p,
        ),
      )
      const need = [...new Set(candidates.map((p) => tip.get(p)!))]
      const [bodies, config] = await Promise.all([
        project.blobs(need),
        project.manifests(baseline.changes.at(-1)!.meta.id, paths),
      ])
      for (const path of candidates) {
        const id = tip.get(path)!,
          key = sourceKey(path, id)
        const source = bodies.get(id)
        if (source === undefined) continue
        if (
          !path.endsWith('.go') &&
          !/main|UIApplicationMain|NSApplicationMain|__FILE__|EntryPoint|\bprogram\s|\b_?start:/i.test(
            source,
          ) &&
          !/\/(?:main|program)\./i.test('/' + path)
        )
          continue
        const info = cache.get(key) ?? (await parseFile(path, source))
        const entry = entryHint(info, path, config.entries)
        if (entry !== undefined) hints.set(path, entry)
        boundedSet(cache, key, info, 5000)
      }
      for (const path of config.entries) if (!hints.has(path)) hints.set(path, true)
    }
    const ledger = Parcels.registry(paths, scope, hints)
    // Reserve extinct paths as well, so switching the first branch opened
    // after a reload cannot move shared buildings.
    new Parcels(baseline.changes, scope, undefined, ledger)
    return ledger
  })()
  registries.set(project, pending)
  pending.catch(() => registries.delete(project))
  return pending
}

interface Analyzed {
  snapshot: Snapshot
  occurrences: Map<string, DocumentContent['occurrences']>
}

export class City {
  private parcels: Parcels
  timeline: Timeline
  revision: Revision
  project: Project
  private parsed: Map<string, Parsed>
  private recent = new Map<number, Analyzed>()
  private pending = new Map<number, Promise<Analyzed>>()

  static async open(project: Project, branch = project.current, theme: Theme = 'auto', anchor?: string) {
    const hash = project.branches.get(branch)
    if (!hash) throw new UserError('找不到该分支。')
    if (anchor && anchor !== hash) {
      if (!project.assertReachable) throw new UserError('离线示例只提供已打包的主线提交。')
      await project.assertReachable(anchor, hash)
    }
    let changes = await project.history(anchor ?? hash)
    // Path-limited git log can omit an explicitly selected merge parent.
    // Preserve its actual SHA and metadata with the unchanged scoped tree.
    if (anchor && project.scope && changes.at(-1)?.meta.id !== anchor && project.commit) {
      const meta = await project.commit(anchor)
      const last = changes.at(-1)
      changes = [
        ...changes,
        {
          meta: { ...meta, added: 0, edited: 0, removed: 0 },
          updates: [],
          excludedGenerated: last?.excludedGenerated,
          omissions: last?.omissions,
        },
      ]
    }
    const timeline = new Timeline(changes)
    const city = new City(
      project,
      branch,
      timeline,
      theme,
      await ledgerFor(project, anchor ?? hash, timeline),
    )
    if (anchor) city.revision.anchor = anchor
    else if (project.worktree && project.current === branch) city.revision.canPreview = true
    return city
  }

  async preview(project: Project, staged: Change, working: Change) {
    const { branch, theme, chapters, session } = this.revision
    if (!this.revision.canPreview || this.revision.workspace)
      throw new UserError('只有本地检出的分支可以开启工作区预览。')
    const ledger = await ledgerFor(this.project, this.project.branches.get(branch)!, this.timeline)
    const history = this.timeline.changes
    const tip = history.at(-1)!
    const head = this.project.branches.get(branch)!
    const changes = [...history]
    // A scoped log can end at a much earlier commit. Display the true
    // checkout as the baseline without inventing any additional edits.
    if (tip.meta.id !== head && project.commit) {
      const meta = await project.commit(head)
      changes.push({
        meta: { ...meta, added: 0, edited: 0, removed: 0 },
        updates: [],
        excludedGenerated: tip.excludedGenerated,
        omissions: tip.omissions,
      })
    }
    const timeline = new Timeline([...changes, staged, working])
    const city = new City(project, branch, timeline, theme ?? 'auto', ledger, chapters)
    city.parsed = this.parsed
    city.revision.workspace = session
    return city
  }

  private constructor(
    project: Project,
    branch: string,
    timeline: Timeline,
    theme: Theme,
    ledger: Parcels,
    milestones?: Revision['chapters'],
  ) {
    this.project = project
    this.parsed = cacheFor(project)
    this.timeline = timeline
    this.parcels = new Parcels(timeline.changes, project.demo ? '' : project.scope, undefined, ledger)
    this.revision = {
      theme,
      session: randomUUID(),
      demo: project.demo,
      scope: project.scope,
      name: project.name,
      branch,
      branches: [...project.branches.keys()],
      shallow: project.shallow,
      commits: timeline.changes.map((c) => c.meta),
      chapters: milestones ?? chapters(timeline.changes, project.tags),
      canPickDirectory: process.platform === 'darwin',
    }
  }

  private analyze(index: number): Promise<Analyzed> {
    const cached = this.recent.get(index)
    if (cached) return Promise.resolve(cached)
    const pending = this.pending.get(index)
    if (pending) return pending
    const request = this.read(index)
      .then((result) => {
        boundedSet(this.recent, index, result, result.snapshot.files.length > 600 ? 3 : 10)
        return result
      })
      .finally(() => this.pending.delete(index))
    this.pending.set(index, request)
    return request
  }

  private async read(index: number): Promise<Analyzed> {
    const change = this.timeline.changes[index]
    const previous = index > 0 && change?.updates.length ? this.timeline.at(index - 1) : null
    const tree = this.timeline.at(index)
    const edits: Edit[] = change.updates.map(([path, id]) => ({
      path,
      kind: !id ? 'remove' : previous?.has(path) ? 'edit' : 'add',
    }))
    const bytes = totalBytes(this.project, tree)
    if (tree.size > maxBuildings || bytes > 96 * MAX_BYTES) {
      return {
        snapshot: {
          index,
          theme: this.revision.theme,
          files: [],
          links: [],
          edits,
          overflow: { total: tree.size, reason: tree.size > maxBuildings ? 'count' : 'bytes' },
          excludedGenerated: change.excludedGenerated ?? 0,
          omissions: change.omissions,
          skipped: (change.omissions?.binary ?? 0) + (change.omissions?.oversized ?? 0),
        },
        occurrences: new Map(),
      }
    }
    const entries = [...tree.entries()].sort(([a], [b]) => (a < b ? -1 : a === b ? 0 : 1))
    const key = sourceKey
    const missing = new Set(entries.filter(([p, id]) => !this.parsed.has(key(p, id))).map(([, id]) => id))
    // Keep the current revision's results alive even if a concurrent seek evicts the cache.
    const parsed = new Map<string, Parsed>()
    for (const [path, hash] of entries) {
      const item = this.parsed.get(key(path, hash))
      if (item) parsed.set(path, item)
    }
    const [contents, config] = await Promise.all([
      this.project.blobs([...missing]),
      this.project.manifests?.(change.meta.id, [...tree.keys()]),
    ])
    const files: SourceFile[] = []
    const fresh = new Map<string, Parsed>()
    for (const [path, hash] of entries) {
      if (missing.has(hash)) {
        const id = key(path, hash)
        if (!fresh.has(id)) {
          const content = contents.get(hash)
          if (content === undefined) throw new UserError('该提交缺少源码对象，无法完整显示。')
          const info = await parseFile(path, content)
          fresh.set(id, info)
          boundedSet(this.parsed, id, info, 5000)
        }
        parsed.set(path, fresh.get(id)!)
      }
      const info = parsed.get(path)!
      const item: SourceFile = {
        path,
        hash,
        lines: info.lines,
        language: info.language,
        analysis: info.analysis,
        parcel: this.parcels.at(path, index),
      }
      const entry = entryHint(info, path, config?.entries)
      if (entry !== undefined) item.entry = entry
      if (!this.project.demo && this.project.scope) item.relative = path.slice(this.project.scope.length + 1)
      files.push(item)
    }
    const indexer = routineIndex(parsed)
    const { links, occurrences, business } = connect(
      files,
      parsed,
      config?.modules,
      config?.resolve,
      config?.packages,
      indexer.trace,
    )
    indexer.attach(links)
    const inbound = new Map<string, Set<string>>()
    for (const { from, to } of links) {
      if (!inbound.has(to)) inbound.set(to, new Set())
      inbound.get(to)!.add(from)
    }
    for (const file of files) if (inbound.has(file.path)) file.incoming = inbound.get(file.path)!.size
    return {
      snapshot: {
        theme: this.revision.theme,
        vacant: this.parcels.vacant(index, files),
        index,
        files,
        links,
        routines: indexer.routines,
        business,
        edits,
        excludedGenerated: change.excludedGenerated ?? 0,
        skipped: (change.omissions?.binary ?? 0) + (change.omissions?.oversized ?? 0),
        omissions: change.omissions,
      },
      occurrences,
    }
  }

  async frame(index: number): Promise<Snapshot> {
    return (await this.analyze(index)).snapshot
  }

  /** An index identifies the exact lifetime to follow. Omitting it retains
   * the path-only query for users investigating reused addresses. */
  fileHistory(path: string, at?: number): FileChange[] {
    const events: FileChange[] = []
    if (at !== undefined) {
      if (!this.timeline.at(at).has(path)) return []
      let current = path
      // Stop at the preceding deletion, even if the same name was once used.
      for (let i = at; i >= 0; i--) {
        const change = this.timeline.changes[i]
        const entry = change.updates.find(([p]) => p === current)
        if (!entry) continue
        if (!entry[1]) break
        const oldPath = this.timeline.moves.get(i)?.get(current)
        events.push({
          index: i,
          path: current,
          kind: oldPath ? 'rename' : 'edit',
          ...(oldPath ? { oldPath } : {}),
        })
        if (oldPath) current = oldPath
      }
      events.reverse()
      if (events.length && events[0].kind === 'edit') events[0].kind = 'add'
      current = path
      for (let i = at + 1; i < this.timeline.changes.length; i++) {
        const update = this.timeline.changes[i].updates.find(([p]) => p === current)
        if (!update) continue
        if (update[1]) events.push({ index: i, path: current, kind: 'edit' })
        else {
          const next = [...(this.timeline.moves.get(i) ?? [])].find(([, old]) => old === current)?.[0]
          if (!next) {
            events.push({ index: i, path: current, kind: 'remove' })
            break
          }
          events.push({ index: i, path: next, oldPath: current, kind: 'rename' })
          current = next
        }
      }
      return events
    }
    let present = false
    for (const [index, change] of this.timeline.changes.entries()) {
      const update = change.updates.find(([name]) => name === path)
      if (!update) continue
      const exists = !!update[1]
      events.push({ index, kind: !exists ? 'remove' : present ? 'edit' : 'add' })
      present = exists
    }
    return events
  }

  catalog(index: number, search: string, offset: number) {
    const q = search.toLowerCase()
    const files = [...this.timeline.at(index).keys()].filter((p) => p.toLowerCase().includes(q)).sort()
    return { total: files.length, paths: files.slice(offset, offset + 150) }
  }

  /** Keep the navigation strip small even for near-limit files with many call sites. */
  async excerpt(index: number, path: string, line: number): Promise<Excerpt> {
    const hash = this.timeline.at(index).get(path)
    if (!hash) throw new UserError('该版本中没有这个文件。')
    if (!Number.isSafeInteger(line) || line < 1) throw new UserError('源码行号无效。')
    const raw = (await this.project.blobs([hash])).get(hash)
    if (raw === undefined) throw new UserError('无法读取该版本的文件。')
    const source: string = document(path, raw).text
    const rows = source.split(/\r?\n/)
    if (rows.at(-1) === '') rows.pop()
    if (line > rows.length) throw new UserError('该行已不在这个文件里。')
    const offset = Math.max(0, line - 3)
    return {
      start: offset + 1,
      rows: rows.slice(offset, line + 2).map((s) => (s.length > 640 ? s.slice(0, 640) + '…' : s)),
    }
  }

  async source(index: number, path: string): Promise<DocumentContent> {
    const hash = this.timeline.at(index).get(path)
    if (!hash) throw new UserError('该版本中没有这个文件。')
    const content = (await this.project.blobs([hash])).get(hash)
    if (content === undefined) throw new UserError('无法读取该版本的文件。')
    const info = this.parsed.get(sourceKey(path, hash)) ?? (await parseFile(path, content))
    const frame = await this.analyze(index)
    return {
      content: document(path, content).text,
      outline: info.outline,
      file: { path, hash, language: info.language, analysis: info.analysis, lines: info.lines },
      occurrences: frame.occurrences.get(path) ?? [],
    }
  }
}
