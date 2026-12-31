import { useState } from 'react'
import {
  ArrowDownLeft,
  ArrowUpRight,
  ChevronRight,
  Crosshair,
  Clock3,
  DoorOpen,
  FileCode2,
  Folder,
  Route,
  TrainFront,
  X,
} from 'lucide-react'
import type { Snapshot, SourceFile } from '../../shared/model.ts'
import { base, folder } from '../../shared/model.ts'
import { IconButton, PlaceSymbol } from './Primitives.tsx'
import { directory } from '../city/roles.ts'
import { date } from '../client.ts'

export function DistrictPanel({
  name,
  files,
  close,
  choose,
}: {
  name: string
  files: SourceFile[]
  close: () => void
  choose: (path: string) => void
}) {
  const list = files.filter((file) => folder(file.path) === name).sort((a, b) => b.lines - a.lines)
  return (
    <aside className="inspector surface" aria-label="街区建筑">
      <header>
        <Folder size={21} />
        <h2>{name === '.' ? '根目录' : name}</h2>
        <IconButton label="关闭街区" onClick={close}>
          <X size={18} />
        </IconButton>
      </header>
      <small className="subtitle">
        {list.length} 栋建筑 · {list.reduce((n, f) => n + f.lines, 0).toLocaleString()} 行代码
      </small>
      <div className="options scroll">
        {list.map((file) => (
          <button key={file.path} onClick={() => choose(file.path)}>
            <FileCode2 size={17} />
            <span>{base(file.path)}</span>
            <small>{file.lines}</small>
          </button>
        ))}
      </div>
    </aside>
  )
}

export function Inspector({
  file,
  frame,
  choose,
  trace,
  routes,
  close,
  enter,
  focus,
  time,
  openDistrict,
}: {
  file: SourceFile
  frame: Snapshot
  choose: (path: string) => void
  trace: (path: string | null) => void
  routes: () => void
  close: () => void
  enter: () => void
  time: number
  openDistrict: (path: string) => void
  focus: () => void
}) {
  const linked = frame.links.filter((l) => l.to === file.path || l.from === file.path)
  const calls = linked.filter((l) => l.kind === 'call'),
    imports = linked.filter((l) => l.kind === 'import')
  const guide = directory(frame.files, frame.theme)
  const use = guide.byPath.get(file.path)!
  const hall = use.landmark === 'hall'
  const connected = new Set(linked.map((l) => (l.to === file.path ? l.from : l.to)))
  const neighbors = hall
    ? guide.places.filter((p) => p.path !== file.path && connected.has(p.path)).map((p) => p.path)
    : use.landmark
      ? frame.files
          .filter((f) => guide.byPath.get(f.path)!.area === use.area && f.path !== file.path)
          .sort((a, b) => a.path.localeCompare(b.path))
          .map((f) => f.path)
      : []
  const district = folder(file.path)
  const defaultTab = calls.length ? 'call' : 'import'
  const [choice, setTab] = useState(neighbors.length ? 'nearby' : defaultTab)
  const tab = choice === 'nearby' && !neighbors.length ? defaultTab : choice
  const list = tab === 'call' ? calls : imports
  return (
    <aside className="inspector surface" aria-label="建筑详情">
      <header>
        {use.landmark ? <PlaceSymbol kind={use.landmark} /> : <FileCode2 size={21} />}
        <h2 title={file.path}>
          {use.landmark && <strong>{use.name}</strong>}
          {base(file.path)}
        </h2>
        <IconButton label="关闭详情" onClick={close}>
          <X size={18} />
        </IconButton>
      </header>
      <button className="file-path" title={'打开街区 ' + district} onClick={() => openDistrict(district)}>
        {district === '.' ? '根目录' : district} <ChevronRight size={13} />
      </button>
      <div className="facts">
        <b>{file.lines.toLocaleString()}</b> 行代码 <i />
        {file.language}
        {hall ? (
          <span className="commit-clock" title="钟楼指针显示本次提交的 UTC 时间">
            <Clock3 size={13} />
            {date(time, true).slice(11, 16)} UTC
          </span>
        ) : (
          (use.landmark || use.purpose !== 'office') && (
            <>
              <i />
              {use.landmark ? use.zone : use.name}
            </>
          )
        )}
      </div>
      <div className="inspect-actions">
        <button title="阅读当前提交的源码" className="primary" onClick={enter}>
          <DoorOpen size={18} />
          进入建筑
        </button>
        <IconButton label="业务路线" onClick={routes}>
          <Route size={18} />
        </IconButton>
        <IconButton label="定位建筑" onClick={focus}>
          <Crosshair size={19} />
        </IconButton>
      </div>
      <nav className={'tabs' + (neighbors.length ? ' civic-tabs' : '')}>
        {!!neighbors.length && (
          <button
            aria-pressed={tab === 'nearby'}
            className={tab === 'nearby' ? 'active' : ''}
            onClick={() => setTab('nearby')}
          >
            {hall ? '服务' : '同区'} {neighbors.length}
          </button>
        )}
        <button
          aria-pressed={tab === 'call'}
          className={tab === 'call' ? 'active' : ''}
          onClick={() => setTab('call')}
        >
          <Route size={16} />
          {neighbors.length ? '调用' : '调用道路'} {calls.length}
        </button>
        <button
          aria-pressed={tab === 'import'}
          className={tab === 'import' ? 'active' : ''}
          onClick={() => setTab('import')}
        >
          <TrainFront size={16} />
          {neighbors.length ? '依赖' : '依赖地铁'} {imports.length}
        </button>
      </nav>
      <div className="options scroll" onPointerLeave={() => trace(null)}>
        {tab === 'nearby'
          ? neighbors.map((path) => {
              const other = guide.byPath.get(path)!
              return (
                <button key={path} onClick={() => choose(path)} title={path}>
                  {other.landmark ? <PlaceSymbol kind={other.landmark} /> : <FileCode2 size={16} />}
                  <span>
                    <b>{other.landmark ? other.name : base(path)}</b>
                    <small>{other.landmark ? path : other.name + ' · ' + folder(path)}</small>
                  </span>
                  <ChevronRight size={16} />
                </button>
              )
            })
          : list.map((l) => {
              const out = l.from === file.path
              const path = out ? l.to : l.from
              const label =
                (l.inferred ? '推测' : '') +
                (tab === 'call'
                  ? out
                    ? '调用'
                    : '被调用'
                  : out
                    ? l.module
                      ? '包依赖'
                      : '依赖'
                    : l.module
                      ? '包被引用'
                      : '被依赖')
              return (
                <button
                  key={l.from + '|' + l.to}
                  onClick={() => choose(path)}
                  onPointerEnter={() => trace(path)}
                  title={label + ' · ' + (l.module ? l.module + ' · 站点文件 ' : '') + path}
                >
                  {out ? (
                    <ArrowUpRight className="outgoing" size={17} />
                  ) : (
                    <ArrowDownLeft className="incoming" size={17} />
                  )}
                  <span>
                    <b>
                      {guide.byPath.get(path)?.landmark ? guide.byPath.get(path)!.name + ' · ' : ''}
                      {base(path)}
                    </b>
                    <small title={path}>
                      {label} · {l.module || folder(path)}
                      {!l.module && l.names.length ? ' · ' + l.names.join(', ') : ''}
                    </small>
                  </span>
                  <ChevronRight size={16} />
                </button>
              )
            })}
        {tab !== 'nearby' && list.length === 0 && (
          <p className="no-connections">当前版本未识别到跨文件{tab === 'call' ? '调用' : '依赖'}。</p>
        )}
      </div>
    </aside>
  )
}
