import { useLayoutEffect, useMemo, useState } from 'react'
import {
  ArrowLeft,
  ArrowDownUp,
  Waypoints,
  ChevronDown,
  ChevronRight,
  CodeXml,
  Crosshair,
  Folder,
  LocateFixed,
  MapPinned,
  Route,
  Search,
  X,
} from 'lucide-react'
import { base, folder } from '../../shared/model.ts'
import type { Engine } from '../city/engine.ts'
import type { Overlay } from '../city/overlay.ts'
import {
  regions,
  journeys,
  journeyMap,
  routesByKind,
  planJourney,
  type Atlas,
  type Journey,
  type RouteKind,
} from '../city/atlas.ts'
import type { View } from '../client.ts'
import { waypoint, type StudyState } from '../session.ts'
import { IconButton } from './Primitives.tsx'
import { FunctionLens } from './Functions.tsx'
import { Health } from './Health.tsx'
import './study.css'

const tabs = { areas: '行政区', routes: '业务路线', functions: '函数关系', health: '城市健康' } as const
interface StudyProps {
  view: View
  engine: Engine
  state: StudyState
  set: (v: StudyState) => void
  close: () => void
  read: (path: string, line?: number) => void
  seek: (index: number) => void
}
export interface LensProps extends StudyProps {
  atlas: Atlas
  path?: string
  mark: (p?: string) => void
}

export function Study(props: StudyProps) {
  const { state, view, engine, set, close } = props
  const [fold, collapse] = useState(false)
  const atlas = useMemo(() => regions(view.frame), [view.frame])
  const path = state.path && atlas.byPath.has(state.path) ? state.path : undefined
  const mark = (p?: string) => set({ ...state, path: p, area: undefined, route: undefined, nav: undefined })
  const lens = { ...props, atlas, path, mark }
  useLayoutEffect(() => {
    if (!path && !state.route) engine.rig.panelOverview()
    return () => {
      engine.setOverlay()
      engine.setSelection(null, null)
    }
  }, [engine])
  useLayoutEffect(() => {
    engine.setSelection(path ?? null, null)
    if (path && !(state.tab === 'functions' && state.symbol)) engine.locate(path)
    collapse(false)
  }, [engine, path, state.tab])
  return (
    <aside aria-label="城市分析面板" className={'surface study' + (fold ? ' folded' : '')}>
      <header>
        <nav>
          {(Object.keys(tabs) as (keyof typeof tabs)[]).map((tab) => (
            <button
              key={tab}
              aria-pressed={state.tab === tab}
              onClick={() => {
                collapse(false)
                set({ ...state, tab, path, area: undefined, route: undefined, nav: undefined })
                if (!path) engine.rig.panelOverview()
              }}
            >
              {tabs[tab]}
            </button>
          ))}
        </nav>
        <IconButton label={fold ? '展开面板' : '收起面板'} onClick={() => collapse(!fold)}>
          <ChevronDown size={16} />
        </IconButton>
        <IconButton label="关闭城市分析" onClick={close}>
          <X size={17} />
        </IconButton>
      </header>
      <div className="study-body" hidden={fold}>
        {state.tab === 'areas' ? (
          <Areas {...lens} />
        ) : state.tab === 'routes' ? (
          <Routes {...lens} />
        ) : state.tab === 'functions' ? (
          <FunctionLens {...lens} />
        ) : (
          <Health {...lens} />
        )}
      </div>
    </aside>
  )
}

function Filter({ value, change, label }: { value: string; change: (q: string) => void; label: string }) {
  return (
    <label className="inline-search">
      <Search size={15} />
      <input
        aria-label={label}
        placeholder={label}
        type="search"
        spellCheck={false}
        value={value}
        onChange={(e) => change(e.target.value)}
      />
    </label>
  )
}

