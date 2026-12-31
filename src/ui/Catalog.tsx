import { useState, useEffect } from 'react'
import { BookOpen, ChevronLeft, ChevronRight } from 'lucide-react'
import { post, type View } from '../client.ts'
import { base, folder } from '../../shared/model.ts'
import { Dialog, IconButton } from './Primitives.tsx'

export function Catalog({
  view,
  close,
  read,
}: {
  view: View
  close: () => void
  read: (path: string) => void
}) {
  const [q, query] = useState('')
  const [offset, page] = useState(0)
  const [result, set] = useState<{ total: number; paths: string[] }>()
  const [error, fail] = useState('')
  useEffect(() => {
    const ctrl = new AbortController()
    fail('')
    set(undefined)
    post<{ total: number; paths: string[] }>(
      'catalog',
      { session: view.revision.session, index: view.frame.index, query: q, offset },
      ctrl.signal,
    )
      .then((r) => {
        if (!ctrl.signal.aborted) set(r)
      })
      .catch((e) => {
        if (!ctrl.signal.aborted) fail(e.message)
      })
    return () => ctrl.abort()
  }, [q, offset, view])
  return (
    <Dialog title="文件目录" close={close} className="catalog">
      <input
        placeholder="输入文件名或目录路径"
        aria-label="搜索版本文件"
        value={q}
        onChange={(e) => {
          query(e.target.value)
          page(0)
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.nativeEvent.isComposing && result?.paths[0]) read(result.paths[0])
        }}
      />
      <div className="options scroll">
        {result?.paths.map((path) => (
          <button key={path} title={path} onClick={() => read(path)}>
            <BookOpen size={17} />
            <span>
              <b>{base(path)}</b>
              <small>{folder(path)}</small>
            </span>
            <ChevronRight size={16} />
          </button>
        ))}
        {!result?.paths.length && <p>{error || (result ? '没有匹配的文件' : '正在读取文件…')}</p>}
      </div>
      {result && (
        <div className="pager">
          <IconButton label="上一页" disabled={!offset} onClick={() => page(offset - 150)}>
            <ChevronLeft size={16} />
          </IconButton>
          {result.paths.length
            ? `${offset + 1} – ${offset + result.paths.length} / ${result.total}`
            : '0 条结果'}
          <IconButton
            label="下一页"
            disabled={offset + 150 >= result.total}
            onClick={() => page(offset + 150)}
          >
            <ChevronRight size={16} />
          </IconButton>
        </div>
      )}
    </Dialog>
  )
}
