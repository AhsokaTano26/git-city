import { Impact, type ImpactOptions } from './Impact.tsx'
import { compareGraph } from '../city/impact.ts'
import { dependency } from '../city/functions.ts'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowLeftRight,
  ChevronDown,
  ChevronRight,
  Crosshair,
  FileDiff,
  GitBranch,
  GitMerge,
  LocateFixed,
  Search,
  X,
} from 'lucide-react'
import { base, folder, revisionLabel, type Commit } from '../../shared/model.ts'
import { comparisonMap } from '../../shared/review.ts'
import type { Comparison, ComparisonRequest, Delta, Endpoint, LogEntry } from '../../shared/review.ts'
import { previousChange } from '../city/chapter.ts'
import { date, type View } from '../client.ts'
import type { Engine } from '../city/engine.ts'
import { Dialog, IconButton } from './Primitives.tsx'
import { CodeDiff } from './CodeDiff.tsx'
import { usePost } from './usePost.ts'
import type { Reading, ReviewState } from '../session.ts'
import type { Overlay } from '../city/overlay.ts'

export const pointAt = (view: View, index: number): Endpoint => ({
  branch: view.revision.branch,
  id: view.revision.commits[index].id,
  anchor: view.revision.anchor,
})
export function previousPair(view: View, index = view.frame.index): ComparisonRequest {
  const max = view.revision.commits.length - 1
  return {
    left: pointAt(view, Math.max(0, index - 1)),
    right: pointAt(view, index === 0 && max > 0 ? 1 : index),
  }
}
const match = (c: LogEntry, q: string) =>
  [c.id, c.author, c.message, date(c.time)].some((x) => x.toLowerCase().includes(q.trim().toLowerCase()))

function Entry({ item }: { item: LogEntry }) {
  return (
    <span>
      <b>{item.message || '无提交说明'}</b>
      <small>
        <code>{revisionLabel(item.id)}</code>　{date(item.time)}　{item.author}
      </small>
    </span>
  )
}

export function MergeDialog({
  view,
  close,
  visit,
  compare,
}: {
  view: View
  close: () => void
  visit: (id: string) => void
  compare: (pair: ComparisonRequest) => void
}) {
  const { data, error } = usePost<LogEntry[]>('merge', {
    session: view.revision.session,
    index: view.frame.index,
  })
  const [query, search] = useState('')
  const [limit, more] = useState(100)
  const list = data?.filter((c) => match(c, query))
  return (
    <Dialog title="合并记录" close={close} className="merge-dialog">
      <p>
        合并 {revisionLabel(view.revision.commits[view.frame.index].id)}{' '}
        {data ? '带入 ' + data.length + ' 个提交。按拓扑顺序排列。' : '正在读取分支记录…'}
      </p>
      {view.revision.scope && <p>包括未修改所选目录的提交。进入后仍只显示当前目录。</p>}
      <input
        aria-label="搜索合并记录"
        placeholder="搜索提交、作者、日期或说明"
        value={query}
        onChange={(e) => search(e.target.value)}
      />
      <div className="options scroll">
        {list?.slice(0, limit).map((c) => (
          <div className="merge-line" key={c.id}>
            <button onClick={() => visit(c.id)} title={'进入版本 ' + revisionLabel(c.id)}>
              <GitMerge size={16} />
              <Entry item={c} />
              <ChevronRight size={15} />
            </button>
            {c.parents?.[0] && (
              <IconButton
                label={'对比提交 ' + revisionLabel(c.id)}
                onClick={() => {
                  const at = (id: string) => ({ id, anchor: id, branch: view.revision.branch })
                  compare({ left: at(c.parents![0]), right: at(c.id) })
                }}
              >
                <FileDiff size={17} />
              </IconButton>
            )}
          </div>
        ))}
        {!!list && list.length > limit && (
          <button className="minor" onClick={() => more(limit + 100)}>
            更多提交
          </button>
        )}
        {list && !list.length && <p>没有符合条件的提交。</p>}
        {error && <p role="alert">{error}</p>}
      </div>
    </Dialog>
  )
}