function Areas({ atlas, engine, path, mark, read, set, state }: LensProps) {
  const q = state.areaQuery ?? ''
  const area = path ? atlas.byPath.get(path) : atlas.list.find((a) => a.id === state.area)
  const filter = q.trim().toLowerCase()
  const subset = useMemo(
    () => atlas.list.filter((a) => [a.id, a.name, ...a.paths].some((t) => t.toLowerCase().includes(filter))),
    [atlas, filter],
  )
  const overlay = useMemo(() => {
    const colors = new Map<string, string>(),
      notes = new Map<string, string>()
    for (const item of area ? [area] : subset)
      for (const p of item.paths) {
        colors.set(p, item.color)
        notes.set(p, item.name)
      }
    const areas = area
      ? undefined
      : subset
          .slice(0, 24)
          .map((a) => ({ path: a.landmark ?? a.paths[0], label: a.name, count: a.paths.length }))
    return { colors, notes, route: [], labels: false, areas } satisfies Overlay
  }, [area, subset])
  useLayoutEffect(() => engine.setOverlay(overlay), [overlay, engine])
  if (!area)
    return (
      <>
        <div className="lens-intro">
          <MapPinned size={17} />
          <b>{atlas.list.length} 个行政区</b>
          <span>按服务和目录划分</span>
        </div>
        <Filter value={q} change={(areaQuery) => set({ ...state, areaQuery })} label="查找服务、区域或文件" />
        <div className="study-list scroll">
          {subset.map((a) => (
            <button
              className="lens-row area-row"
              key={a.id}
              onClick={() => {
                set({ ...state, area: a.id, path: undefined })
                engine.focusGroup(a.paths)
              }}
            >
              <i style={{ background: a.color }} />
              <span>
                <b>{a.name}</b>
                <small title={a.id}>{a.id === '.' ? '根目录' : a.id}</small>
              </span>
              <span>
                <b>{a.paths.length} 栋</b>
                <small>{a.streets.size} 街区</small>
              </span>
              <ChevronRight size={15} />
            </button>
          ))}
          {!subset.length && <p className="study-note">没有匹配的行政区。</p>}
        </div>
      </>
    )
  return (
    <div className="scroll study-list area-detail" key={area.id}>
      <div className="study-back">
        <button
          onClick={() => {
            mark()
            engine.rig.panelOverview()
          }}
        >
          <ArrowLeft size={16} />
          全部行政区
        </button>
        <IconButton label="定位行政区" onClick={() => engine.focusGroup(area.paths)}>
          <LocateFixed size={16} />
        </IconButton>
      </div>
      <h3>
        <i style={{ background: area.color }} />
        {area.name}
        <small>{area.id}</small>
      </h3>
      <p className="area-recap">
        {area.paths.length} 栋 · {area.lines.toLocaleString()} 行 · {area.tests} 个测试文件
        <br />
        跨区调用　发出 {area.outgoing}　接收 {area.incoming}
      </p>
      {area.landmark && (
        <button className="visit-site" onClick={() => mark(area.landmark)}>
          <MapPinned size={16} />
          {atlas.guide.byPath.get(area.landmark)!.name} <code>{base(area.landmark)}</code>
          <ChevronRight size={15} />
        </button>
      )}
      {[...area.streets].map(([street, files]) => (
        <details
          key={street}
          open={files.some((f) => f.path === path) || area.streets.size === 1 || undefined}
        >
          <summary>
            <Folder size={14} />
            <span title={street}>{street === '.' ? '根目录' : street}</span>
            <small>{files.length}</small>
          </summary>
          {files.map((f) => (
            <div className={'study-file' + (path === f.path ? ' on' : '')} key={f.path}>
              <button title={'定位 ' + f.path} onClick={() => mark(f.path)}>
                <span>{base(f.path)}</span>
                <small>{f.lines} 行</small>
              </button>
              <IconButton
                label={'追踪 ' + f.path}
                onClick={() => set({ ...state, tab: 'routes', path: f.path })}
              >
                <Route size={15} />
              </IconButton>
              <IconButton label={'查看 ' + f.path} onClick={() => read(f.path)}>
                <CodeXml size={16} />
              </IconButton>
            </div>
          ))}
        </details>
      ))}
    </div>
  )
}

