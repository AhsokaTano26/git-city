import { revisionLabel } from '../../shared/model.ts'
import { useEffect, useRef, useState } from 'react'
import { FileDiff } from 'lucide-react'
import { IconButton } from './Primitives.tsx'
import type { FileChange } from '../../shared/model.ts'
import { date, post } from '../client.ts'
import type { View } from '../client.ts'

export function FileHistory({
  view,
  path,
  pending,
  compare,
  visit,
}: {
  view: View
  path: string
  pending: boolean
  compare: (change: FileChange) => void
  visit: (index: number, path: string) => void
}) {
  const { revision, frame } = view
  const [items, setItems] = useState<FileChange[]>()
  const [fail, setFail] = useState('')
  const [follow, setFollow] = useState(true)
  const [radius, setRadius] = useState(40)
  const active = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    const request = new AbortController()
    setItems(undefined)
    setFail('')
    if (!pending)
      post<FileChange[]>(
        'file-history',
        { session: revision.session, path, index: follow ? frame.index : undefined },
        request.signal,
      )
        .then((data) => {
          if (!request.signal.aborted) setItems(data.reverse())
        })
        .catch((e) => {
          if (!request.signal.aborted) setFail(e.message)
        })
    return () => request.abort()
  }, [path, revision.session, frame.index, follow, pending])
  useEffect(() => {
    active.current?.scrollIntoView({ block: 'center' })
  }, [items, frame.index])
  if (!items) return <p>{fail || '正在读取文件历史…'}</p>
  const current = items.findIndex((entry) => entry.index <= frame.index)
  const first = Math.max(0, current - radius),
    last = Math.min(items.length, current + radius + 1)
  return (
    <div className="file-history">
      <div className="file-log-info">
        <b>
          {follow ? '这栋建筑' : '该路径'}共 {items.length.toLocaleString()} 次变更
        </b>
        <label className="follow-moves">
          <input type="checkbox" checked={follow} onChange={(e) => setFollow(e.target.checked)} />{' '}
          跟随文件迁址
        </label>
        <span>选取版本会同步时间轴。拆除记录打开删除前的源码。</span>
      </div>
      {first > 0 && (
        <button className="more" onClick={() => setRadius(radius + 60)}>
          查看更多新版本
        </button>
      )}
      {items.slice(first, last).map((item, i) => {
        const { index, kind, oldPath } = item
        const commit = revision.commits[index]
        const same = first + i === current
        return (
          <div className="file-event" key={index}>
            <button
              title={commit.message + ' · ' + commit.author}
              disabled={pending}
              ref={same ? active : undefined}
              className={same ? 'current' : ''}
              aria-current={same ? 'true' : undefined}
              onClick={() => visit(kind === 'remove' ? index - 1 : index, item.path ?? path)}
            >
              <span>
                <small>
                  <strong className={'edit-' + kind}>
                    {{ add: '新建', edit: '修改', remove: '拆除', rename: '迁址' }[kind]}
                  </strong>
                  {date(commit.time)}　{revisionLabel(commit.id)}
                </small>
                <b>{commit.message || '（无提交说明）'}</b>
                {oldPath && (
                  <small className="move-path">
                    {oldPath} → {item.path}
                  </small>
                )}
              </span>
            </button>
            {index > 0 && (
              <IconButton
                label={'查看差异 ' + revisionLabel(commit.id)}
                disabled={pending}
                onClick={() => compare(item)}
              >
                <FileDiff size={16} />
              </IconButton>
            )}
          </div>
        )
      })}
      {last < items.length && (
        <button className="more" onClick={() => setRadius(radius + 60)}>
          查看更多早期版本
        </button>
      )}
    </div>
  )
}
