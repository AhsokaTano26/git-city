import { base, type Chapter, type Commit, type Revision } from '../../shared/model.ts'

export type Story = { mode: 'story'; index: number; before?: boolean }
export type Corridor = { mode: 'route'; id?: string; back?: Story; origin?: string }
export type Presentation = Story | Corridor

export const changed = (c: Commit) => !!(c.added || c.edited || c.removed || c.configs?.length)
export function storyAt(revision: Revision, index: number, highlight = false): Story | undefined {
  const chapters = revision.chapters
  if (!chapters.length) return
  const chapter =
    (highlight && chapters.find((c) => c.highlight)) ||
    chapters.find((c) => c.index === index) ||
    chapters.find((c) => c.highlight) ||
    chapters[0]
  return { mode: 'story', index: chapter.index }
}

export function previousChange(commits: Commit[], index: number) {
  for (let i = index; i > 0; i--) if (changed(commits[i])) return i
  return -1
}

export function nextFrame(
  revision: Pick<Revision, 'commits' | 'chapters'>,
  index: number,
  fast: boolean,
  skip: boolean,
) {
  const { commits, chapters } = revision
  const end = commits.length - 1
  const step = fast ? Math.max(1, Math.ceil(commits.length / 130)) : 1
  const stop = fast ? (chapters.find((c) => c.index > index)?.index ?? end) : end
  let next = Math.min(index + step, stop)
  if (skip) while (next < stop && !changed(commits[next])) next++
  return next
}

const n = (count: number) => count.toLocaleString('zh-CN')
function growth(c: Chapter) {
  const delta = c.districts - c.previousDistricts
  return delta > 0
    ? '新增 ' + n(delta) + ' 个街区'
    : delta < 0
      ? '减少 ' + n(-delta) + ' 个街区'
      : '街区总数不变'
}
export function describeChapter(c: Chapter, commit: Commit, pre = false) {
  const { kind, before, after, language, previousCount, count } = c
  const short = language === 'TypeScript' ? 'TS' : language === 'JavaScript' ? 'JS' : language
  const title =
    kind === 'opening'
      ? after === 1
        ? '第一栋楼'
        : '最早的街区'
      : kind === 'growth'
        ? '扩建 ' + n(after - before) + ' 栋'
        : kind === 'demolition'
          ? '减少 ' + n(before - after) + ' 栋'
          : kind === 'refactor'
            ? commit.added
              ? '目录重组'
              : '集中修改'
            : kind === 'release'
              ? 'v' + c.version
              : kind === 'language'
                ? '引入 ' + short
                : kind === 'majority'
                  ? short + ' 过半'
                  : '最新提交'
  let heading = title
  let note = commit.message
  if (pre) {
    heading = '改动前有 ' + n(before) + ' 栋'
    note = language
      ? '当时有 ' +
        n(previousCount!) +
        ' 个 ' +
        language +
        ' 文件。' +
        (c.previousFocus ? '原文件为 ' + base(c.previousFocus) + '。' : '')
      : '共有 ' + n(c.previousDistricts) + ' 个街区。切换到「提交后」查看这次变化。'
  } else if (kind === 'opening') {
    heading = after === 1 ? '一份文件，一栋楼' : n(after) + ' 栋楼的起点'
    note = '当前记录中最早的源码分布在 ' + n(c.districts) + ' 个街区。'
  } else if (kind === 'growth' || kind === 'demolition') {
    heading = '从 ' + n(before) + ' 栋到 ' + n(after) + ' 栋'
    note = growth(c) + '，全城共有 ' + n(c.districts) + ' 个街区。'
  } else if (kind === 'release' || kind === 'latest') {
    heading = kind === 'release' ? '版本 ' + c.version : '分支最新提交'
    note = changed(commit)
      ? growth(c) + '，共 ' + n(after) + ' 栋建筑。'
      : '可见源码与上一版相同，保留了这座城市当时的面貌。'
  } else if (kind === 'refactor') {
    heading = commit.added ? '街区重组' : n(commit.edited) + ' 栋楼改建'
    note = commit.added
      ? '文件总数保持在 ' + n(after) + ' 个，' + growth(c) + '。'
      : '这次改动涉及 ' + n(commit.edited) + ' 个文件，建筑总数没有变化。'
  } else if (language) {
    heading = kind === 'language' ? '引入 ' + language : language + ' 过半'
    note =
      (c.previousFocus ? base(c.previousFocus) + ' 改用 ' + language + '。' : '') +
      '按文件名统计，' +
      n(after) +
      ' 栋楼中，' +
      language +
      ' 从 ' +
      n(previousCount!) +
      ' 栋增至 ' +
      n(count!) +
      ' 栋。'
  }
  return { title, heading, note }
}
