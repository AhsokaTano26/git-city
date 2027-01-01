import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ArrowDown, ArrowLeft, ChevronRight, Crosshair, LocateFixed, Search, Undo2 } from 'lucide-react'
import { base } from '../../shared/model.ts'
import { arcName, dependency, functionGraph, neighbors, type Point, type Arc } from '../city/functions.ts'
import { callers } from '../city/impact.ts'
import { functionPaint, maxStreets, reachTint, riskLabel } from '../city/graphPaint.ts'
import type { LensProps } from './Study.tsx'
import { IconButton } from './Primitives.tsx'
import { DepthPicker, Trail, type ReadSite } from './Evidence.tsx'
import './functions.css'

type Choose = (point: Point) => void
function Peer({ peer, sites, choose, read }: { peer: Point; sites: Arc[]; choose: Choose; read: ReadSite }) {
  const [limit, expand] = useState(3)
  return (
    <div className="fn-peer">
      <button
        onClick={() => choose(peer)}
        title={peer.path + ' · ' + peer.label}
        aria-label={'追踪 ' + peer.label + ' · ' + peer.path}
      >
        <span>
          <b>{peer.label}</b>
          <small>
            {base(peer.path)}
            {sites.some((s) => s.inferred) ? ' · 推断' : ''}
          </small>
        </span>
        <ChevronRight size={14} />
      </button>
      <div className="fn-sites">
        {sites.slice(0, limit).map((s, i) => (
          <button
            key={i}
            aria-label={
              arcName[s.kind] + '位置 ' + s.from.path + ' 第 ' + s.line + ' 行 第 ' + (i + 1) + ' 处'
            }
            title={s.from.path + ' · ' + arcName[s.kind] + ' · L' + s.line}
            onClick={() => read(s.from.path, s.line)}
          >
            {s.kind !== 'call' && <em>{arcName[s.kind]} </em>}L{s.line}
          </button>
        ))}
        {sites.length > limit && <button onClick={() => expand(limit + 12)}>+{sites.length - limit}</button>}
      </div>
    </div>
  )
}
function Branch({
  incoming,
  groups,
  choose,
  read,
}: {
  incoming?: boolean
  groups: ReturnType<typeof neighbors>
  choose: Choose
  read: ReadSite
}) {
  const [limit, more] = useState(4)
  return (
    <section className={'fn-branch ' + (incoming ? 'fn-in' : 'fn-out')}>
      <div className="fn-direction">
        <ArrowDown size={15} />
        {incoming ? '调用者' : '调用目标'} <b>{groups.length}</b>
        {!!groups.length && <small>{groups.reduce((n, g) => n + g.sites.length, 0)} 处</small>}
      </div>
      {groups.slice(0, limit).map((group) => (
        <Peer key={group.peer.key} {...group} choose={choose} read={read} />
      ))}
      {groups.length > limit && (
        <button className="study-more" onClick={() => more(limit + 20)}>
          再看 {Math.min(20, groups.length - limit)} 个
        </button>
      )}
    </section>
  )
}
const score = (p: Point, edges: Map<Point, Arc[]>) =>
  edges.get(p)?.reduce((n, e) => n + Number(!dependency(e)), 0) ?? 0

