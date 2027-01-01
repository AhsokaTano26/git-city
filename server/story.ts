import type { Change } from './git.ts'
import { folder, type Chapter } from '../shared/model.ts'
import { language } from './languages.ts'

// The archive doesn't contain refs. Only recognize explicit version subjects,
// e.g. "Bump 4.4.0", never "Bump a dependency from 1.0 to 2.0".
function release(subject: string) {
  return subject.match(
    /^(?:chore(?:\(release\))?:\s*)?(?:(?:bump(?: version)?(?: to)?|release|version|发布)\s*[:：-]?\s*|(?=v?\d))v?(\d+\.\d+(?:\.\d+)?)(?:\s+(?:version bump|bump|release|发布))?(?:\s+\(#\d+\))?\s*$/i,
  )?.[1]
}
type Candidate = { chapter: Chapter; weight: number }
const limit = 8

/** One pass over visible path edits. No per-commit blob reads or ASTs. */
export function chapters(changes: Change[], tags?: Map<string, string>): Chapter[] {
  const live = new Set<string>()
  const folders = new Map<string, number>()
  const languages = new Map<string, number>()
  const introduced = new Set<string>()
  const candidates: Candidate[] = []
  for (const [index, { meta, updates }] of changes.entries()) {
    const before = live.size,
      previousDistricts = folders.size
    const previous = new Map<string, number>()
    const added = new Map<string, string>()
    const removed = new Map<string, string>()
    for (const [path, id] of updates) {
      if (!!id === live.has(path)) continue
      const step = id ? 1 : -1
      if (id) live.add(path)
      else live.delete(path)
      const dir = folder(path)
      const total = (folders.get(dir) ?? 0) + step
      if (total) folders.set(dir, total)
      else folders.delete(dir)
      const lang = language(path)
      if (!lang) continue
      if (!previous.has(lang)) previous.set(lang, languages.get(lang) ?? 0)
      languages.set(lang, (languages.get(lang) ?? 0) + step)
      if (id && !added.has(lang)) added.set(lang, path)
      if (!id) removed.set(path.replace(/\.[^./]+$/, ''), path)
    }
    if (!live.size && !candidates.length) continue
    const version = tags?.get(meta.id)?.replace(/^v/i, '') ?? release(meta.message)
    const latest = index === changes.length - 1
    if (!updates.length && !version && !latest) continue
    const after = live.size,
      districts = folders.size
    const base = { index, before, after, districts, previousDistricts, version }
    const net = after - before
    const kind = net > 0 ? 'growth' : net < 0 ? 'demolition' : 'refactor'
    // A migration can replace many files at once without adding any height.
    let weight =
      Math.log2(1 + Math.abs(net)) * 3 +
      Math.log2(1 + updates.length) +
      Math.min(3, Math.abs(districts - previousDistricts)) * 2
    let chapter: Chapter = { ...base, kind }
    if (kind === 'refactor' && meta.added && meta.removed) weight += 2
    if (version) {
      chapter = { ...base, kind: 'release' }
      weight = 7 + (tags?.has(meta.id) ? 5 : 0) + (/^\d+\.0(?:\.0)?$/.test(version) ? 4 : 0)
    }
    for (const [lang, path] of added) {
      const count = languages.get(lang)!,
        old = previous.get(lang)!
      const first = !introduced.has(lang)
      introduced.add(lang)
      if (!before || count <= old) continue
      const majority = old * 2 <= before && count * 2 > after && old > 0
      if (!majority && !first) continue
      const previousFocus = removed.get(path.replace(/\.[^./]+$/, ''))
      const score = 6 + Math.log2(count - old + 1) * 2 + (majority ? 5 : 0) + (previousFocus ? 3 : 0)
      // A large addition in the original language can make it the majority
      // again. Keep that event as an expansion when its net effect dominates.
      if (!first && !previousFocus && net > 2 && net === count - old) continue
      if (score <= weight && (version || Math.abs(net) > 2)) continue
      if (chapter.language && score <= weight) continue
      chapter = {
        ...base,
        kind: majority ? 'majority' : 'language',
        language: lang,
        previousCount: old,
        count,
        focus: path,
        previousFocus,
      }
      weight = score
    }
    if (!candidates.length) chapter = { ...base, kind: 'opening' }
    else if (latest && !updates.length && !version) chapter = { ...base, kind: 'latest' }
    candidates.push({ chapter, weight })
  }
  if (!candidates.length) return []
  // Reserve the endpoints and the largest changes in both directions before
  // filling the remaining stops. A long run of releases must not bury a demolition.
  const stops = new Set<Chapter>()
  const first = candidates[0].chapter
  stops.add(first)
  const best = (score: (c: Candidate) => number) => {
    let result: Chapter | undefined,
      highest = 0
    for (const c of candidates) {
      const n = score(c)
      if (n > 0 && n >= highest) {
        result = c.chapter
        highest = n
      }
    }
    if (result) stops.add(result)
    return result
  }
  const growth = best(({ chapter: c }) => (c === first ? 0 : c.after - c.before))
  if (growth) growth.highlight = true
  best(({ chapter: c }) => c.before - c.after)
  stops.add(candidates.at(-1)!.chapter)
  for (const kind of ['majority', 'language', 'release', 'refactor'] as const) {
    best((c) => (c.chapter.kind === kind ? c.weight : 0))
  }
  while (stops.size < Math.min(candidates.length, limit)) {
    const next = best(({ chapter: c, weight }) => {
      if (stops.has(c)) return 0
      let nearest = changes.length
      for (const s of stops) nearest = Math.min(nearest, Math.abs(s.index - c.index))
      return (1 + weight) * Math.sqrt(nearest)
    })
    if (!next) break
  }
  return [...stops].sort((a, b) => a.index - b.index)
}
