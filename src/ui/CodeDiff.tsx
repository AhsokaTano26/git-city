import { revisionLabel } from '../../shared/model.ts'
import { useMemo, useState } from 'react'
import { ChevronDown, ChevronUp, FileDiff as DiffIcon } from 'lucide-react'
import type { ComparisonRequest, Delta, DiffPart, Endpoint, FileDiff } from '../../shared/review.ts'
import type { Reading } from '../session.ts'
import { Dialog, IconButton } from './Primitives.tsx'
import { usePost } from './usePost.ts'

type Row = { a?: number; b?: number; kind: DiffPart['kind'] | 'fold'; text: string; group: number }
const height = 24
export function diffRows(parts: DiffPart[], expanded: boolean) {
  let a = 1,
    b = 1,
    added = 0,
    removed = 0
  const rows: Row[] = [],
    hunks: number[] = []
  for (const [i, { kind, text }] of parts.entries()) {
    if (!text) continue
    const lines = text.split('\n'),
      terminated = lines.at(-1) === ''
    if (terminated) lines.pop()
    const first = kind === 'same' && !expanded ? (i === 0 ? 0 : 3) : lines.length
    const last = i === parts.length - 1 ? 0 : 3
    if (kind !== 'same' && (i === 0 || parts[i - 1].kind === 'same')) hunks.push(rows.length)
    for (let j = 0; j < lines.length; j++) {
      if (j === first && lines.length > first + last + 1) {
        const skip = lines.length - first - last
        rows.push({ text: '省略 ' + skip + ' 行相同代码', kind: 'fold', group: i })
        a += skip
        b += skip
        j += skip - 1
        continue
      }
      if (kind === 'add') added++
      if (kind === 'remove') removed++
      rows.push({
        kind,
        a: kind === 'add' ? undefined : a++,
        b: kind === 'remove' ? undefined : b++,
        text: lines[j] + (!terminated && j === lines.length - 1 ? '  ⟨末尾无换行⟩' : ''),
        group: i,
      })
    }
  }
  return { rows, hunks, added, removed }
}

function SourceChanges({
  data,
  jump,
}: {
  data: FileDiff
  jump: (side: 'left' | 'right', line: number) => void
}) {
  const [expanded, expand] = useState(false)
  const [scroll, move] = useState(0)
  const [node, setNode] = useState<HTMLDivElement | null>(null)
  const [current, select] = useState(0)
  const [side, setSide] = useState(0)
  const { rows, hunks, added, removed } = useMemo(() => diffRows(data.parts, expanded), [data, expanded])
  function go(h: number) {
    select(h)
    if (node) node.scrollTop = Math.max(0, (hunks[h] - 3) * height)
  }
  const start = Math.max(0, Math.floor(scroll / height) - 20)
  const visible = Math.ceil(window.innerHeight / height) + 45
  const number = (side: 'left' | 'right', n?: number) => {
    if (n === undefined) return <i />
    if (data.config) return <i>{n}</i>
    const label = `打开 ${side === 'left' ? 'A' : 'B'} 版第 ${n} 行`
    return (
      <button title={label} aria-label={label} onClick={() => jump(side, n)}>
        {n}
      </button>
    )
  }
  if (data.fallback)
    return (
      <>
        <div className="diff-controls">
          <span>文件差异过大，查看完整源码</span>
          <button className="minor" onClick={() => setSide(1 - side)}>
            切换到 {side ? 'A' : 'B'}
          </button>
        </div>
        <pre className="raw-diff scroll">{data.fallback[side]}</pre>
      </>
    )
  return (
    <>
      <div className="diff-controls">
        <b className="edit-add">+{added}</b>
        <b className="edit-remove">−{removed}</b>
        {hunks.length > 0 && (
          <>
            <IconButton label="上一处修改" onClick={() => go((current + hunks.length - 1) % hunks.length)}>
              <ChevronUp size={16} />
            </IconButton>
            <span>
              {current + 1} / {hunks.length}
            </span>
            <IconButton label="下一处修改" onClick={() => go((current + 1) % hunks.length)}>
              <ChevronDown size={16} />
            </IconButton>
          </>
        )}
        <button
          className="minor"
          aria-pressed={expanded}
          onClick={() => {
            expand(!expanded)
            select(0)
            move(0)
            if (node) node.scrollTop = 0
          }}
        >
          {expanded ? '只看改动' : '显示全文'}
        </button>
      </div>
      {!hunks.length && <p className="diff-empty">两个版本的源码内容相同。</p>}
      <div
        className="diff-view scroll"
        ref={setNode}
        tabIndex={0}
        onScroll={(e) => move(e.currentTarget.scrollTop)}
      >
        <div
          className={'diff-rows' + (rows.length >= 10000 ? ' long-diff' : '')}
          style={{ height: rows.length * height, paddingTop: start * height }}
        >
          {rows.slice(start, start + visible).map((r, i) =>
            r.kind === 'fold' ? (
              <button
                key={start + i}
                className="diff-fold"
                onClick={() => {
                  expand(true)
                  select(0)
                  if (node) node.scrollTop = 0
                }}
              >
                ⋯　{r.text}
              </button>
            ) : (
              <div key={start + i} className={'diff-line ' + r.kind}>
                <span className="line-pair">
                  {number('left', r.a)}
                  {number('right', r.b)}
                </span>
                <em>{r.kind === 'add' ? '+' : r.kind === 'remove' ? '−' : ' '}</em>
                <code>{r.text}</code>
              </div>
            ),
          )}
        </div>
      </div>
    </>
  )
}
export function CodeDiff({
  session,
  request,
  change,
  close,
  read,
}: {
  session: string
  request: ComparisonRequest
  change: Pick<Delta, 'path' | 'oldPath' | 'modeChanged'>
  close: () => void
  read: (version: Endpoint, target: Reading) => void
}) {
  const { data, error } = usePost<FileDiff>('diff', {
    session,
    ...request,
    path: change.path,
    oldPath: change.oldPath,
  })
  return (
    <Dialog title={data?.config ? '项目配置差异' : '代码差异'} className="diff-dialog" close={close}>
      <div className="diff-path">
        <DiffIcon size={17} />
        <code title={change.path}>
          {change.oldPath || data?.oldPath ? (change.oldPath ?? data?.oldPath) + ' → ' : ''}
          {change.path}
        </code>
        <span>
          {revisionLabel(request.left.id)} → {revisionLabel(request.right.id)}
        </span>
      </div>
      {change.modeChanged && <p>文件执行权限发生了变化。</p>}
      {data ? (
        <SourceChanges
          data={data}
          jump={(side, line) =>
            read(request[side], {
              path: side === 'left' ? (change.oldPath ?? data.oldPath ?? change.path) : change.path,
              line,
            })
          }
        />
      ) : (
        <p>{error || '正在读取两个版本的源码…'}</p>
      )}
    </Dialog>
  )
}
