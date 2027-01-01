import { revisionLabel } from '../../shared/model.ts'
import { useEffect, useMemo, useRef, useState } from 'react'
import {
  Check,
  ChevronDown,
  RotateCcw,
  Pause,
  Play,
  SkipBack,
  SkipForward,
  GitCommitHorizontal,
  GitMerge,
  FileDiff,
} from 'lucide-react'
import { WorkspaceButton, type useLivePreview } from './Workspace.tsx'
import { date } from '../client.ts'
import type { RepositoryState } from '../client.ts'
import type { Commit } from '../../shared/model.ts'
import { IconButton } from './Primitives.tsx'

function histogram(commits: Commit[], size: number) {
  const n = Math.max(1, Math.min(size, commits.length))
  const totals = new Array<number>(n).fill(0)
  for (const [i, c] of commits.entries()) {
    totals[Math.floor((i * n) / commits.length)] += c.added + c.edited + c.removed + (c.configs?.length ?? 0)
  }
  const max = Math.max(1, ...totals)
  return totals.map((total) => ({ height: Math.round(10 + 90 * (total / max) ** 0.79), total }))
}

interface Props {
  app: RepositoryState
  history: () => void
  live: ReturnType<typeof useLivePreview>
  workspace: () => void
  changes: () => void
  merge: () => void
  startTour: () => void
}
export function Timeline({ app, history, changes, merge, startTour, live, workspace }: Props) {
  const { revision, frame } = app.view!
  const { commits } = revision
  const { goal, playing, speed, setSpeed, seek, toggle } = app
  const [speeds, showSpeeds] = useState(false)
  const [preview, setPreview] = useState<number | null>(null)
  const [width, setWidth] = useState(940)
  const track = useRef<HTMLDivElement>(null)
  const pop = useRef<HTMLDivElement>(null)
  const total = commits.length,
    current = commits[goal]
  const fraction = total === 1 ? 0 : goal / (total - 1)
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width))
    observer.observe(track.current!)
    return () => observer.disconnect()
  }, [])
  useEffect(() => {
    if (!speeds) return
    const outside = (e: PointerEvent) => {
      if (!(e.target as HTMLElement).closest('.rate')) showSpeeds(false)
    }
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') showSpeeds(false)
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('keydown', key)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('keydown', key)
    }
  }, [speeds])
  const bars = useMemo(() => histogram(commits, Math.max(8, Math.floor(width / 5.1))), [width, commits])
  const ticks = Math.min(total, Math.max(2, Math.min(8, Math.floor(width / 128) + 1)))
  const sameMonth = date(commits[0].time).slice(0, 7) === date(commits.at(-1)!.time).slice(0, 7)
  const isDay = date(commits[0].time) === date(commits.at(-1)!.time)
  const describe = (c: Commit) => `${date(c.time)} · ${c.author} · ${c.message}`
  const tour = total > 1 && (
    <button className="tour" type="button" title="回到最早的提交，快速巡览完整历史" onClick={startTour}>
      <RotateCcw size={14} />
      从头巡览
    </button>
  )
  return (
    <section className="timeline" aria-label="提交时间轴">
      <div className="stamp">
        <time>{date(current.time)}</time>
        <button className="count" onClick={history} title="跳转到提交">
          {current.preview ? (
            <>
              <span>本地</span> {current.preview === 'index' ? '暂存区' : '工作区'}
            </>
          ) : (
            <>
              <span>提交</span> {goal + 1} <span>/</span> {total - (revision.workspace ? 2 : 0)}
            </>
          )}
        </button>
      </div>
      <div className="playback">
        <IconButton label="上一次提交" disabled={goal === 0} onClick={() => seek(goal - 1)}>
          <SkipBack size={18} fill="currentColor" />
        </IconButton>
        <IconButton
          label={playing ? '暂停' : '播放历史'}
          className="play"
          onClick={toggle}
          disabled={total === 1}
        >
          {playing ? (
            <Pause size={21} fill="currentColor" />
          ) : (
            <Play size={22} fill="currentColor" style={{ marginLeft: 2 }} />
          )}
        </IconButton>
        <IconButton label="下一次提交" disabled={goal === total - 1} onClick={() => seek(goal + 1)}>
          <SkipForward size={18} fill="currentColor" />
        </IconButton>
        {tour}
        <div className="rate" ref={pop}>
          <button
            type="button"
            aria-label="播放速度"
            className="speed"
            onClick={() => showSpeeds(!speeds)}
            aria-expanded={speeds}
          >
            {speed ? speed + '×' : '巡览'}
            <ChevronDown size={16} strokeWidth={2.6} />
          </button>
          {speeds && (
            <div className="surface menu up">
              <strong>播放速度</strong>
              {[0.5, 1, 2, 4, 8, 0].map((n) => (
                <button
                  key={n}
                  title={n ? n + ' 倍速' : '快速巡览'}
                  aria-pressed={speed === n}
                  onClick={() => {
                    setSpeed(n)
                    showSpeeds(false)
                  }}
                >
                  {n ? n + '×' : '快速巡览'}
                  {speed === n && <Check size={16} />}
                </button>
              ))}
              <hr />
              <button role="switch" aria-checked={app.skip} onClick={() => app.setSkip(!app.skip)}>
                跳过无源码变更
                <i className="switch" />
              </button>
            </div>
          )}
        </div>
      </div>
      <div className="rail">
        <div className="commit">
          <button className="sha" title="查看提交记录" onClick={history}>
            <GitCommitHorizontal size={16} />
            {revisionLabel(current.id)}
          </button>
          <button
            className="subject"
            aria-label={`提交详情，${current.message || '无提交说明'}，新建 ${current.added}，修改 ${current.edited}，拆除 ${current.removed}`}
            onClick={changes}
            disabled={frame.index !== goal}
            title={describe(current) + ' · 查看变更'}
          >
            <span>
              {current.preview
                ? (current.preview === 'index' ? '相对 HEAD' : '相对暂存区') +
                  (current.untracked ? ' · ' + current.untracked + ' 个未跟踪文件' : '')
                : current.message || '（无提交说明）'}
            </span>
            <FileDiff aria-hidden size={16} />
          </button>
          {!!(current.added + current.edited + current.removed || current.configs?.length) && (
            <button
              className="change-badge diff"
              title="本次建设与拆除"
              aria-label="查看文件变更"
              disabled={frame.index !== goal}
              onClick={changes}
            >
              {current.added > 0 && <em className="positive">+{current.added}</em>}
              {!!current.configs?.length && <span>配置 {current.configs.length}</span>}
              {current.edited > 0 && <span>~{current.edited}</span>}
              {current.removed > 0 && <em className="negative">−{current.removed}</em>}
            </button>
          )}
          {!revision.demo && (current.parents?.length ?? 0) > 1 && (
            <button
              className="merge-badge"
              disabled={frame.index !== goal}
              title="展开合并记录"
              aria-label="查看合并记录"
              onClick={merge}
            >
              <GitMerge size={14} />
              <span>合并</span>
            </button>
          )}
          <span className="author" title={current.author}>
            {current.preview ? '未提交' : current.author}
          </span>
          {(revision.canPreview || revision.workspace) && (
            <WorkspaceButton live={live} enabled={!!revision.workspace} open={workspace} />
          )}
        </div>
        <div className="track" ref={track}>
          <div className="bars" aria-hidden>
            {bars.map((bar, i) => (
              <i
                key={i}
                style={{ height: bar.height + '%' }}
                className={i <= fraction * (bars.length - 1) ? 'past' : ''}
              />
            ))}
          </div>
          <i
            className={'needle' + (goal !== frame.index ? ' pending' : '')}
            style={{ left: fraction * 100 + '%' }}
          />
          <input
            aria-label="拖动时间轴"
            type="range"
            min={0}
            max={Math.max(1, total - 1)}
            value={goal}
            disabled={total === 1}
            aria-valuetext={describe(current)}
            onChange={(e) => seek(+e.target.value)}
            onPointerMove={(e) => {
              const rect = e.currentTarget.getBoundingClientRect()
              setPreview(
                Math.min(
                  total - 1,
                  Math.max(0, Math.round(((e.clientX - rect.left) / rect.width) * (total - 1))),
                ),
              )
            }}
            onPointerLeave={() => setPreview(null)}
            onPointerUp={() => setPreview(null)}
          />
          {preview !== null && commits[preview] && (
            <div
              className="seek-tip"
              style={{ left: `clamp(105px, ${(preview / Math.max(1, total - 1)) * 100}%, 100% - 105px)` }}
            >
              <b>
                {date(commits[preview].time)} · {revisionLabel(commits[preview].id)}
              </b>
              <span>{commits[preview].message}</span>
              <small>
                新建 {commits[preview].added}　修改 {commits[preview].edited}　拆除 {commits[preview].removed}
                {!!commits[preview].configs?.length && '　配置 ' + commits[preview].configs.length}
              </small>
            </div>
          )}
          <div className="ticks">
            {Array.from({ length: ticks }, (_, i) => {
              const index = Math.round((i * (total - 1)) / Math.max(ticks - 1, 1))
              const label = isDay
                ? '#' + (index + 1)
                : sameMonth
                  ? date(commits[index].time).slice(5)
                  : date(commits[index].time).slice(0, 7)
              return (
                <button key={index} onClick={() => seek(index)} title={describe(commits[index])}>
                  {commits[index].preview ? (commits[index].preview === 'index' ? '暂存' : '工作区') : label}
                </button>
              )
            })}
          </div>
        </div>
      </div>
    </section>
  )
}
