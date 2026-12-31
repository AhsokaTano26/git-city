import type { Insights, HeatMode } from '../../shared/review.ts'
import type { Commit, Snapshot } from '../../shared/model.ts'
import { isTest } from '../../shared/zoning.ts'

export const measures = {
  changes: ['历史热点', '次', '窗口内新建和内容修改的次数'],
  authors: ['贡献者', '人', '窗口内改过该建筑的作者数'],
  age: ['建筑年代', '天', '从本次建成到选定提交的天数'],
  recency: ['最近修改', '天', '距最近一次内容变化的天数'],
  incoming: ['被引用', '个文件', '引用或调用本文件的独立文件数'],
} as const
const intensity = ['#53647b', '#58b0ce', '#67dbbe', '#ffce56', '#ff924f', '#f76153']
const eras = ['#7fe5cf', '#45c6df', '#68a0ef', '#a698ed', '#e592b7', '#f0ae66']
export function health(
  frame: Snapshot,
  commits: Commit[],
  stats: Insights,
  mode: HeatMode,
  author?: string,
  hideTests = false,
) {
  const records = new Map(stats.files.map((f) => [f.path, f]))
  const colors = new Map<string, string>(),
    notes = new Map<string, string>()
  const actors = new Map<string, { count: number; files: number }>()
  const rows = []
  const now = commits[frame.index].time
  const days = (index: number) =>
    Math.max(0, Math.floor(now / 86400) - Math.floor(commits[index].time / 86400))
  const specific = mode === 'authors' && author !== undefined
  const title = specific ? author : measures[mode][0],
    unit = specific ? '次' : measures[mode][1]
  const palette = mode === 'age' || mode === 'recency' ? eras : intensity
  let max = 0
  for (const file of frame.files) {
    const record = records.get(file.path)
    if (!record || (hideTests && isTest(file.path))) continue
    for (const [name, n] of record.authors) {
      const t = actors.get(name) ?? { files: 0, count: 0 }
      t.count += n
      t.files++
      actors.set(name, t)
    }
    const count =
      mode === 'changes'
        ? record.touches
        : mode === 'authors'
          ? specific
            ? (record.authors.find(([name]) => name === author)?.[1] ?? 0)
            : record.authors.length
          : mode === 'age'
            ? days(record.born)
            : mode === 'recency'
              ? days(record.last)
              : (file.incoming ?? 0)
    if (specific && count === 0) continue
    max = Math.max(max, count)
    rows.push({ file, record, count, age: days(record.born), rest: days(record.last) })
  }
  const people = [...actors].sort((a, b) => b[1].count - a[1].count || a[0].localeCompare(b[0]))
  const scale = (n: number) =>
    !max ? 0 : Math.round(((palette.length - 1) * Math.log1p(n)) / Math.log1p(max))
  for (const { file, count } of rows) {
    colors.set(file.path, palette[scale(count)])
    notes.set(file.path, `${title} · ${count} ${unit}`)
  }
  rows.sort(
    (a, b) =>
      (mode === 'recency' ? a.count - b.count : b.count - a.count) ||
      b.record.last - a.record.last ||
      a.file.path.localeCompare(b.file.path),
  )
  const legend = [...new Set(rows.map((x) => x.count))]
    .sort((a, b) => a - b)
    .reduce(
      (acc, n) => {
        const color = palette[scale(n)]
        if (acc.at(-1)?.color === color) acc.at(-1)!.high = n
        else acc.push({ low: n, high: n, color })
        return acc
      },
      [] as { color: string; low: number; high: number }[],
    )
  return { rows, people, unit, max, legend, paint: { colors, notes, route: [], labels: false } }
}
