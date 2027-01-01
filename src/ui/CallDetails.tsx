import { revisionLabel } from '../../shared/model.ts'
import { useEffect, useMemo, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, CodeXml, ArrowRight, DoorOpen, List, ArrowUpRight } from 'lucide-react'
import { base, type Excerpt } from '../../shared/model.ts'
import type { View } from '../client.ts'
import type { CallRoad } from '../city/roads.ts'
import { Dialog, IconButton } from './Primitives.tsx'
import { usePost } from './usePost.ts'

export function Marker({ side }: { side: 'A' | 'B' }) {
  return <i className={'route-letter ' + (side === 'B' ? 'arrival' : '')}>{side}</i>
}

export function RouteChooser({
  roads,
  pairs,
  current,
  choose,
  close,
}: {
  roads: CallRoad[]
  pairs: number
  current: CallRoad
  choose: (r: CallRoad) => void
  close: () => void
}) {
  const [q, setQuery] = useState('')
  const [cursor, moveCursor] = useState(0)
  const options = useRef<HTMLDivElement>(null)
  const [limit, more] = useState(80)
  const results = useMemo(() => {
    const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean)
    return words.length
      ? roads.filter((r) => {
          const fields = (
            r.from +
            ' ' +
            r.to +
            ' ' +
            r.name +
            ' L' +
            (r.line ?? '') +
            ' L' +
            (r.targetLine ?? '')
          ).toLowerCase()
          return words.every((word) => fields.includes(word))
        })
      : roads
  }, [roads, q])
  useEffect(() => {
    options.current?.querySelector('[data-cursor]')?.scrollIntoView({ block: 'nearest' })
  }, [cursor, q])
  return (
    <Dialog title="选择调用路线" className="route-dialog" close={close}>
      <input
        type="search"
        aria-label="搜索调用路线"
        placeholder="搜文件、目录或方法名"
        spellCheck={false}
        value={q}
        role="combobox"
        aria-expanded="true"
        aria-controls="road-list"
        aria-autocomplete="list"
        aria-activedescendant={results.length ? 'road-option-' + cursor : undefined}
        onChange={(e) => {
          setQuery(e.target.value)
          more(80)
          moveCursor(0)
        }}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault()
            const next = Math.max(0, Math.min(results.length - 1, cursor + (e.key === 'ArrowDown' ? 1 : -1)))
            if (next >= limit) more(limit + 80)
            moveCursor(next)
          }
          if (e.key === 'Enter') {
            e.preventDefault()
            if (results[cursor]) choose(results[cursor])
          }
        }}
      />
      <p role="status">
        {q.trim()
          ? '匹配 ' + results.length + ' 条路线'
          : pairs + ' 对文件 · ' + roads.length + ' 条调用路线'}
      </p>
      <div className="options scroll" ref={options} key={q}>
        <div role="listbox" id="road-list" aria-label="可选路线">
          {results.slice(0, limit).map((r, i) => (
            <button
              role="option"
              aria-selected={cursor === i}
              tabIndex={-1}
              id={'road-option-' + i}
              data-cursor={i === cursor ? 'true' : undefined}
              key={r.id}
              aria-current={current.id === r.id ? 'true' : undefined}
              onClick={() => choose(r)}
            >
              <span>
                <b>
                  {r.name}(){r.inferred ? ' · 推测' : ''}
                </b>
                <small>
                  {r.from}
                  {r.line ? ' · L' + r.line : ''}
                  {r.occurrence && ' · 第 ' + r.occurrence + ' 处'}　→　{r.to}
                  {r.targetLine ? ' · L' + r.targetLine : ''}
                </small>
              </span>
            </button>
          ))}
        </div>
        {!results.length && <p>没有匹配的路线。试试文件名、路径或方法名。</p>}
        {results.length > limit && (
          <button className="minor" onClick={() => more(limit + 80)}>
            显示更多路线
          </button>
        )}
      </div>
    </Dialog>
  )
}

