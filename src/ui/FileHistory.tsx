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
  compare: (index: number) => void
  visit: (index: number) => void
}) {
  const { revision, frame } = view
  const [items, setItems] = useState<FileChange[]>()
  const [fail, setFail] = useState('')
  const [radius, setRadius] = useState(40)
  const active = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    const request = new AbortController()
    post<FileChange[]>('file-history', { session: revision.session, path }, request.signal)
      .then((data) => {
        if (!request.signal.aborted) setItems(data.reverse())
      })
      .catch((e) => {
        if (!request.signal.aborted) setFail(e.message)
      })
    return () => request.abort()
  }, [path, revision.session])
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
        <b>该路径共 {items.length.toLocaleString()} 次变更</b>
        <span>选取版本会同步时间轴。拆除记录打开删除前的源码。</span>
      </div>
      {first > 0 && (
        <button className="more" onClick={() => setRadius(radius + 60)}>
          查看更多新版本
        </button>
      )}
      {items.slice(first, last).map(({ index, kind }, i) => {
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
              onClick={() => visit(kind === 'remove' ? index - 1 : index)}
            >
              <span>
                <small>
                  <strong className={'edit-' + kind}>
                    {{ add: '新建', edit: '修改', remove: '拆除' }[kind]}
                  </strong>
                  {date(commit.time)}　{commit.id.slice(0, 7)}
                </small>
                <b>{commit.message || '（无提交说明）'}</b>
              </span>
            </button>
            {index > 0 && (
              <IconButton
                label={'查看差异 ' + commit.id.slice(0, 7)}
                disabled={pending}
                onClick={() => compare(index)}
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
