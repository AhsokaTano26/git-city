import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ChevronRight, FileDiff, Search, Focus, X } from 'lucide-react'
import { base } from '../../shared/model.ts'
import { arcName, dependency } from '../city/functions.ts'
import {
  impact,
  evidence,
  type GraphPair,
  type ImpactItem,
  type Cause,
  type Version,
} from '../city/impact.ts'
import { impactPaint, impactTint, riskLabel, maxStreets } from '../city/graphPaint.ts'
import type { Engine } from '../city/engine.ts'
import type { ReviewState } from '../session.ts'
import { DepthPicker, Trail } from './Evidence.tsx'
import './impact.css'

export type ImpactOptions = Pick<
  ReviewState,
  'category' | 'site' | 'impactQuery' | 'impactRoot' | 'depth' | 'imports'
>
type Read = (version: Version, path: string, line: number) => void
interface Props {
  model: GraphPair
  engine: Engine | null
  folded: boolean
  options: ImpactOptions
  change: (options: ImpactOptions) => void
  active: string
  select: (path: string) => void
  diff: (path: string) => void
  read: Read
}
const kinds = { add: '新增', remove: '拆除', edit: '修改', rename: '迁址', mode: '权限', config: '配置' }
const tag = (item: ImpactItem) => (item.change ? kinds[item.change.kind] : riskLabel(item.reach!))
const version = (s: Version) => (s === 'left' ? 'A' : 'B')
function FunctionsChanged({ model, item, read }: { model: GraphPair; item: ImpactItem; read: Read }) {
  const [limit, more] = useState(8)
  const changed: { side: Version; cause: Cause }[] = []
  for (const side of ['right', 'left'] as const)
    for (const cause of model.seeds[side]) {
      const path = side === 'left' ? (item.change?.oldPath ?? item.path) : item.path
      if (
        cause.point.path !== path ||
        cause.reason === 'file' ||
        cause.reason === 'link' ||
        (side === 'left' && cause.reason === 'body')
      )
        continue
      changed.push({ side, cause })
    }
  return (
    <>
      {changed.slice(0, limit).map(({ side, cause: { point, reason } }) => (
        <button
          key={side + point.key}
          className="change-symbol"
          onClick={() => read(side, point.path, point.line)}
        >
          <span>{reason === 'body' ? '修改' : reason === 'remove' ? '删除' : '新增'}</span>
          <b>{point.label}</b>
          <code>
            {version(side)} · L{point.line}
          </code>
        </button>
      ))}
      {changed.length > limit && (
        <button className="study-more" onClick={() => more(limit + 24)}>
          更多函数
        </button>
      )}
    </>
  )
}
export function Impact({ model, engine, folded, options, change, active, select, diff, read }: Props) {
  const {
    category = 'all',
    depth = 2,
    imports = false,
    impactQuery: q = '',
    impactRoot: root,
    site,
  } = options
  const [limit, more] = useState(70)
  const row = useRef<HTMLButtonElement | null>(null)
  const results = useMemo(() => impact(model, { depth, imports }, root), [model, depth, imports, root])
  const groups = useMemo(
    () => ({
      all: results,
      upstream: results.filter((i) => !i.change),
      tests: results.filter((i) => i.test),
    }),
    [results],
  )
  const query = q.trim().toLowerCase()
  const viewLinks = category === 'links'
  const items = useMemo(
    () =>
      category === 'links'
        ? []
        : groups[category].filter(
            (i) =>
              !query ||
              i.path.toLowerCase().includes(query) ||
              i.change?.oldPath?.toLowerCase().includes(query),
          ),
    [category, groups, query],
  )
  const sites = useMemo(
    () =>
      model.sites.filter(
        ({ side, arc }) =>
          (imports || !dependency(arc)) &&
          (!root ||
            [arc.from.path, arc.to.path].some(
              (p) => (side === 'left' ? (model.moves.get(p) ?? p) : p) === root,
            )),
      ),
    [model, imports, root],
  )
  const links = useMemo(
    () =>
      sites
        .map((s, n) => ({ ...s, n }))
        .filter(
          ({ arc: e }) =>
            !viewLinks ||
            !query ||
            [e.from.path, e.to.path, e.from.label, e.to.label].some((t) => t.toLowerCase().includes(query)),
        ),
    [sites, query, viewLinks],
  )
  const selected = items.find((i) => i.path === active)
  const current = viewLinks ? links.find((l) => l.n === site) : undefined
  const overlay = useMemo(
    () => impactPaint(items, viewLinks || (category === 'all' && !query) ? links : [], selected, current),
    [items, links, selected, current, viewLinks, category, query],
  )
  useLayoutEffect(() => {
    engine?.setOverlay(overlay)
    engine?.setSelection(selected?.path ?? current?.arc.from.path ?? null, null)
  }, [overlay, selected, current, engine])
  const at = viewLinks ? (current ? links.indexOf(current) : -1) : selected ? items.indexOf(selected) : -1
  useEffect(() => {
    if (!folded && row.current) {
      const entry = row.current.parentElement!
      const scroller = entry.closest('.impact-rows')!
      if (
        entry.getBoundingClientRect().bottom > scroller.getBoundingClientRect().bottom ||
        entry.getBoundingClientRect().top < scroller.getBoundingClientRect().top
      )
        entry.scrollIntoView({ block: 'start' })
    }
  }, [at, folded, viewLinks])
  const update = (settings: ImpactOptions) => {
    more(70)
    select('')
    change({ ...options, site: undefined, ...settings })
  }
  const tabs = [
    ['all', '全部', results.length],
    ['upstream', '上游', groups.upstream.length],
    ['tests', '测试', groups.tests.length],
    ['links', '连线', sites.length],
  ] as const
  const configs = model.changes.filter((c) => !root && c.kind === 'config')
  const shown = Math.max(limit, at + 1)
  const size = viewLinks ? links.length : items.length
  const rpc = sites.filter((s) => s.arc.kind === 'implements' || s.arc.kind === 'rpc').length
  const removed = sites.filter((s) => s.side === 'left').length
  return (
    <div className="impact-body" hidden={folded}>
      <div className="impact-tabs">
        {tabs.map(([id, title, n]) => (
          <button
            key={id}
            aria-pressed={category === id}
            onClick={() => update({ category: id, impactQuery: '' })}
          >
            {title} <b>{n}</b>
          </button>
        ))}
      </div>
      {root && (
        <button
          className="focus-impact"
          onClick={() => update({ impactRoot: undefined, category: 'all', impactQuery: '' })}
          title={root}
          aria-label="分析全部改动"
        >
          <Focus size={15} />
          <span>{base(root)}</span>
          <X size={14} />
        </button>
      )}
      <div className="impact-tools">
        <DepthPicker value={depth} set={(d) => update({ depth: d })} />
        <label>
          <input type="checkbox" checked={imports} onChange={(e) => update({ imports: e.target.checked })} />
          含模块依赖
        </label>
      </div>
      <label className="inline-search">
        <Search size={15} />
        <input
          type="search"
          aria-label="筛选影响范围"
          placeholder={viewLinks ? '按函数名或路径查找' : '按文件或目录查找'}
          value={q}
          onChange={(e) => update({ impactQuery: e.target.value })}
        />
      </label>
      <div className="impact-rows scroll" key={category + q + depth + imports}>
        {viewLinks ? (
          <div className="impact-caption site-count">
            <span>新增 {sites.length - removed}</span>
            <span>移除 {removed}</span>
            {rpc > 0 && <span>接口 / RPC {rpc}</span>}
          </div>
        ) : (
          <div className="impact-caption">
            <span>变更 {results.length - groups.upstream.length}</span>
            <span>直接 {groups.upstream.filter((i) => (i.reach?.depth ?? 0) < 2).length}</span>
            <span>间接 {groups.upstream.filter((i) => (i.reach?.depth ?? 0) > 1).length}</span>
            <span>测试 {groups.tests.length}</span>
          </div>
        )}
        {category === 'all' &&
          configs
            .filter((c) => c.path.toLowerCase().includes(query))
            .map((c) => (
              <button className="impact-config" key={c.path} onClick={() => diff(c.path)}>
                <FileDiff size={15} />
                配置 · {c.path}
              </button>
            ))}
        {viewLinks
          ? links.slice(0, shown).map((site) => {
              const { arc, side, n } = site
              const open = current === site
              return (
                <div key={n} className="impact-file">
                  <button
                    ref={open ? row : undefined}
                    className="impact-row"
                    aria-expanded={open}
                    onClick={() => {
                      change({ ...options, site: open ? undefined : n })
                      if (!open) engine?.rig.panelOverview('review', [arc.from.path, arc.to.path])
                    }}
                  >
                    <i style={{ color: side === 'right' ? 'var(--mint)' : 'var(--red)' }}>
                      {side === 'right' ? '+' : '−'}
                    </i>
                    <span>
                      <b>
                        {arc.from.label} → {arc.to.label}
                      </b>
                      <small>
                        {version(side)} · {arcName[arc.kind]} · {base(arc.from.path)}
                        {arc.line ? ' L' + arc.line : ''} → {base(arc.to.path)}
                      </small>
                    </span>
                    <ChevronRight size={14} />
                  </button>
                  {open && (
                    <Trail version={version(side)} links={[arc]} read={(p, line) => read(side, p, line)} />
                  )}
                </div>
              )
            })
          : items.slice(0, shown).map((item) => {
              const open = item === selected
              return (
                <div key={item.path} className="impact-file">
                  <button
                    className="impact-row"
                    aria-expanded={open}
                    ref={open ? row : undefined}
                    title={item.path}
                    onClick={() => {
                      select(open ? '' : item.path)
                      if (!open) {
                        const steps = item.reach ? evidence(item.reach) : []
                        const paths = [...new Set(steps.flatMap((e) => [e.from.path, e.to.path]))]
                        if (paths.length > 1) engine?.rig.panelOverview('review', paths)
                        else engine?.locate(item.path)
                      }
                    }}
                  >
                    <i style={{ color: impactTint(item) }}>◆</i>
                    <span>
                      <b>{base(item.path)}</b>
                      <small>{item.path}</small>
                    </span>
                    <em style={{ color: impactTint(item) }}>{tag(item).replace('关联测试 · ', '测试 · ')}</em>
                    <ChevronRight size={14} />
                  </button>
                  {open && (
                    <div className="impact-detail">
                      {item.change && (
                        <>
                          <button className="impact-config" onClick={() => diff(item.path)}>
                            <FileDiff size={15} />
                            查看代码差异
                          </button>
                          {!root && model.changes.length > 1 && (
                            <button
                              className="impact-config"
                              onClick={() => {
                                update({ impactRoot: item.path, category: 'all', impactQuery: '' })
                                engine?.rig.panelOverview('review')
                              }}
                            >
                              <Focus size={15} />
                              只看这栋楼的影响
                            </button>
                          )}
                          <FunctionsChanged model={model} item={item} read={read} />
                        </>
                      )}
                      {item.reach && (!item.change || item.reach.trail) && (
                        <Trail
                          hit={item.reach}
                          version={version(item.side)}
                          read={(p, line) => read(item.side, p, line)}
                        />
                      )}
                    </div>
                  )}
                </div>
              )
            })}
        {!size && (
          <p>
            {query
              ? '没有符合条件的结果。'
              : viewLinks
                ? '未识别到连线增减。'
                : category === 'tests'
                  ? '此范围内未找到关联测试。'
                  : '未识别到其他受影响的文件。'}
          </p>
        )}
        {shown < size && (
          <button className="study-more" onClick={() => more(shown + 70)}>
            继续显示
          </button>
        )}
        <p>
          {viewLinks && links.length > maxStreets && '地图最多显示 ' + maxStreets + ' 对道路。'}
          静态推断，仅供排查。
          {viewLinks ? '重复调用按出现次数统计。' : '同文件中转不增加层数。测试按路径识别，未执行测试。'}
        </p>
      </div>
    </div>
  )
}
