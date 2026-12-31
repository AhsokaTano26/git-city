import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import {
  ChevronDown,
  CircleAlert,
  GitBranch,
  Landmark,
  BookMarked,
  CircleHelp,
  LoaderCircle,
  Search,
  X,
} from 'lucide-react'
import type { OpenOptions } from '../shared/model.ts'
import { folder } from '../shared/model.ts'
import { Engine } from './city/engine.ts'
import { directory } from './city/roles.ts'
import type { Layers } from './city/transport.ts'
import { useRepository } from './client.ts'
import { Timeline } from './ui/Timeline.tsx'
import { IconButton } from './ui/Primitives.tsx'
import { BranchDialog, ChangeDialog, CommitDialog, Help, RepoDialog, SearchDialog } from './ui/Dialogs.tsx'
import { Inspector, DistrictPanel } from './ui/Inspector.tsx'
import { MapControls, Walker } from './ui/MapControls.tsx'
import './style.css'

const Reader = lazy(() => import('./ui/Reader.tsx'))
type Popup = 'repo' | 'branch' | 'search' | 'places' | 'history' | 'changes' | 'help' | null

function App() {
  const app = useRepository()
  const { view, open, opening, error, setError, setPlaying } = app
  const frame = view?.frame,
    revision = view?.revision
  const canvas = useRef<HTMLCanvasElement>(null),
    pins = useRef<HTMLDivElement>(null),
    hint = useRef<HTMLDivElement>(null)
  const compass = useRef<HTMLSpanElement>(null)
  const [engine, setEngine] = useState<Engine | null>(null)
  const [graphicsError, setGraphicsError] = useState('')
  const [popup, setPopup] = useState<Popup>(null)
  const [selected, setSelected] = useState<string | null>(null)
  const [tracing, setTracing] = useState<string | null>(null)
  const [district, setDistrict] = useState<string | null>(null)
  const [layers, setLayers] = useState<Layers>({
    labels: true,
    metro: true,
    calls: true,
    traffic: true,
    all: false,
    daylight: false,
  })
  const [menu, setMenu] = useState(false)
  const [walking, setWalking] = useState(false)
  const [near, setNear] = useState<string | null>(null)
  const [inside, setInside] = useState<string | null>(null)
  const [entering, setEntering] = useState(false)
  const [localPath, setLocalPath] = useState('')
  const pendingSelection = useRef<{ index: number; path: string } | null>(null)
  const guide = frame && directory(frame.files, frame.theme)
  const file = frame?.files.find((f) => f.path === selected)
  const panel = !!(file || district)
  const closePopup = () => {
    setPopup(null)
    setError('')
  }
  const closePanel = () => {
    setSelected(null)
    setDistrict(null)
    setTracing(null)
    engine?.rig.releasePanel()
  }
  const show = (name: Popup) => {
    setPlaying(false)
    setPopup(name)
    setMenu(false)
    engine?.rig.clearKeys()
  }
  const choose = (path: string | null, focus = false) => {
    setMenu(false)
    setDistrict(null)
    setTracing(null)
    setSelected(path)
    if (path) setPlaying(false)
    if (focus && path) engine?.locate(path)
  }
  const enter = (path: string) => {
    if (
      !engine ||
      opening ||
      inside ||
      entering ||
      frame?.index !== app.goal ||
      !frame?.files.some((f) => f.path === path)
    )
      return
    setPlaying(false)
    setEntering(true)
    setMenu(false)
    setError('')
    void import('./ui/Reader.tsx')
    engine.enter(path, () => {
      setInside(path)
      setEntering(false)
    })
  }
  const exit = () => {
    setInside(null)
    setEntering(false)
    engine?.exit()
  }
  const submit = async (options: OpenOptions) => {
    if (await open(options)) {
      pendingSelection.current = null
      if (options.path) setLocalPath(options.path)
      closePopup()
      closePanel()
      setMenu(false)
      engine?.rig.setWalk(false)
    }
  }
  const openDistrict = (name: string) => {
    setMenu(false)
    setPlaying(false)
    setSelected(null)
    setTracing(null)
    setDistrict(name)
    engine?.setSelection(null, null)
    engine?.focusDistrict(name)
  }
  const actions = useRef({ enter, choose, openDistrict })
  useLayoutEffect(() => {
    actions.current = { enter, choose, openDistrict }
  })

  useLayoutEffect(() => {
    let scene: Engine
    try {
      scene = new Engine(
        canvas.current!,
        pins.current!,
        hint.current!,
        compass.current!,
        {
          select: (path, focus) => actions.current.choose(path, focus),
          enter: (path) => actions.current.enter(path),
          district: (name) => actions.current.openDistrict(name),
          walk: setWalking,
          target: setNear,
          error: setGraphicsError,
        },
        layers,
      )
    } catch (e) {
      console.error(e)
      setGraphicsError('浏览器未能启用 WebGL 2。请打开硬件加速，或换用近期版本的 Chrome 或 Safari。')
      return
    }
    setEngine(scene)
    return () => scene.dispose()
  }, [])

  useLayoutEffect(() => {
    if (engine && frame && revision) {
      engine.setFrame(revision.session, frame, revision.commits[frame.index].time)
      if (inside && !frame.files.some((f) => f.path === inside)) {
        exit()
        setError('此版本的文件过大或为二进制，已返回地图。')
      }
      if (selected && !frame.files.some((f) => f.path === selected)) {
        setSelected(null)
        setTracing(null)
      }
      if (tracing && !frame.files.some((f) => f.path === tracing)) setTracing(null)
      if (district && !frame.files.some((f) => folder(f.path) === district)) setDistrict(null)
      if (pendingSelection.current?.index === frame.index) {
        const { path } = pendingSelection.current
        pendingSelection.current = null
        if (frame.files.some((f) => f.path === path)) choose(path, true)
        else setError('该文件过大或为二进制文件，当前版本无法预览。')
      }
    }
  }, [engine, frame, revision])
  useLayoutEffect(() => engine?.setLayers(layers), [engine, layers])
  useLayoutEffect(() => engine?.setCovered(!!popup || opening), [engine, popup, opening])
  useLayoutEffect(() => engine?.setSelection(selected, tracing), [engine, selected, tracing])
  useEffect(() => {
    if (!menu) return
    const outside = (e: PointerEvent) => {
      if (!(e.target as HTMLElement).closest('.layer-root')) setMenu(false)
    }
    document.addEventListener('pointerdown', outside)
    return () => document.removeEventListener('pointerdown', outside)
  }, [menu])
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (
        popup ||
        inside ||
        !view ||
        opening ||
        entering ||
        (e.target as HTMLElement).closest('input,textarea,dialog,[role=dialog]')
      )
        return
      if (e.key === 'Escape') {
        if (menu) setMenu(false)
        else if (walking) engine?.rig.setWalk(false)
        else closePanel()
        return
      }
      if (walking) return
      if ((e.ctrlKey || e.metaKey) && e.code === 'KeyK') {
        e.preventDefault()
        show('search')
        return
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return
      if (e.code === 'Space' && !(e.target as HTMLElement).closest('button')) {
        e.preventDefault()
        app.toggle()
      }
      if (e.key === 'ArrowLeft') app.seek(app.goal - 1)
      if (e.key === 'ArrowRight') app.seek(app.goal + 1)
      if (e.key === 'Home') app.seek(0)
      if (e.key === 'End') app.seek(view.revision.commits.length - 1)
      if (e.key === '?' || e.code === 'F1') {
        e.preventDefault()
        show('help')
      }
      if (e.key === 'Enter' && file && !(e.target as HTMLElement).closest('button')) enter(file.path)
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  })

  const districtCount = frame && new Set(frame.files.map((f) => folder(f.path))).size
  const hide = !!inside || entering
  const walkingMode = () => {
    if (!frame?.files.length || !engine) return
    setMenu(false)
    setPlaying(false)
    engine.beginWalk(selected)
    closePanel()
  }
  const hudClass =
    'hud' + (panel ? ' with-panel' : '') + (walking ? ' walking' : '') + (hide ? ' hidden-hud' : '')
  return (
    <>
      <canvas
        ref={canvas}
        inert={opening || hide}
        id="city"
        aria-label="三维 Git 城市。拖动旋转，右键平移，双击建筑查看代码。"
        tabIndex={0}
      />
      <div className="pins" ref={pins} aria-hidden={hide} inert={hide || opening || !!popup} />
      <div className="tip" ref={hint} hidden />
      <div className={hudClass} inert={hide || opening}>
        <button
          className="compass"
          title="恢复初始朝向"
          aria-label="恢复初始朝向"
          onClick={() => engine?.rig.reset()}
          hidden={!view || walking}
        >
          <span ref={compass}>
            <svg viewBox="0 0 60 60" width="60" height="60" aria-hidden>
              <circle cx="30" cy="30" r="28" fill="none" stroke="currentColor" opacity=".36" />
              {Array.from({ length: 32 }, (_, i) => (
                <path
                  key={i}
                  d={i % 8 === 0 ? 'M30 2v5' : 'M30 2v2'}
                  stroke="currentColor"
                  opacity={i % 8 === 0 ? 1 : 0.5}
                  transform={`rotate(${i * 11.25} 30 30)`}
                />
              ))}
              <path d="M30 14L37 37L30 33L23 37Z" fill="currentColor" />
              <path d="M30 14L37 37L30 33Z" fill="var(--accent)" />
              <text x="30" y="49" fontSize="12" fontWeight="700" textAnchor="middle" fill="currentColor">
                N
              </text>
            </svg>
          </span>
        </button>
        {view && frame && revision && !walking && (
          <>
            <header className="toolbar">
              <div className="brand">
                <div className="brand-name">
                  <img src="/city.svg" alt="" />
                  <h1>Git 城市</h1>
                </div>
                <i />
                <button
                  className="repo-button"
                  aria-label="打开仓库"
                  title={revision.name}
                  onClick={() => show('repo')}
                >
                  <BookMarked className="repo-glyph" size={17} />
                  <span>{revision.name}</span>
                  <ChevronDown size={17} />
                </button>
                <i />
                <button
                  className="branch-button"
                  aria-label="切换分支"
                  title={revision.branch}
                  onClick={() => show('branch')}
                >
                  <GitBranch size={21} />
                  <span>{revision.branch}</span>
                  <ChevronDown size={17} />
                </button>
              </div>
              <div className="tools">
                <button className="search" aria-label="搜索文件" onClick={() => show('search')}>
                  <Search size={17} />
                  <span>{guide?.places.length ? '搜索文件或地标' : '搜索文件'}</span>
                  <kbd>{navigator.platform.includes('Mac') ? '⌘' : 'Ctrl'}</kbd>
                  <kbd>K</kbd>
                </button>
                {!!guide?.places.length && (
                  <button
                    className="map-action guide-button"
                    aria-label="城市地标"
                    title="城市地标"
                    onClick={() => show('places')}
                  >
                    <Landmark size={18} />
                    <span>地标</span>
                  </button>
                )}
                <MapControls
                  links={frame.links}
                  engine={engine}
                  menu={menu}
                  toggleMenu={() => setMenu((v) => !v)}
                  layers={layers}
                  setLayers={setLayers}
                  roam={walkingMode}
                  disabled={!frame.files.length}
                />
                <IconButton label="使用帮助" className="help" onClick={() => show('help')}>
                  <CircleHelp size={19} />
                </IconButton>
              </div>
            </header>
            <div className="totals" aria-label="当前城市统计">
              <span>
                <b>{districtCount}</b> 街区
              </span>
              <span>
                <b>{frame.files.length.toLocaleString()}</b> 建筑
              </span>
              <span>
                <b>{frame.files.reduce((n, f) => n + f.lines, 0).toLocaleString()}</b> 行代码
              </span>
            </div>
            {!frame.files.length && (
              <div className="card-message surface">
                <b>这个版本还没有源码建筑</b>
                <p>
                  {frame.excludedGenerated > 0 &&
                    '已排除 ' + frame.excludedGenerated.toLocaleString() + ' 个自动生成的文件。'}
                  {frame.skipped
                    ? '有文件过大或属于二进制文件。'
                    : frame.omissions?.unsupported
                      ? '这里的文件类型暂未支持。试试其他源码目录。'
                      : '试试拖动时间轴，或切换到其他分支。'}
                </p>
                <button className="minor" onClick={() => show('history')}>
                  查看提交
                </button>
              </div>
            )}
            {file ? (
              <Inspector
                key={file.path}
                file={file}
                frame={frame}
                close={closePanel}
                choose={(p) => choose(p, true)}
                trace={setTracing}
                enter={() => enter(file.path)}
                focus={() => engine?.locate(file.path)}
                openDistrict={openDistrict}
                time={revision.commits[frame.index].time}
              />
            ) : district ? (
              <DistrictPanel
                name={district}
                files={frame.files}
                close={closePanel}
                choose={(p) => choose(p, true)}
              />
            ) : null}
            <Timeline
              key={revision.session}
              app={app}
              history={() => show('history')}
              changes={() => show('changes')}
              startTour={() => {
                pendingSelection.current = null
                closePanel()
                engine?.rig.reset()
                app.tour()
              }}
            />
          </>
        )}
        {walking && (
          <Walker
            address={near ? guide?.byPath.get(near) : undefined}
            near={near}
            engine={engine}
            enter={enter}
            leave={() => engine?.rig.setWalk(false)}
          />
        )}
      </div>
      {view && inside && frame?.files.some((f) => f.path === inside) && (
        <Suspense fallback={<div className="loader surface">正在进入建筑…</div>}>
          <Reader
            engine={engine}
            view={view}
            initial={inside}
            close={exit}
            pending={app.goal !== frame.index}
            message={error}
            travel={(index, path) => {
              setError('')
              setInside(path)
              if (!walking) choose(path, true)
              app.seek(index)
            }}
          />
        </Suspense>
      )}
      {opening && !popup && (
        <div className="loader surface">
          <LoaderCircle className="spin" size={18} />
          正在读取 Git 历史…
        </div>
      )}
      {graphicsError && (
        <div className="card-message surface">
          <h2>无法绘制城市</h2>
          <p>{graphicsError}</p>
          <button className="minor" onClick={() => location.reload()}>
            重新载入
          </button>
        </div>
      )}
      {popup === 'repo' && <RepoDialog app={app} close={closePopup} submit={submit} localPath={localPath} />}
      {revision && popup === 'branch' && (
        <BranchDialog
          revision={revision}
          close={closePopup}
          choose={(branch) => {
            closePopup()
            void submit({ session: revision.session, branch })
          }}
        />
      )}
      {frame && (popup === 'search' || popup === 'places') && (
        <SearchDialog
          landmarks={popup === 'places'}
          frame={frame}
          close={closePopup}
          choose={(p) => {
            closePopup()
            choose(p, true)
          }}
        />
      )}
      {popup === 'changes' && view && (
        <ChangeDialog
          view={view}
          close={closePopup}
          history={() => show('history')}
          go={(index, path) => {
            closePopup()
            if (index === frame?.index) {
              if (frame.files.some((f) => f.path === path)) choose(path, true)
              else setError('该文件过大或为二进制文件，当前版本无法预览。')
            } else {
              pendingSelection.current = { index, path }
              app.seek(index)
            }
          }}
        />
      )}
      {popup === 'history' && <CommitDialog app={app} close={closePopup} />}
      {view && popup === 'help' && <Help view={view} close={closePopup} />}
      {!view && !opening && !popup && (
        <div className="card-message surface">
          <h2>打开 Git 城市</h2>
          <p>{error}</p>
          <button className="primary" onClick={() => show('repo')}>
            选择仓库
          </button>
          <button className="minor" onClick={() => void submit({ demo: true })}>
            查看离线示例
          </button>
        </div>
      )}
      {view && error && !popup && (
        <div className="toast surface" role="alert">
          <CircleAlert size={19} />
          {error}
          <IconButton label="关闭提示" onClick={() => setError('')}>
            <X size={17} />
          </IconButton>
        </div>
      )}
    </>
  )
}
createRoot(document.getElementById('root')!).render(<App />)