function useExcerpt(view: View, path: string, line?: number) {
  return usePost<Excerpt>(
    'excerpt',
    line ? { session: view.revision.session, index: view.frame.index, path, line } : null,
  )
}
interface End {
  side: 'A' | 'B'
  path: string
  line?: number
  text: ReturnType<typeof useExcerpt>
}
export function CallDetails({
  road,
  view,
  index,
  total,
  move,
  pick,
  context,
  show,
  read,
}: {
  road: CallRoad
  view: View
  index: number
  total: number
  move: (delta: number) => void
  pick: () => void
  context?: 'A' | 'B'
  show: (target?: 'A' | 'B') => void
  read: (path: string, line?: number) => void
}) {
  const ends: End[] = [
    { side: 'A', path: road.from, line: road.line, text: useExcerpt(view, road.from, road.line) },
    { side: 'B', path: road.to, line: road.targetLine, text: useExcerpt(view, road.to, road.targetLine) },
  ]
  const target = useRef<HTMLElement>(null)
  const ready = !!ends[0].text.data && !!ends[1].text.data
  useEffect(() => {
    if (context === 'B') target.current?.scrollIntoView({ block: 'nearest' })
  }, [context, ready])
  return (
    <>
      <div className="road-nav">
        <button
          aria-label={'选择路线，当前第 ' + (index + 1) + ' 条，共 ' + total + ' 条'}
          aria-haspopup="dialog"
          onClick={pick}
        >
          <List size={15} />
          {String(index + 1).padStart(2, '0')} / {total}
        </button>
        <div>
          <IconButton label="上一条调用" disabled={total < 2} onClick={() => move(-1)}>
            <ChevronLeft size={19} />
          </IconButton>
          <IconButton label="下一条调用" disabled={total < 2} onClick={() => move(1)}>
            <ChevronRight size={19} />
          </IconButton>
        </div>
      </div>
      <div className="road-pair">
        {ends.map(({ side, path, line, text: { data, error } }) => (
          <button
            key={side}
            className="road-end"
            title={path + (line ? ' · 第 ' + line + ' 行' : '')}
            aria-haspopup="dialog"
            aria-label={'查看' + base(path) + (line ? '第' + line + '行' : '') + '上下文'}
            onClick={() => show(side)}
          >
            <span>
              <Marker side={side} />
              <b>{base(path)}</b>
              {!!line && <small>L{line}</small>}
              <span className="context-link">查看上下文</span>
              <ArrowUpRight size={14} />
            </span>
            <code>
              {line
                ? data
                  ? data.rows[line - data.start]?.trim()
                  : error || '正在读取源码…'
                : '未定位到具体行，可进楼查看文件'}
            </code>
          </button>
        ))}
        <ArrowRight className="road-to" aria-hidden="true" />
      </div>
      {context && (
        <Dialog title="调用与定义" className="excerpt-dialog" close={() => show()}>
          <div className="call-method">
            <CodeXml size={18} />
            {road.name}() {road.inferred && <small>静态推断</small>}
          </div>
          <div className="call-samples">
            {ends.map(({ side, path, line, text: { data, error } }) => (
              <article ref={side === 'B' ? target : undefined} key={side}>
                <h3>
                  <Marker side={side} />
                  {side === 'A' ? '调用处' : '定义处'}
                  <code>
                    {path}
                    {!!line && ' · L' + line}
                  </code>
                </h3>
                {line && data ? (
                  <pre>
                    {data.rows.map((src, i) => (
                      <span key={i} className={i + data.start === line ? 'marked-row' : ''}>
                        <i>{i + data.start}</i>
                        <code>{src || ' '}</code>
                      </span>
                    ))}
                  </pre>
                ) : (
                  <p>{line ? error || '正在读取源码…' : '未定位到具体行，请进入文件查看。'}</p>
                )}
                <button
                  className="minor"
                  onClick={() => {
                    show()
                    read(path, line)
                  }}
                >
                  <DoorOpen size={16} />
                  {side === 'A' ? '打开调用文件' : '打开定义文件'}
                </button>
              </article>
            ))}
          </div>
          <small>
            {view.revision.branch}　·　{revisionLabel(view.revision.commits[view.frame.index].id)}
            　·　只读源码节选
          </small>
        </Dialog>
      )}
    </>
  )
}
