import type { DocumentContent, Edit, FileChange, Revision, Snapshot, SourceFile } from '../shared/model.ts'
import { Timeline, UserError } from './git.ts'
import type { Project } from './git.ts'
import { language } from './languages.ts'
import { connect, parseFile } from './analysis.ts'
import type { Parsed } from './analysis.ts'
import { randomUUID } from 'node:crypto'
import { boundedSet } from '../shared/cache.ts'
import type { Theme } from '../shared/model.ts'
import { Parcels, maxBuildings } from '../shared/parcels.ts'

interface Analyzed {
  snapshot: Snapshot
  occurrences: Map<string, DocumentContent['occurrences']>
}

export class City {
  private parcels: Parcels
  timeline: Timeline
  revision: Revision
  project: Project
  private parsed = new Map<string, Parsed | null>()
  private recent = new Map<number, Analyzed>()
  private pending = new Map<number, Promise<Analyzed>>()

  static async open(project: Project, branch = project.current, theme: Theme = 'auto') {
    const hash = project.branches.get(branch)
    if (!hash) throw new UserError('找不到该分支。')
    return new City(project, branch, new Timeline(await project.history(hash)), theme)
  }

  private constructor(project: Project, branch: string, timeline: Timeline, theme: Theme) {
    this.project = project
    this.timeline = timeline
    this.parcels = new Parcels(timeline.changes, project.demo ? '' : project.scope)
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
    if (tree.size > maxBuildings)
      throw new UserError(
        `此版本包含 ${tree.size.toLocaleString()} 个源码文件，请在「源码目录」中指定子目录（每次最多 4,000 栋）。`,
      )
    const entries = [...tree.entries()].sort(([a], [b]) => (a < b ? -1 : a === b ? 0 : 1))
    const key = (path: string, hash: string) => hash + path.slice(path.lastIndexOf('.'))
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
    const fresh = new Map<string, Parsed | null>()
    for (const [path, hash] of entries) {
      if (missing.has(hash)) {
        const id = key(path, hash)
        if (!fresh.has(id)) {
          const content = contents.get(hash)
          const info = content === undefined ? null : parseFile(path, content)
          fresh.set(id, info)
          boundedSet(this.parsed, id, info, 5000)
        }
        const info = fresh.get(id)
        if (info) parsed.set(path, info)
      }
      const info = parsed.get(path)
      if (!info) throw new UserError('该提交缺少源码对象，无法完整显示。')
      const item: SourceFile = {
        path,
        hash,
        lines: info.lines,
        language: language(path)!,
        parcel: this.parcels.at(path, index),
      }
      if (info.go) item.entry = !info.go.toolOnly && info.go.pkg === 'main' && info.go.functions.has('main')
      else if (config?.entries.has(path)) item.entry = true
      if (!this.project.demo && this.project.scope) item.relative = path.slice(this.project.scope.length + 1)
      files.push(item)
    }
    const { links, occurrences } = connect(files, parsed, config?.modules)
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

  /** Path-based history uses exactly the same first-parent edits as the map. */
  fileHistory(path: string): FileChange[] {
    const events: FileChange[] = []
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

  async source(index: number, path: string): Promise<DocumentContent> {
    const data = await this.analyze(index)
    const file = data.snapshot.files.find((f) => f.path === path)
    if (!file) throw new UserError('该版本中没有这个文件。')
    const content = (await this.project.blobs([file.hash])).get(file.hash)
    if (content === undefined) throw new UserError('无法读取该版本的文件。')
    const info = this.parsed.get(file.hash + path.slice(path.lastIndexOf('.'))) ?? parseFile(path, content)
    return { content, outline: info.outline, occurrences: data.occurrences.get(path) ?? [] }
  }
}