export function FunctionLens({ view, engine, state, set, path, read }: LensProps) {
  const graph = useMemo(() => functionGraph(view.frame), [view.frame])
  const { symbol, functionQuery: q = '', functionTrail: trail = [], functionDepth: depth } = state
  const point = symbol && graph.points.get(symbol)?.path === path ? graph.points.get(symbol) : undefined
  const center = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const anchor = center.current
    if (!anchor || depth) return
    let box = anchor.parentElement
    while (box && box.scrollHeight <= box.clientHeight && !box.classList.contains('study-body'))
      box = box.parentElement
    if (!box || !box.clientHeight) return
    const top = anchor.getBoundingClientRect().top - box.getBoundingClientRect().top
    if (top > box.clientHeight * 0.62) box.scrollTop += top - (box.clientHeight - anchor.offsetHeight) / 2
  }, [point?.key, depth])
  const [limit, more] = useState(70)
  const [selected, select] = useState('')
  const [tests, filter] = useState(false)
  const all = useMemo(
    () =>
      graph.visible
        .map((p) => ({ p, ins: score(p, graph.incoming), outs: score(p, graph.outgoing) }))
        .sort(
          (a, b) =>
            b.ins - a.ins || b.outs - a.outs || a.p.path.localeCompare(b.p.path) || a.p.line - b.p.line,
        ),
    [graph],
  )
  const list = useMemo(() => {
    const tokens = q.trim().toLowerCase().split(/\s+/)
    return all.filter(
      ({ p }) =>
        (!path || path === p.path) && tokens.every((t) => (p.path + ' ' + p.label).toLowerCase().includes(t)),
    )
  }, [all, path, q])
  const upstream = useMemo(
    () => (point && depth ? callers(graph, [{ point, reason: 'focus' }], { depth }) : undefined),
    [graph, point, depth],
  )
  const hit = upstream?.get(selected)
  const map = useMemo(
    () =>
      functionPaint(
        point,
        point ? (graph.incoming.get(point) ?? []) : [],
        point ? (graph.outgoing.get(point) ?? []) : [],
        upstream,
        hit,
      ),
    [point, graph, upstream, hit],
  )
  useLayoutEffect(() => engine.setOverlay(map), [engine, map])
  useLayoutEffect(() => {
    if (point && map.colors.size > 1) engine.focusGroup([...map.colors.keys()])
    else if (point) engine.locate(point.path)
  }, [engine, point?.key, depth])
  useLayoutEffect(() => {
    more(70)
    select('')
    filter(false)
  }, [symbol, path, q])
  const update = (p?: Point, history?: string[]) => {
    set({ ...state, path: p?.path ?? path, symbol: p?.key, functionDepth: undefined, functionTrail: history })
  }
  const choose = (p: Point) => update(p, point ? [...trail.slice(-23), point.key] : [])
  const back = graph.points.get(trail.at(-1) ?? '')
  if (!point)
    return (
      <>
        <div className="study-controls">
          <label className="inline-search">
            <Search size={15} />
            <input
              type="search"
              aria-label="搜索函数"
              placeholder="搜索函数、类型或文件"
              value={q}
              onChange={(e) => set({ ...state, functionQuery: e.target.value })}
            />
          </label>
        </div>
        <div className="study-meta fn-index">
          <b title={path}>{path ? base(path) : '全城函数'}</b>
          <code>{list.length}</code>
          {path ? (
            <button
              onClick={() => {
                set({ ...state, path: undefined, symbol: undefined, functionTrail: undefined })
                engine.rig.panelOverview()
              }}
            >
              搜索全城
            </button>
          ) : (
            <span>调用者 ↓ 目标</span>
          )}
        </div>
        <div className="study-list scroll" key={path + ' ' + q}>
          {symbol && <p className="study-note">这个函数已不在当前版本。</p>}
          {list.slice(0, limit).map(({ p, ins, outs }) => (
            <button
              key={p.key}
              className="fn-option"
              title={p.path + ' · ' + p.label}
              onClick={() => choose(p)}
            >
              <i>ƒ</i>
              <span>
                <b>{p.label}</b>
                <small>
                  {p.path} · L{p.line}
                </small>
              </span>
              <code>
                {ins} ↓ {outs}
              </code>
              <ChevronRight size={14} />
            </button>
          ))}
          {limit < list.length && (
            <button className="study-more" onClick={() => more(limit + 70)}>
              继续显示
            </button>
          )}
          {!list.length && (
            <p className="study-note">
              {q ? '未找到匹配的函数。' : '此范围没有可定位的函数。可以在业务路线中查看文件依赖。'}
            </p>
          )}
        </div>
      </>
    )

  const incoming = neighbors(graph, point, 'incoming'),
    outgoing = neighbors(graph, point, 'outgoing')
  const reached = [...(upstream?.values() ?? [])].filter((h) => h.depth > 0)
  const filtered = reached.filter((h) => !tests || h.test)
  const cover = upstream ? reached.length : new Set([...incoming, ...outgoing].map((n) => n.peer.path)).size
  return (
    <>
      <div className="study-back fn-back">
        <button onClick={() => update()}>
          <ArrowLeft size={15} />
          函数索引
        </button>
        {back && (
          <button title={back.label} onClick={() => update(back, trail.slice(0, -1))}>
            <Undo2 size={14} />
            上一站
          </button>
        )}
        <IconButton label="定位函数关系" onClick={() => engine.focusGroup([...map.colors.keys()])}>
          <LocateFixed size={16} />
        </IconButton>
      </div>
      <div className="study-list scroll fn-graph" key={point.key + depth} aria-label="函数关系图">
        {!upstream && <Branch incoming groups={incoming} choose={choose} read={read} />}
        <div ref={center} className="fn-center">
          <button
            onClick={() => read(point.path, point.line)}
            title={point.path}
            aria-label={'查看定义 ' + point.label + ' 第 ' + point.line + ' 行'}
          >
            <span>
              <b>{point.label}</b>
              <small>{point.path}</small>
            </span>
            <code>L{point.line}</code>
          </button>
          <IconButton label="定位函数所在建筑" onClick={() => engine.locate(point.path)}>
            <Crosshair size={15} />
          </IconButton>
        </div>
        {!upstream ? (
          <Branch groups={outgoing} choose={choose} read={read} />
        ) : (
          <>
            <div className="fn-reach">
              <DepthPicker value={depth!} set={(v) => set({ ...state, functionDepth: v })} />
              <button
                aria-pressed={tests}
                onClick={() => {
                  filter(!tests)
                  select('')
                }}
              >
                关联测试 {reached.filter((h) => h.test).length}
              </button>
            </div>
            {filtered.slice(0, limit).map((h) => (
              <div key={h.path}>
                <button
                  className="fn-option"
                  aria-expanded={hit === h}
                  onClick={() => {
                    select(hit === h ? '' : h.path)
                    engine.locate(h.path)
                  }}
                >
                  <i style={{ color: reachTint(h) }}>{h.depth}</i>
                  <span>
                    <b>{base(h.path)}</b>
                    <small>
                      {riskLabel(h)} · {h.path}
                    </small>
                  </span>
                  <ChevronRight size={14} />
                </button>
                {hit === h && <Trail hit={h} read={read} />}
              </div>
            ))}
            {filtered.length > limit && (
              <button className="study-more" onClick={() => more(limit + 70)}>
                继续显示
              </button>
            )}
            {!filtered.length && (
              <p className="study-note">
                {tests ? '此范围未找到关联测试。' : '此范围内未找到跨文件调用者。'}
              </p>
            )}
          </>
        )}
        <p className="study-note">
          {cover > maxStreets && '地图最多绘制 ' + maxStreets + ' 对道路。'}
          {upstream
            ? '同文件中转不增加层数。只沿静态调用和接口关系回溯。'
            : '点函数名继续追踪，点行号查看源码。关系来自静态解析。'}
        </p>
      </div>
      <button
        className="fn-impact"
        onClick={() => {
          select('')
          set({ ...state, functionDepth: upstream ? undefined : 2 })
        }}
      >
        {upstream ? '返回函数关系' : '查看上游影响'}
        {upstream && <small>{reached.length} 个文件</small>}
        <ChevronRight size={16} />
      </button>
    </>
  )
}