type Key = 'left' | 'right'
function Picker({
  view,
  side,
  selected,
  close,
  choose,
}: {
  view: View
  side: Key
  selected: Endpoint
  close: () => void
  choose: (item: Endpoint) => void
}) {
  const [branch, select] = useState(selected.branch)
  const [anchor, setAnchor] = useState(selected.anchor)
  const [query, search] = useState('')
  const [limit, more] = useState(120)
  const { revision } = view
  const here = branch === revision.branch && anchor === revision.anchor
  const { data, error } = usePost<Commit[]>(
    'versions',
    here ? null : { session: revision.session, branch, anchor },
  )
  const history = here ? revision.commits : data
  const list = useMemo(() => history?.filter((c) => match(c, query)).reverse(), [history, query])
  return (
    <Dialog title={'选择版本 ' + (side === 'left' ? 'A' : 'B')} className="revision-picker" close={close}>
      <div className="point-search">
        <select
          aria-label="对比分支"
          value={branch}
          onChange={(e) => {
            select(e.target.value)
            setAnchor(undefined)
            search('')
            more(120)
          }}
        >
          {revision.branches.map((b) => (
            <option key={b} value={b}>
              {b}
            </option>
          ))}
        </select>
        <input
          aria-label="查找对比提交"
          placeholder="提交号、说明或作者"
          value={query}
          onChange={(e) => search(e.target.value)}
        />
      </div>
      {anchor && (
        <button className="minor" onClick={() => setAnchor(undefined)}>
          返回 {branch} 完整时间轴
        </button>
      )}
      <div className="options scroll">
        {list?.slice(0, limit).map((c) => (
          <button
            className={c.id === selected.id ? 'current' : ''}
            key={c.id}
            onClick={() => choose({ branch, anchor, id: c.id })}
          >
            <Entry item={c} />
            <ChevronRight size={16} />
          </button>
        ))}
        {list && list.length > limit && <button onClick={() => more(limit + 120)}>更多提交</button>}
        {!list?.length && <p>{error || (!list ? '正在加载分支…' : '没有匹配的提交。')}</p>}
      </div>
    </Dialog>
  )
}

const styles = {
  add: ['新建', '#51dfb8'],
  remove: ['拆除', '#fb7a67'],
  edit: ['修改', '#ffbd56'],
  rename: ['迁址', '#a6a4ff'],
  mode: ['权限', '#79c5ff'],
  config: ['配置', '#82dfef'],
} as const
type Side = NonNullable<ReviewState['side']>