function Routes({ view, engine, path, mark, atlas, read, state, set }: LensProps) {
  const data = useMemo(() => journeys(view.frame, atlas), [view.frame, atlas])
  const nav = state.nav
  const planned = useMemo(
    () => (nav?.to && nav.from ? planJourney(data, nav.from, nav.to, nav.imports) : undefined),
    [nav, data],
  )
  const selected = nav ? planned : data.find((x) => x.id === state.route)
  const { routeType: type = '', routeQuery: q = '' } = state
  const [limit, more] = useState(90)
  const [trail, save] = useState<StudyState[]>([])
  const query = q.trim().toLowerCase()
  const linked = useMemo(
    () =>
      data.filter((item) => (!path || item.paths.includes(path)) && (!query || item.search.includes(query))),
    [data, path, query],
  )
  const visible = useMemo(() => linked.filter((item) => !type || item.kind === type), [linked, type])
  const kinds = Object.keys(routesByKind) as RouteKind[]
  const map = useMemo(() => journeyMap(selected, path), [selected, path])
  useLayoutEffect(() => {
    engine.setOverlay(map)
    if (selected) engine.focusGroup(selected.paths)
  }, [engine, map, selected])
  function follow(next: string) {
    if (selected) save([...trail.slice(-20), state])
    set({ ...state, path: next, route: undefined, routeType: '', routeQuery: '', nav: undefined })
    more(90)
  }
  const back = () => {
    if (trail.length) {
      set(trail.at(-1)!)
      save(trail.slice(0, -1))
    }
  }
  if (nav)
    return (
      <Planner
        {...{ engine, view, atlas, read, follow, state, set, planned }}
        close={() => {
          mark(path)
          engine.rig.panelOverview()
        }}
      />
    )
  if (selected)
    return (
      <div className="study-list scroll route-detail" key={selected.id}>
        <div className="study-back">
          <button
            onClick={() => {
              set({ ...state, route: undefined })
              if (path) engine.locate(path)
              else engine.rig.panelOverview()
            }}
          >
            <ArrowLeft size={16} />
            路线列表
          </button>
          {trail.length > 0 && <button onClick={back}>上一条路线</button>}
          <IconButton label="定位整条路线" onClick={() => engine.focusGroup(selected.paths)}>
            <LocateFixed size={17} />
          </IconButton>
        </div>
        <h3 title={selected.name}>{selected.name}</h3>
        <div className="route-type">
          {routesByKind[selected.kind]} · {selected.steps.length + 1} 站 ·{' '}
          {selected.inferred ? '静态推断' : '源码解析'}
        </div>
        <Stops item={selected} atlas={atlas} engine={engine} read={read} follow={follow} />
        {selected.inferred && <p className="study-note">依据接口、类型或回调推断。运行时的分派可能不同。</p>}
      </div>
    )
  return (
    <>
      <div className="study-controls">
        <select
          aria-label="路线类型"
          value={type}
          onChange={(e) => {
            set({ ...state, routeType: e.target.value as RouteKind | '' })
            more(90)
          }}
        >
          <option value="">全部路线</option>
          {kinds.map((k) => (
            <option key={k} value={k}>
              {routesByKind[k]} · {linked.filter((r) => r.kind === k).length}
            </option>
          ))}
        </select>
        <Filter
          label="查找方法或路径"
          value={q}
          change={(v) => {
            set({ ...state, routeQuery: v })
            more(90)
          }}
        />
      </div>
      {path && (
        <button
          className="visit-site"
          title={path}
          onClick={() => {
            mark()
            engine.rig.panelOverview()
          }}
        >
          <Crosshair size={14} />
          <code>{path}</code>
          <X size={15} />
        </button>
      )}
      <div className="study-meta">
        <b>{visible.length.toLocaleString()} 条路线</b>
        {trail.length > 0 ? (
          <button onClick={back}>返回上一条路线</button>
        ) : (
          <button
            className="to-planner"
            onClick={() =>
              set({ ...state, path: undefined, nav: { from: path, choose: path ? 'to' : 'from' } })
            }
          >
            <Waypoints size={14} />
            两点寻路
          </button>
        )}
      </div>
      <div className="study-list scroll" key={[path, type, query].join('|')}>
        {visible.slice(0, limit).map((item) => {
          const a = item.paths[0],
            b = item.paths.at(-1)!
          return (
            <button
              className="lens-row route-row"
              key={item.id}
              onClick={() => set({ ...state, route: item.id })}
            >
              <span>
                <b title={item.name}>{item.name}</b>
                <small title={item.paths.join(' → ')}>
                  {atlas.byPath.get(a)?.name} → {atlas.byPath.get(b)?.name} · {item.paths.length} 站
                </small>
              </span>
              <small>{routesByKind[item.kind]}</small>
              <ChevronRight size={15} />
            </button>
          )
        })}
        {visible.length > limit && (
          <button className="study-more" onClick={() => more(limit + 100)}>
            更多路线
          </button>
        )}
        {!visible.length && (
          <p className="study-note">
            当前条件下没有识别到路线。
            {(!!type || !!q || !!path) && (
              <button
                onClick={() => {
                  set({ ...state, routeType: '', routeQuery: '', path: undefined, route: undefined })
                  engine.rig.panelOverview()
                }}
              >
                查看全部
              </button>
            )}
          </p>
        )}
      </div>
    </>
  )
}

