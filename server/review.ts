import { diffLines } from 'diff'
import { City } from './city.ts'
import { document } from './notebooks.ts'
import { UserError, type Contribution } from './git.ts'
import type { Comparison, Delta, Endpoint, FileDiff, Insights, Period } from '../shared/review.ts'
import type { Snapshot, Commit } from '../shared/model.ts'
import { boundedSet } from '../shared/cache.ts'

export function activity(
  city: City,
  index: number,
  period: Period,
  contributions?: Contribution[][],
): Insights {
  city.timeline.at(index)
  const commits = city.revision.commits
  const lastCommitted = commits.at(-1)?.preview ? Math.min(index, commits.length - 3) : index
  const start = period ? Math.max(0, lastCommitted - period + 1) : 0
  const records = new Map<
    string,
    {
      born: number
      bornPath: string
      lastPath: string
      integrated?: Set<Contribution>
      last: number
      changes: number
      touches: number
      authors: Map<string, number>
      hash: string
    }
  >()
  for (let i = 0; i <= index; i++) {
    const author = commits[i].author
    for (const [to, from] of city.timeline.moves.get(i) ?? []) {
      const prior = records.get(from)
      if (prior) records.set(to, prior)
      records.delete(from)
    }
    for (const [path, hash] of city.timeline.changes[i].updates) {
      if (!hash) {
        records.delete(path)
        continue
      }
      const record = records.get(path) ?? {
        born: i,
        bornPath: path,
        lastPath: path,
        last: i,
        changes: 0,
        touches: 0,
        authors: new Map<string, number>(),
        hash: '',
      }
      if (record.hash === hash) continue
      record.hash = hash
      // A local save must not appear as another author or a landed commit.
      if (commits[i].preview) {
        records.set(path, record)
        continue
      }
      record.last = i
      record.lastPath = path
      record.changes++
      if (!contributions && i >= start) {
        record.touches++
        record.authors.set(author, 1 + (record.authors.get(author) ?? 0))
      }
      records.set(path, record)
    }
    if (contributions && i >= start) {
      for (const entry of contributions[i] ?? []) {
        for (const path of entry.paths) {
          const record = records.get(path)
          if (!record) continue
          record.touches++
          record.authors.set(entry.author, 1 + (record.authors.get(entry.author) ?? 0))
          ;(record.integrated ??= new Set()).add(entry)
        }
      }
    }
  }
  const included = new Set<Contribution>()
  if (contributions) for (const r of records.values()) for (const c of r.integrated ?? []) included.add(c)
  const integratedCommits = contributions ? included.size : undefined
  const files = [...records].map(([path, { born, bornPath, last, lastPath, changes, touches, authors }]) => ({
    path,
    born,
    ...(bornPath !== path ? { bornPath } : {}),
    last,
    ...(lastPath !== path ? { lastPath } : {}),
    changes,
    touches,
    authors: [...authors].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])),
  }))
  return { start, end: index, files, integratedCommits }
}

function routesChanged(a: Snapshot, b: Snapshot, kind: 'call' | 'import') {
  const keys = (frame: Snapshot) =>
    new Set(frame.links.filter((x) => x.kind === kind).map((x) => x.from + '\0' + x.to))
  const first = keys(a),
    second = keys(b)
  let shared = 0
  for (const x of first) if (second.has(x)) shared++
  return { added: second.size - shared, removed: first.size - shared }
}
interface Point {
  city: City
  index: number
  commit: Commit
}