function paint(side: Side, visible: Delta[]): Overlay {
  const colors = new Map<string, string>(),
    notes = new Map<string, string>()
  if (side === 'changes')
    for (const item of visible) {
      if (item.kind === 'config') continue
      const [name, tint] = styles[item.kind]
      colors.set(item.path, tint)
      const diff = item.after !== undefined && item.before !== undefined ? item.after - item.before : 0
      notes.set(item.path, name + (diff ? ' ' + (diff > 0 ? '+' : '') + diff + ' 行' : ''))
      if (item.oldPath) {
        colors.set(item.oldPath, tint)
        notes.set(item.oldPath, '迁至 ' + item.path)
      }
    }
  return { colors, notes, route: [], labels: false }
}
const count = (pair: Comparison, k: Delta['kind']) => pair.changes.filter((x) => x.kind === k).length
export interface MapPick {
  path: string
  open?: boolean
}
interface Props {
  initial: ReviewState
  report: (v: ReviewState) => void
  view: View
  engine: Engine | null
  selection?: MapPick
  close: () => void
  visit: (r: Endpoint, target?: Reading) => void
}
export function ReviewMode({ initial, report, view, engine, selection, close, visit }: Props) {
  const { revision, frame } = view
  const [request, set] = useState(() => {
    if (!revision.workspace) return initial.request
    function refresh(p: Endpoint) {
      const role = /^(index|worktree)-/.exec(p.id)?.[1]
      if (!role || p.branch !== revision.branch) return p
      const next = revision.commits.find((c) => c.preview === role)
      return next ? { ...p, id: next.id } : p
    }
    return { left: refresh(initial.request.left), right: refresh(initial.request.right) }
  })
  const rebound = request.left.id !== initial.request.left.id || request.right.id !== initial.request.right.id
  const recent = useMemo(() => {
    const { right } = request
    if (right.branch !== revision.branch || right.anchor !== revision.anchor) return -1
    const index = revision.commits.findIndex((c) => c.id === right.id)
    const last = previousChange(revision.commits, index)
    return last === index ? -1 : last
  }, [request, revision])
  const [editing, pick] = useState<Key>()
  const [side, show] = useState<Side>(initial.side ?? 'changes')
  const [settings, configure] = useState<ImpactOptions>({
    depth: initial.depth,
    imports: initial.imports,
    site: rebound ? undefined : initial.site,
    impactQuery: initial.impactQuery,
    impactRoot: initial.impactRoot,
    category: initial.category,
  })
  const [q, search] = useState(initial.query ?? '')
  const [kind, filter] = useState<Delta['kind'] | undefined>(initial.kind)
  const [limit, more] = useState(120)
  const [active, select] = useState(initial.path ?? '')
  const [diffPath, inspect] = useState(rebound ? undefined : initial.diff)
  const [collapsed, collapse] = useState(false)
  const { data: pair, error } = usePost<Comparison>('compare', { session: revision.session, ...request })
  const diff = diffPath ? pair?.changes.find((d) => d.path === diffPath) : undefined
  useLayoutEffect(
    () => report({ request, side, kind, query: q, path: active, diff: diffPath, ...settings }),
    [report, request, side, kind, q, active, diffPath, settings],
  )
  const list = useMemo(
    () =>
      pair?.changes.filter(
        (d) =>
          (!kind || d.kind === kind) &&
          [d.path, d.oldPath].some((p) => p?.toLowerCase().includes(q.trim().toLowerCase())),
      ) ?? [],
    [kind, q, pair],
  )
  const all = useMemo(() => (pair ? comparisonMap(pair) : undefined), [pair])
  const graph = useMemo(() => (pair && !all?.limit ? compareGraph(pair) : undefined), [pair, all])
  const totals = useMemo(() => {
    let added = 0,
      removed = 0
    for (const { side, arc } of graph?.sites ?? [])
      if (!dependency(arc)) {
        if (side === 'right') added++
        else removed++
      }
    return { added, removed }
  }, [graph])
  const analyzing = side === 'impact' && !!graph
  const scene = pair && (side === 'A' ? pair.left : side === 'B' ? pair.right : all?.frame)
  const addresses = useMemo(() => new Set(scene?.files.map((f) => f.path)), [scene])
  const fileMode = side === 'changes' || side === 'impact' ? all?.limit : scene?.overflow
  const row = useRef<HTMLButtonElement | null>(null)
  const onScreen = useRef<Comparison>(undefined)
  const previous = useRef<MapPick>(undefined)
  const returnTo = useRef(engine?.rig.bookmark())
  useLayoutEffect(() => {
    if (!engine) return
    return () => {
      engine.setOverlay()
      engine.setSelection(null, null)
      engine.setFrame(revision.workspace ?? revision.session, frame, revision.commits[frame.index].time, true)
      engine.rig.reset(true)
      if (returnTo.current) engine.rig.restore(returnTo.current)
    }
  }, [engine, revision, frame])
  useLayoutEffect(() => {
    if (!engine || !scene || !pair) return
    const current = side === 'A' ? pair.before : pair.after
    engine.setFrame(revision.workspace ?? revision.session, scene, current.time, true)
    if (onScreen.current !== pair) {
      const first = !onScreen.current
      onScreen.current = pair
      engine.rig.panelOverview('review')
      if (first && initial.camera) engine.rig.restore(initial.camera)
    }
  }, [pair, scene, side, engine, revision])
  useLayoutEffect(() => {
    if (!engine || !pair || analyzing) return
    engine.setOverlay(paint(side, list))
    const renamed = side === 'A' ? pair.changes.find((d) => d.path === active)?.oldPath : undefined
    engine.setSelection(renamed || active || null, null)
  }, [side, engine, pair, active, list, analyzing])
  useLayoutEffect(() => {
    if (!engine) return
    engine.setCovered(!!editing || !!diff)
    return () => engine.setCovered(false)
  }, [engine, editing, diff])
  useEffect(() => {
    if (!selection || selection === previous.current || !pair) return
    previous.current = selection
    const ix = pair.changes.findIndex((d) => d.path === selection.path || d.oldPath === selection.path)
    const change = pair.changes[ix]
    select(change?.path ?? selection.path)
    if (analyzing) {
      configure((s) => ({ ...s, site: undefined, category: 'all', impactQuery: '' }))
      collapse(false)
    }
    if (change) {
      collapse(false)
      filter(undefined)
      search('')
      more((n) => Math.max(n, ix + 1))
      if (selection.open) inspect(change.path)
    }
  }, [selection, pair, analyzing])
  useEffect(() => {
    row.current?.scrollIntoView({ block: 'nearest' })
  }, [active, limit, collapsed])
  const change = (next: ComparisonRequest) => {
    set(next)
    pick(undefined)
    inspect(undefined)
    show(side === 'impact' ? 'impact' : 'changes')
    configure({ depth: settings.depth, imports: settings.imports })
    filter(undefined)
    select('')
    search('')
    more(120)
  }
  const endpoint = (key: Key, name: string, c?: Commit) => {
    const ref = request[key]
    return (
      <button
        className="end-point"
        aria-label={'选择版本 ' + name}
        onClick={() => pick(key)}
        title={c?.message}
      >
        <strong>{name}</strong>
        <span>
          <b>
            <GitBranch size={13} />
            {ref.branch} <code>{revisionLabel(ref.id)}</code>
          </b>
          <small>{c ? date(c.time) + '　' + c.message : '选择分支或提交'}</small>
        </span>
        <ChevronDown size={17} />
      </button>
    )
  }
  return (
    <section aria-label="版本对比" className="review-mode">
      <div className="review-bar">
        {endpoint('left', 'A', pair?.before)}
        <IconButton label="交换版本" onClick={() => change({ left: request.right, right: request.left })}>
          <ArrowLeftRight size={18} />
        </IconButton>
        {endpoint('right', 'B', pair?.after)}
        <IconButton label="退出对比" onClick={close}>
          <X size={20} />
        </IconButton>
      </div>
      {!pair && (
        <div className="review-loading" aria-busy={!error}>
          {error ? '比较未完成' : '正在读取所选版本…'}
        </div>
      )}
      {fileMode && (
        <div className="review-loading">
          文件模式 · {all?.combined ? '两版共 ' : ''}
          {fileMode.total.toLocaleString()} 个文件
          <br />
          {all?.combined ? '选择 A 版或 B 版查看单独地图，点变更清单查看差异' : '在变更清单中查看代码差异'}
        </div>
      )}
      <div className="review-dock surface">
        {(['A', 'changes', 'impact', 'B'] as Side[]).map((k) => (
          <button
            key={k}
            aria-pressed={k === side}
            disabled={!pair || (k === 'impact' && !graph)}
            title={k === 'impact' && !graph ? '文件模式下暂不提供影响分析' : undefined}
            onClick={() => {
              show(k)
              collapse(false)
            }}
          >
            {k === 'changes' ? '变化' : k === 'impact' ? '影响' : k + ' 版'}
          </button>
        ))}
        <IconButton label="对比全景" onClick={() => engine?.rig.panelOverview('review')}>
          <LocateFixed size={18} />
        </IconButton>
      </div>
      <aside className={'review-list surface' + (collapsed ? ' folded' : '')}>
        <header>
          <button aria-expanded={!collapsed} onClick={() => collapse(!collapsed)}>
            <ChevronDown size={17} />
            {analyzing ? '改动影响' : '变更清单'}{' '}
            <b>{analyzing ? '静态分析' : (pair?.changes.length ?? '…')}</b>
          </button>
          <button
            className="go-side"
            disabled={!pair}
            onClick={() => visit(side === 'A' ? request.left : request.right)}
          >
            进入 {side === 'A' ? 'A' : 'B'} 版<ChevronRight size={15} />
          </button>
        </header>
        {analyzing && graph && (
          <Impact
            model={graph}
            engine={engine}
            folded={collapsed}
            options={settings}
            change={configure}
            active={active}
            select={select}
            diff={inspect}
            read={(side, path, line) => visit(request[side], { path, line })}
          />
        )}
        {!collapsed &&
          !analyzing &&
          (pair ? (
            <>
              <div className="delta-filters">
                {(Object.keys(styles) as Delta['kind'][]).map((k) => {
                  const n = count(pair, k)
                  return n ? (
                    <button
                      key={k}
                      aria-pressed={kind === k}
                      style={{ color: styles[k][1] }}
                      onClick={() => filter(kind === k ? undefined : k)}
                    >
                      <i />
                      {styles[k][0]} {n}
                    </button>
                  ) : null
                })}
              </div>
              {pair.left.overflow || pair.right.overflow ? (
                <p>有版本处于文件模式，可直接查看差异。</p>
              ) : (
                <p className="edge-count">
                  调用文件对 +{pair.calls.added} −{pair.calls.removed}　依赖 +{pair.imports.added} −
                  {pair.imports.removed}
                  {graph && (
                    <button
                      className="impact-summary"
                      onClick={() => {
                        show('impact')
                        configure({
                          ...settings,
                          category: 'links',
                          site: undefined,
                          impactQuery: '',
                          impactRoot: undefined,
                          imports: false,
                        })
                      }}
                    >
                      函数连线 +{totals.added} −{totals.removed}
                      <ChevronRight size={14} />
                    </button>
                  )}
                </p>
              )}
              {!pair.changes.length ? (
                <div className="quiet">
                  <p>两版的可见源码文件相同。</p>
                  {recent > 0 && (
                    <button className="minor" onClick={() => change(previousPair(view, recent))}>
                      查看最近一次源码变化
                    </button>
                  )}
                </div>
              ) : (
                <>
                  <label className="inline-search">
                    <Search size={15} />
                    <input
                      aria-label="筛选变更"
                      placeholder="筛选文件或目录"
                      value={q}
                      onChange={(e) => search(e.target.value)}
                    />
                  </label>
                  <div className="delta-items scroll">
                    {list.slice(0, limit).map((d) => {
                      const focus = side === 'A' && d.oldPath ? d.oldPath : d.path
                      const canLocate = !fileMode && addresses.has(focus)
                      const delta =
                        d.after !== undefined && d.before !== undefined ? d.after - d.before : undefined
                      return (
                        <div className={'delta-row' + (active === d.path ? ' current' : '')} key={d.path}>
                          <button
                            ref={active === d.path ? row : undefined}
                            title={d.path + ' · 查看代码差异'}
                            onClick={() => {
                              select(d.path)
                              inspect(d.path)
                            }}
                          >
                            <span style={{ color: styles[d.kind][1] }}>{styles[d.kind][0]}</span>
                            <span>
                              <b>{base(d.path)}</b>
                              <small>{d.oldPath ? d.oldPath + ' → ' + d.path : folder(d.path)}</small>
                            </span>
                            <code>{delta === undefined ? '' : delta > 0 ? '+' + delta : delta || '±0'}</code>
                          </button>
                          <IconButton
                            label={'定位 ' + d.path}
                            disabled={!canLocate}
                            onClick={() => {
                              select(d.path)
                              engine?.locate(focus)
                            }}
                          >
                            <Crosshair size={16} />
                          </IconButton>
                        </div>
                      )
                    })}
                    {!list.length && <p>没有符合条件的变更。</p>}
                    {list.length > limit && (
                      <button className="minor" onClick={() => more(limit + 120)}>
                        继续显示
                      </button>
                    )}
                  </div>
                </>
              )}
            </>
          ) : (
            <p>{error || '正在比较目录树…'}</p>
          ))}
      </aside>
      {editing && (
        <Picker
          side={editing}
          view={view}
          selected={request[editing]}
          close={() => pick(undefined)}
          choose={(p) => change({ ...request, [editing]: p })}
        />
      )}
      {diff && (
        <CodeDiff
          session={revision.session}
          request={request}
          change={diff}
          read={visit}
          close={() => inspect(undefined)}
        />
      )}
    </section>
  )
}