function Stops({
  item,
  atlas,
  engine,
  read,
  follow,
}: {
  item: Journey
  atlas: Atlas
  engine: Engine
  read: StudyProps['read']
  follow: (path: string) => void
}) {
  const [current, highlight] = useState(-1)
  return (
    <ol className="stops">
      {item.paths.map((path, i) => {
        const prev = item.steps[i - 1],
          next = item.steps[i]
        const line = prev?.targetLine ?? next?.line,
          other = next?.line !== line ? next?.line : undefined
        const info = atlas.guide.byPath.get(path)
        const role =
          prev?.kind === 'implements'
            ? '接口实现'
            : prev?.kind === 'rpc'
              ? 'RPC 声明'
              : next?.kind === 'implements'
                ? '接口声明'
                : next?.kind === 'rpc'
                  ? 'RPC 调用'
                  : info?.name
        return (
          <li key={i} className={i === current ? 'current' : ''}>
            <button
              className="station"
              title={'定位 ' + path}
              onClick={() => {
                highlight(i)
                engine.locate(path)
              }}
            >
              <em>{i + 1}</em>
              <span>
                <small>
                  {atlas.byPath.get(path)?.name} · {role}
                </small>
                <b>{base(path)}</b>
                <code>{folder(path)}</code>
              </span>
              <Crosshair size={14} />
            </button>
            {item.id === 'navigation' && next && (
              <div className="waypoint-link" title={next.name}>
                {routesByKind[next.kind]} · {next.name}
              </div>
            )}
            <div className="stop-actions">
              <button
                aria-label={'查看 ' + path + (line ? ' 第 ' + line + ' 行' : '')}
                onClick={() => read(path, line)}
              >
                <CodeXml size={14} />
                {line ? 'L' + line : '源码'}
              </button>
              {next?.via?.map((helper) => (
                <button
                  key={helper.id}
                  title={'经同文件函数 ' + helper.name}
                  onClick={() => read(path, helper.line)}
                >
                  经 {helper.name} · L{helper.line}
                </button>
              ))}
              {other && (
                <button onClick={() => read(path, other)}>
                  {next.kind === 'call' || next.kind === 'rpc' ? '调用' : '出发'} L{other}
                </button>
              )}
              <button onClick={() => follow(path)}>
                沿此站追踪
                <ChevronRight size={12} />
              </button>
            </div>
          </li>
        )
      })}
    </ol>
  )
}