export class Review {
  private root: City
  private contributions?: Promise<Contribution[][]>
  async insights(index: number, period: Period, includeMerged: boolean) {
    const city = this.root
    if (!includeMerged || !city.project.contributions) return activity(city, index, period)
    city.timeline.at(index)
    this.contributions ??= city.project
      .contributions(city.timeline.changes.filter((c) => !c.meta.preview))
      .catch((e) => {
        this.contributions = undefined
        throw e
      })
    return activity(city, index, period, await this.contributions)
  }
  private branches = new Map<string, Promise<City>>()
  constructor(city: City) {
    this.root = city
  }
  async branch(name: string, anchor?: string) {
    const { project, revision } = this.root
    if (revision.branch === name && anchor === revision.anchor) return this.root
    const key = name + '\0' + (anchor ?? '')
    const old = this.branches.get(key)
    if (old) return old
    const request = City.open(project, name, revision.theme, anchor)
    boundedSet(this.branches, key, request, 3)
    request.catch(() => {
      if (this.branches.get(key) === request) this.branches.delete(key)
    })
    return request
  }
  async merged(index: number) {
    const commit = this.root.revision.commits[index]
    const { merged } = this.root.project
    if (!commit?.parents || commit.parents.length < 2 || !merged)
      throw new UserError('当前版本没有可展开的合并记录。')
    return merged(commit.id)
  }
  async point(ref: Endpoint): Promise<Point> {
    if (
      !ref ||
      typeof ref.id !== 'string' ||
      typeof ref.branch !== 'string' ||
      (ref.anchor !== undefined && typeof ref.anchor !== 'string')
    )
      throw new UserError('请选取分支和提交。')
    const city = await this.branch(ref.branch, ref.anchor)
    const index = city.revision.commits.findIndex((c) => c.id === ref.id)
    if (index < 0) throw new UserError('该版本不在当前时间轴中，请重新选择。')
    return { city, index, commit: city.revision.commits[index] }
  }
  async compare(left: Endpoint, right: Endpoint): Promise<Comparison> {
    const [a, b] = await Promise.all([this.point(left), this.point(right)])
    const [old, next, diff] = await Promise.all([
      a.city.frame(a.index),
      b.city.frame(b.index),
      this.root.project.differences?.(left.id, right.id),
    ])
    const previous = a.city.timeline.at(a.index),
      current = b.city.timeline.at(b.index)
    const before = new Map(old.files.map((f) => [f.path, f.lines])),
      after = new Map(next.files.map((f) => [f.path, f.lines]))
    const changes: Delta[] = []
    const removed = new Set([...previous.keys()].filter((p) => !current.has(p)))
    const added = new Set([...current.keys()].filter((p) => !previous.has(p)))
    const exact = (paths: Set<string>, tree: Map<string, string>) => {
      const known = new Map<string, string | null>()
      for (const path of paths) {
        const id = tree.get(path)!
        known.set(id, known.has(id) ? null : path)
      }
      return known
    }
    const lost = exact(removed, previous),
      found = exact(added, current)
    for (const [path, hash] of current) {
      const modeChanged = diff?.modes.has(path)
      if (!previous.has(path)) {
        const oldPath = diff?.moves.get(path) ?? (found.get(hash) === path ? lost.get(hash) : null)
        if (oldPath && removed.delete(oldPath)) {
          changes.push({
            path,
            oldPath,
            kind: 'rename',
            before: before.get(oldPath),
            after: after.get(path),
            modeChanged,
          })
        } else changes.push({ path, kind: 'add', before: 0, after: after.get(path) })
      } else if (previous.get(path) !== hash || modeChanged) {
        changes.push({
          path,
          kind: previous.get(path) === hash ? 'mode' : 'edit',
          before: before.get(path),
          after: after.get(path),
          modeChanged,
        })
      }
    }
    for (const path of removed) changes.push({ path, kind: 'remove', before: before.get(path), after: 0 })
    const oldConfigs = a.city.timeline.configAt(a.index),
      newConfigs = b.city.timeline.configAt(b.index)
    for (const path of new Set([...oldConfigs.keys(), ...newConfigs.keys()])) {
      if (oldConfigs.get(path) !== newConfigs.get(path) && !previous.has(path) && !current.has(path))
        changes.push({ path, kind: 'config' })
    }
    changes.sort((a, b) => a.path.localeCompare(b.path))
    return {
      left: old,
      right: next,
      before: a.commit,
      after: b.commit,
      changes,
      calls: routesChanged(old, next, 'call'),
      imports: routesChanged(old, next, 'import'),
    }
  }
  async diff(left: Endpoint, right: Endpoint, path: string, oldPath?: string): Promise<FileDiff> {
    const [a, b] = await Promise.all([this.point(left), this.point(right)])
    if (!oldPath && a.city === b.city && a.index === b.index - 1)
      oldPath = b.city.timeline.moves.get(b.index)?.get(path)
    let before = a.city.timeline.at(a.index).get(oldPath ?? path)
    let after = b.city.timeline.at(b.index).get(path)
    const config = !before && !after && !oldPath
    if (config) {
      before = a.city.timeline.configAt(a.index).get(path)
      after = b.city.timeline.configAt(b.index).get(path)
    }
    if (!before && !after) throw new UserError('这两个版本都没有该文件。')
    const ids = [...new Set([before, after].filter((id): id is string => !!id))]
    const data = await this.root.project.blobs(ids)
    if (ids.some((id) => !data.has(id))) throw new UserError('文件内容缺失。')
    const old = before ? document(oldPath ?? path, data.get(before)!).text : '',
      next = after ? document(path, data.get(after)!).text : ''
    // Keep worst-case work bounded for very different, machine-sized sources.
    // Always return the complete two versions if the exact edit path is costly.
    const parts = diffLines(old, next, { timeout: 220, maxEditLength: 5000 })
    if (!parts) return { path, oldPath, config, parts: [], tooLarge: true, fallback: [old, next] }
    return {
      path,
      oldPath,
      ...(config ? { config: true } : {}),
      parts: parts.map((v) => ({ kind: v.added ? 'add' : v.removed ? 'remove' : 'same', text: v.value })),
    }
  }
}