function Planner({
  view,
  engine,
  atlas,
  state,
  set,
  planned,
  close,
  read,
  follow,
}: Pick<LensProps, 'view' | 'engine' | 'atlas' | 'state' | 'set' | 'read' | 'close'> & {
  planned?: Journey
  follow: (p: string) => void
}) {
  const nav = state.nav!
  const [q, search] = useState('')
  const [limit, more] = useState(60)
  const choosing = nav.choose || (nav.from && nav.to ? undefined : nav.from ? 'to' : 'from')
  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase()
    return view.frame.files.filter(
      (f) =>
        f.path.toLowerCase().includes(needle) ||
        atlas.guide.byPath.get(f.path)?.name.toLowerCase().includes(needle),
    )
  }, [q, atlas, view.frame])
  const change = (choose: 'from' | 'to') => {
    search('')
    more(60)
    set({ ...state, nav: { ...nav, choose } })
  }
  return (
    <div className="study-list scroll planner">
      <div className="study-back">
        <button onClick={close}>
          <ArrowLeft size={16} />
          路线列表
        </button>
        {planned && (
          <IconButton label="查看完整路线" onClick={() => engine.focusGroup(planned.paths)}>
            <LocateFixed size={16} />
          </IconButton>
        )}
      </div>
      <div className="waypoints">
        <div>
          {(['from', 'to'] as const).map((key) => (
            <button key={key} title={nav[key]} aria-pressed={choosing === key} onClick={() => change(key)}>
              <b>{key === 'from' ? '起' : '终'}</b>
              <span>{nav[key] || '选取建筑'}</span>
            </button>
          ))}
        </div>
        <IconButton
          label="交换起终点"
          onClick={() => set({ ...state, nav: { ...nav, from: nav.to, to: nav.from, choose: undefined } })}
        >
          <ArrowDownUp size={17} />
        </IconButton>
      </div>
      {choosing ? (
        <div key={choosing}>
          <Filter
            label={'查找' + (choosing === 'from' ? '起点' : '终点') + '文件或地标'}
            value={q}
            change={(value) => {
              search(value)
              more(60)
            }}
          />
          <div className="study-meta">
            <span>也可以点选地图上的建筑</span>
            {nav.from && nav.to && (
              <button onClick={() => set({ ...state, nav: { ...nav, choose: undefined } })}>取消选择</button>
            )}
          </div>
          {filtered.slice(0, limit).map((f) => (
            <button
              className="lens-row"
              key={f.path}
              title={f.path}
              onClick={() => {
                search('')
                more(60)
                set({ ...state, nav: waypoint(nav, f.path) })
              }}
            >
              <span>
                <b>{base(f.path)}</b>
                <small>{folder(f.path)}</small>
              </span>
              <small>{atlas.byPath.get(f.path)?.name}</small>
              <ChevronRight size={15} />
            </button>
          ))}
          {!filtered.length && <p className="study-note">没有匹配的文件。</p>}
          {filtered.length > limit && (
            <button className="study-more" onClick={() => more(limit + 60)}>
              更多文件
            </button>
          )}
        </div>
      ) : (
        <>
          <div className="study-meta">
            <b>{planned ? '最短路线 · ' + planned.paths.length + ' 站' : '暂无路线'}</b>
            <label>
              <input
                type="checkbox"
                checked={!!nav.imports}
                onChange={() => set({ ...state, nav: { ...nav, imports: !nav.imports } })}
              />
              允许依赖中转
            </label>
          </div>
          {planned ? (
            <>
              <Stops item={planned} atlas={atlas} engine={engine} read={read} follow={follow} />
              <p className="study-note">
                按文件间的有向关系查找。{planned.inferred ? '含推断关系。' : ''}实际调用顺序取决于运行时。
              </p>
            </>
          ) : (
            <p className="study-note">
              {nav.from === nav.to
                ? '起点和终点是同一栋建筑。'
                : '当前版本未找到这个方向的连接。可交换起终点或允许依赖中转。'}
            </p>
          )}
        </>
      )}
    </div>
  )
}
