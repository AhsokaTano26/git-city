import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import {
  ChartNoAxesCombined,
  Map as MapIcon,
  History,
  Route,
  Sun,
  Moon,
  RotateCcw,
  Plus,
  Minus,
  DoorOpen,
  ChevronDown,
  CircleAlert,
  GitBranch,
  GitCompareArrows,
  GitMerge,
  Landmark,
  BookMarked,
  CircleHelp,
  LoaderCircle,
  Search,
  X,
} from 'lucide-react'
import type { OpenOptions } from '../shared/model.ts'
import { base, folder } from '../shared/model.ts'
import { Engine } from './city/engine.ts'
import { directory } from './city/roles.ts'
import type { Layers } from './city/transport.ts'
import { useRepository, type View } from './client.ts'
import { WorkspaceDialog, useLivePreview } from './ui/Workspace.tsx'
import { Timeline } from './ui/Timeline.tsx'
import { IconButton } from './ui/Primitives.tsx'
import { BranchDialog, ChangeDialog, CommitDialog, Help, RepoDialog, SearchDialog } from './ui/Dialogs.tsx'
import { Inspector, DistrictPanel } from './ui/Inspector.tsx'
import { MapControls, Walker } from './ui/MapControls.tsx'
import { Catalog } from './ui/Catalog.tsx'
import { remember, waypoint, type Reading, type StudyState, type ReviewState } from './session.ts'
import { Study } from './ui/Study.tsx'
import { ReviewMode, MergeDialog, previousPair, pointAt, type MapPick } from './ui/Review.tsx'
import type { ComparisonRequest, Endpoint } from '../shared/review.ts'
import './style.css'
import './ui/review.css'
import { Showcase } from './ui/Showcase.tsx'
import { storyAt, type Story } from './city/chapter.ts'
import { roadID } from './city/roads.ts'
import './ui/showcase.css'

const Reader = lazy(() => import('./ui/Reader.tsx'))
type Popup =
  | 'destination'
  | 'repo'
  | 'workspace'
  | 'branch'
  | 'search'
  | 'places'
  | 'history'
  | 'changes'
  | 'help'
  | 'merge'
  | null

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
  const [comparison, review] = useState<ReviewState>()
  const activeReview = useRef<ReviewState | undefined>(undefined)
  const fromDiff = useRef<ReviewState | undefined>(undefined)
  const frozenPreview = useRef<View | undefined>(undefined)
  const [lineVisit, setLineVisit] = useState<{ ref: Endpoint; target: Reading; origin: ReviewState }>()
  const reportReview = useCallback((state: ReviewState) => {
    activeReview.current = state
  }, [])
  const [mapPick, setPick] = useState<MapPick>()
  const [study, setStudy] = useState<StudyState | undefined>(app.restore.current?.study)
  const [back, setBack] = useState<Endpoint | undefined>(app.restore.current?.back)
  const [selected, setSelected] = useState<string | null>(null)
  const [tracing, setTracing] = useState<string | null>(null)
  const [district, setDistrict] = useState<string | null>(null)
  const [layers, setLayers] = useState<Layers>(
    app.restore.current?.layers ?? {
      labels: true,
      metro: true,
      calls: true,
      traffic: true,
      all: false,
      daylight: false,
    },
  )
  const [menu, setMenu] = useState(false)
  const [walking, setWalking] = useState(false)
  const [destination, setDestination] = useState<string>()
  const [near, setNear] = useState<string | null>(null)
  const [inside, setInside] = useState<string | null>(null)
  const [entering, setEntering] = useState(false)
  const [localPath, setLocalPath] = useState(app.restore.current?.request.path ?? '')
  const reading = useRef<Reading | undefined>(undefined)
  const report = useCallback((value: Reading) => {
    reading.current = value
  }, [])
  const pendingSelection = useRef<{ index: number; path: string } | null>(null)
  const guide = useMemo(() => frame && directory(frame.files, frame.theme), [frame])
  const file = frame?.files.find((f) => f.path === selected)
  const stage = app.presentation
  const live = useLivePreview(
    app,
    !!(stage || popup || comparison || inside || entering || lineVisit || walking),
  )
  const panel = !!((file && !stage) || district || study)
  const hasCalls = frame?.links.some((l) => l.kind === 'call')
  const lastStory = useRef<Story | undefined>(undefined)
  const enterMode = (mode: 'map' | 'story' | 'route', id?: string, origin?: string) => {
    if (!revision || !frame) return
    if (stage?.mode === 'story') lastStory.current = stage
    setMenu(false)
    closePanel()
    const chapter = stage?.mode === 'route' ? stage.back : undefined
    if (mode === 'map') {
      app.present()
      engine?.rig.fitMap()
    } else if (mode === 'story') {
      const remembered = chapter ?? lastStory.current
      app.present(
        remembered && remembered.index - Number(!!remembered.before) === frame.index
          ? remembered
          : storyAt(revision, frame.index),
      )
    } else app.present({ mode: 'route', id, origin, back: stage?.mode === 'story' ? stage : chapter })
  }
  const returnFromMode = () => {
    if (stage?.mode === 'route' && stage.back) enterMode('story')
    else {
      enterMode('map')
      if (stage?.mode === 'route' && stage.origin) {
        choose(stage.origin)
        engine?.locate(stage.origin)
      }
    }
  }
  const closePopup = () => {
    setPopup(null)
    setError('')
  }
  const closePanel = () => {
    setStudy(undefined)
    setSelected(null)
    setDistrict(null)
    setTracing(null)
    if (!stage) engine?.rig.releasePanel()
  }
  const explore = (tab: StudyState['tab'], path?: string) => {
    closePanel()
    setPlaying(false)
    setMenu(false)
    setStudy({ tab, path })
  }
  const show = (name: Popup) => {
    setPlaying(false)
    setPopup(name)
    setMenu(false)
    engine?.rig.clearKeys()
  }
  const choose = (path: string | null, focus = false) => {
    if (comparison) {
      setPick(path ? { path } : undefined)
      return
    }
    if (study) {
      setPlaying(false)
      setMenu(false)
      if (study.tab === 'routes' && study.nav) {
        if (path) setStudy({ ...study, nav: waypoint(study.nav, path) })
        return
      }
      setStudy({
        ...study,
        path: path ?? undefined,
        route: undefined,
        area: undefined,
        symbol: undefined,
        functionQuery: '',
        functionTrail: undefined,
      })
      if (focus && path) engine?.locate(path)
      return
    }
    setMenu(false)
    setDistrict(null)
    setTracing(null)
    setSelected(path)
    if (path) setPlaying(false)
    if (focus && path && !stage) engine?.locate(path)
  }
  const enter = (path: string, line?: number) => {
    if (comparison) {
      setPick({ path, open: true })
      return
    }
    if (
      !engine ||
      opening ||
      inside ||
      entering ||
      frame?.index !== app.goal ||
      (!frame?.overflow && !frame?.files.some((f) => f.path === path))
    )
      return
    setPlaying(false)
    setEntering(true)
    setMenu(false)
    setError('')
    void import('./ui/Reader.tsx')
    reading.current = { path, line }
    if (frame.overflow) {
      engine.beginReading()
      setInside(path)
      setEntering(false)
      return
    }
    engine.enter(path, () => {
      setInside(path)
      setEntering(false)
    })
  }
  const exit = () => {
    reading.current = undefined
    setInside(null)
    setEntering(false)
    engine?.exit()
    if (fromDiff.current) {
      setPick(undefined)
      closePanel()
      const { returnPreview, ...origin } = fromDiff.current
      const frozen = frozenPreview.current
      fromDiff.current = undefined
      frozenPreview.current = undefined
      if (returnPreview && revision) {
        const resume = () => {
          app.pause(returnPreview.paused)
          review(origin)
        }
        if (frozen) {
          app.replacePreview(frozen)
          resume()
        } else {
          // After reloading a reader on another branch, reacquire the local
          // snapshot. No session IDs, sources or diffs go to sessionStorage.
          void submit({
            session: revision.session,
            branch: returnPreview.branch,
            commit: returnPreview.commit,
            live: true,
          }).then((ok) => {
            if (ok) resume()
          })
        }
      } else review(origin)
    }
  }
  const submit = async (options: OpenOptions) => {
    if (await open(options)) {
      review(undefined)
      if (!options.anchor) setBack(undefined)
      setPick(undefined)
      pendingSelection.current = null
      lastStory.current = undefined
      if (options.path || options.demo) setLocalPath(options.path ?? '')
      closePopup()
      closePanel()
      setMenu(false)
      engine?.rig.setWalk(false)
      return true
    }
    return false
  }
  const compare = (pair?: ComparisonRequest, side?: ReviewState['side']) => {
    if (!view) return
    closePopup()
    closePanel()
    setMenu(false)
    setPlaying(false)
    setPick(undefined)
    if (app.goal !== view.frame.index) app.seek(view.frame.index)
    review({ request: pair ?? previousPair(view), side })
  }
  const visit = async (ref: Endpoint, target?: Reading) => {
    if (!view) return
    const { revision, frame } = view
    const pending =
      target && comparison
        ? { ref, target, origin: { ...(activeReview.current ?? comparison), camera: engine?.rig.bookmark() } }
        : undefined
    if (ref.anchor && !revision.anchor)
      setBack({ branch: revision.branch, id: revision.commits[frame.index].id })
    if (ref.branch === revision.branch && ref.anchor === revision.anchor) {
      const index = revision.commits.findIndex((c) => c.id === ref.id)
      if (index >= 0) {
        review(undefined)
        closePopup()
        setLineVisit(pending)
        app.seek(index)
        return
      }
    }
    closePopup()
    if (
      await submit({
        session: revision.session,
        branch: ref.branch,
        anchor: ref.anchor,
        commit: ref.id,
        live: /^(index|worktree)-/.test(ref.id),
      })
    ) {
      if (
        pending &&
        revision.workspace &&
        Object.values(pending.origin.request).some((p) => /^(index|worktree)-/.test(p.id))
      ) {
        frozenPreview.current = view
        pending.origin.returnPreview = {
          branch: revision.branch,
          commit: revision.commits[frame.index].id,
          paused: app.paused,
        }
      }
      setLineVisit(pending)
    }
  }
  const openDistrict = (name: string) => {
    if (study || comparison) return
    if (stage) enterMode('map')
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
          walk: (walking) => {
            setWalking(walking)
            if (!walking) setDestination(undefined)
          },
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
      engine.setFrame(revision.workspace ?? revision.session, frame, revision.commits[frame.index].time)
      if (study && !frame.files.length) setStudy(undefined)
      if (view?.initialPath) setLocalPath(view.initialPath)
      const saved = app.restore.current
      if (saved) {
        app.restore.current = undefined
        if (saved.camera) engine.rig.restore(saved.camera)
        if (engine.rig.walking && saved.destination && frame.files.some((f) => f.path === saved.destination))
          setDestination(saved.destination)
        if (saved.review) review(saved.review)
        if (saved.district && frame.files.some((x) => folder(x.path) === saved.district))
          setDistrict(saved.district)
        // No bookmark means the user picked a building from the full map.
        // Restore that selection without starting a fresh flight on reload.
        if (saved.selected && frame.files.some((x) => x.path === saved.selected)) choose(saved.selected)
        if (saved.reading && (frame.overflow || frame.files.some((x) => x.path === saved.reading?.path))) {
          fromDiff.current = saved.fromDiff
          enter(saved.reading.path, saved.reading.line)
        }
      }
      if (inside && !frame.overflow && !frame.files.some((f) => f.path === inside)) {
        exit()
        setError('此版本的文件过大或为二进制，已返回地图。')
      }
      if (destination && !frame.files.some((f) => f.path === destination)) setDestination(undefined)
      if (selected && !frame.files.some((f) => f.path === selected)) {
        setSelected(null)
        setTracing(null)
      }
      if (tracing && !frame.files.some((f) => f.path === tracing)) setTracing(null)
      if (district && !frame.files.some((f) => folder(f.path) === district)) setDistrict(null)
      if (pendingSelection.current?.index === frame.index) {
        const { path } = pendingSelection.current
        pendingSelection.current = null
        if (frame.overflow) enter(path)
        else if (frame.files.some((f) => f.path === path)) choose(path, true)
        else setError('该文件过大或为二进制文件，当前版本无法预览。')
      }
    }
  }, [engine, frame, revision])
  // A Diff can point to another branch or to a file visible only before
  // a move. Wait for the matching map, even when the target is already open.
  useLayoutEffect(() => {
    if (!lineVisit || comparison || !engine || !revision || !frame || opening || app.goal !== frame.index)
      return
    const { ref, target, origin } = lineVisit
    setLineVisit(undefined)
    if (
      revision.branch !== ref.branch ||
      revision.commits[frame.index].id !== ref.id ||
      (!frame.overflow && !frame.files.some((f) => f.path === target.path))
    ) {
      setError('无法定位该版本的源码。')
      return
    }
    fromDiff.current = origin
    enter(target.path, target.line)
  }, [lineVisit, comparison, engine, revision, frame, opening, app.goal])
  useEffect(() => {
    if (!revision || !frame || opening || !engine) return
    const save = () =>
      remember({
        request: {
          path: revision.demo ? undefined : localPath || undefined,
          demo: revision.demo,
          scope: revision.demo ? undefined : revision.scope,
          theme: revision.theme,
          branch: revision.branch,
          anchor: revision.anchor,
          commit: revision.commits[frame.index].id,
          live: !!revision.workspace,
        },
        selected: selected ?? undefined,
        destination: walking ? destination : undefined,
        layers,
        presentation: stage,
        study,
        back: revision.anchor ? back : undefined,
        district: district ?? undefined,
        speed: app.speed,
        skip: app.skip,
        paused: app.paused,
        reading: inside || entering ? reading.current : undefined,
        fromDiff: inside || entering ? fromDiff.current : undefined,
        review: comparison
          ? { ...(activeReview.current ?? comparison), camera: engine.rig.bookmark() }
          : undefined,
        camera: comparison ? undefined : engine.rig.bookmark(),
      })
    save()
    window.addEventListener('pagehide', save)
    return () => window.removeEventListener('pagehide', save)
  }, [
    revision,
    frame,
    selected,
    stage,
    layers,
    inside,
    entering,
    engine,
    opening,
    localPath,
    study,
    back,
    district,
    comparison,
    walking,
    destination,
    app.speed,
    app.skip,
    app.paused,
  ])
  useLayoutEffect(() => {
    if (!engine || !file || study || stage || walking || comparison) return
    const sheet = document.querySelector<HTMLElement>('.building-card')
    if (!sheet) return
    const measure = () => {
      if (sheet.isConnected)
        engine.rig.resizeDrawer(
          engine.rig.bottomPanel ? Math.ceil(window.innerHeight - sheet.getBoundingClientRect().top) : 0,
        )
    }
    const observer = new ResizeObserver(measure)
    observer.observe(sheet)
    measure()
    return () => {
      observer.disconnect()
      engine.rig.resizeDrawer(0)
    }
  }, [engine, file, stage, study, walking, comparison])
  useLayoutEffect(() => engine?.setLayers(layers), [engine, layers])
  useLayoutEffect(() => engine?.setCovered(!!popup || opening), [engine, popup, opening])
  useLayoutEffect(() => {
    if (!study && !comparison) engine?.setSelection(stage ? null : selected, stage ? null : tracing)
  }, [engine, selected, tracing, study, comparison, stage])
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
        (e.target as HTMLElement).closest('input,select,textarea,dialog,[role=dialog]')
      )
        return
      if (e.key === 'Escape') {
        if (comparison) {
          review(undefined)
          return
        }
        if (menu) setMenu(false)
        else if (walking) engine?.rig.setWalk(false)
        else if (stage && !selected) returnFromMode()
        else closePanel()
        return
      }
      if (walking || comparison) return
      if ((e.ctrlKey || e.metaKey) && e.code === 'KeyK') {
        e.preventDefault()
        show('search')
        return
      }
      if (e.metaKey || e.ctrlKey || e.altKey || stage) return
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

  const districtCount = useMemo(() => frame && new Set(frame.files.map((f) => folder(f.path))).size, [frame])
  const hide = !!inside || entering || !!lineVisit
  const walkingMode = () => {
    if (!frame?.files.length || !engine) return
    setMenu(false)
    setPlaying(false)
    if (stage) enterMode('map')
    engine.beginWalk(study?.path ?? selected)
    closePanel()
  }
  const hudClass =
    'hud' +
    (stage && !walking ? ' presenting ' + stage.mode : '') +
    (panel ? ' with-panel' : '') +
    (walking ? ' walking' : '') +
    (hide ? ' hidden-hud' : '')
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
      <div className={hudClass} inert={hide || opening || !!comparison} hidden={!!comparison}>
        <button
          className="compass"
          title="恢复初始朝向"
          aria-label="恢复初始朝向"
          onClick={() => engine?.rig.reset()}
          hidden={!view || walking || !!stage}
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
                  <span>{revision.demo ? 'Chart.js' : revision.name}</span>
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
              <nav className="modes" aria-label="城市视图">
                <button aria-pressed={!stage} aria-label="城市地图" onClick={() => enterMode('map')}>
                  <MapIcon size={16} />
                  地图
                </button>
                <button
                  aria-pressed={stage?.mode === 'story'}
                  disabled={!revision.chapters.length}
                  title={revision.chapters.length ? '查看本分支的关键提交' : '当前范围没有可用源码'}
                  onClick={() => enterMode('story')}
                >
                  <History size={16} />
                  建设史
                </button>
                <button
                  aria-pressed={stage?.mode === 'route'}
                  disabled={!hasCalls || app.goal !== frame.index}
                  title={hasCalls ? '沿调用查看两处源码' : '当前版本未找到跨文件调用'}
                  onClick={() => {
                    if (stage?.mode !== 'route') enterMode('route', undefined, file?.path)
                  }}
                >
                  <Route size={16} />
                  调用路线
                </button>
              </nav>
              {stage ? (
                <div className="tools show-tools">
                  <IconButton
                    label={layers.daylight ? '切换到夜晚' : '切换到白天'}
                    onClick={() => setLayers({ ...layers, daylight: !layers.daylight })}
                  >
                    {layers.daylight ? <Moon size={19} /> : <Sun size={19} />}
                  </IconButton>
                  <IconButton
                    label="重置视角"
                    onClick={() => {
                      closePanel()
                      engine?.rig.reset(true)
                    }}
                  >
                    <RotateCcw size={18} />
                  </IconButton>
                  <div className="map-zoom">
                    <IconButton className="surface" label="放大" onClick={() => engine?.rig.zoomBy(0.78)}>
                      <Plus />
                    </IconButton>
                    <IconButton className="surface" label="缩小" onClick={() => engine?.rig.zoomBy(1.28)}>
                      <Minus />
                    </IconButton>
                  </div>
                </div>
              ) : (
                <div className="tools">
                  <button className="search" aria-label="搜索文件" onClick={() => show('search')}>
                    <Search size={17} />
                    <span>{guide?.places.length ? '搜索文件或地标' : '搜索文件'}</span>
                    <kbd>{navigator.platform.includes('Mac') ? '⌘' : 'Ctrl'}</kbd>
                    <kbd>K</kbd>
                  </button>
                  <button
                    className="map-action action-study"
                    aria-label="城市分析"
                    title="行政区、业务路线、函数关系与城市健康"
                    aria-expanded={!!study}
                    disabled={!frame.files.length || frame.index !== app.goal || opening}
                    onClick={() => (study ? closePanel() : explore('areas', selected ?? undefined))}
                  >
                    <ChartNoAxesCombined size={17} />
                    <span>分析</span>
                  </button>
                  <button
                    className="map-action action-compare"
                    aria-label="版本对比"
                    disabled={frame.index !== app.goal || opening}
                    title={frame.index !== app.goal ? '正在切换版本…' : '版本对比'}
                    onClick={() => compare()}
                  >
                    <GitCompareArrows size={17} />
                    <span>对比</span>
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
                    health={() => explore('health', study?.path ?? selected ?? undefined)}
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
              )}
            </header>
            {revision.anchor && !stage && (
              <button
                className="surface anchor-back"
                onClick={() => void visit(back ?? { branch: revision.branch, id: '' })}
              >
                <GitMerge size={14} /> 返回 {back?.branch ?? revision.branch} 主线
              </button>
            )}
            <div className="totals" aria-label="当前城市统计" hidden={!!frame.overflow || !!(stage && file)}>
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
            {frame.overflow ? (
              <div className="card-message surface overflow-card">
                <b>文件模式 · {frame.overflow.total.toLocaleString()} 个源码文件</b>
                <p>
                  {frame.overflow.reason === 'count' ? '此版本超过 4,000 栋。' : '此版本的源码超过 96 MiB。'}
                  仍可搜索和阅读源码、对比版本或继续播放。选择子目录可以生成较小的城市。
                </p>
                <button className="primary" onClick={() => show('search')}>
                  浏览文件
                </button>
                <button className="minor" onClick={() => show('repo')}>
                  选择子目录
                </button>
              </div>
            ) : (
              !frame.files.length && (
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
              )
            )}
            {stage && engine && !comparison ? (
              <>
                <Showcase
                  engine={engine}
                  stage={stage}
                  app={app}
                  read={enter}
                  history={() => show('history')}
                  changes={() => show('changes')}
                  compare={(i) => compare(previousPair(view, i))}
                  back={returnFromMode}
                />
                {file && (
                  <aside className="map-file surface">
                    <div>
                      <b title={file.path}>{base(file.path)}</b>
                      <small>
                        {file.language} · {file.lines.toLocaleString()} 行
                      </small>
                    </div>
                    <IconButton label="进入建筑" onClick={() => enter(file.path)}>
                      <DoorOpen size={19} />
                    </IconButton>
                    {frame.links.some(
                      (l) => l.kind === 'call' && (l.from === file.path || l.to === file.path),
                    ) && (
                      <IconButton
                        label="沿此建筑追踪调用"
                        onClick={() => enterMode('route', undefined, file.path)}
                      >
                        <Route size={18} />
                      </IconButton>
                    )}
                    <IconButton label="关闭文件信息" onClick={closePanel}>
                      <X size={18} />
                    </IconButton>
                  </aside>
                )}
              </>
            ) : stage ? null : study && engine && frame.files.length ? (
              <Study
                view={view}
                engine={engine}
                state={study}
                set={(s) => {
                  setPlaying(false)
                  setStudy(s)
                }}
                read={enter}
                seek={app.seek}
                close={closePanel}
              />
            ) : file ? (
              <Inspector
                key={file.path}
                file={file}
                frame={frame}
                close={closePanel}
                choose={(p) => choose(p, true)}
                trace={setTracing}
                follow={(link) => enterMode('route', roadID(link), file.path)}
                routes={() => explore('routes', file.path)}
                functions={() => explore('functions', file.path)}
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
            {!stage && (
              <Timeline
                key={revision.workspace ?? revision.session}
                app={app}
                live={live}
                workspace={() => show('workspace')}
                history={() => show('history')}
                changes={() => show('changes')}
                merge={() => show('merge')}
                startTour={() => {
                  pendingSelection.current = null
                  closePanel()
                  engine?.rig.reset()
                  app.tour()
                }}
              />
            )}
          </>
        )}
        {walking && (
          <Walker
            destination={destination}
            navigate={() => show('destination')}
            cancel={() => setDestination(undefined)}
            address={near ? guide?.byPath.get(near) : undefined}
            near={near}
            engine={engine}
            enter={enter}
            leave={() => engine?.rig.setWalk(false)}
          />
        )}
      </div>
      {view && comparison && (
        <ReviewMode
          view={view}
          initial={comparison}
          report={reportReview}
          engine={engine}
          selection={mapPick}
          close={() => review(undefined)}
          visit={(r, target) => void visit(r, target)}
        />
      )}
      {view && inside && (frame?.overflow || frame?.files.some((f) => f.path === inside)) && (
        <Suspense fallback={<div className="loader surface">正在进入建筑…</div>}>
          <Reader
            engine={engine}
            view={view}
            initial={inside}
            initialLine={reading.current?.line}
            report={report}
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
      {view && revision && popup === 'workspace' && (
        <WorkspaceDialog
          app={app}
          live={live}
          close={closePopup}
          toggle={(enabled) => {
            void submit({
              path: localPath || undefined,
              scope: revision.scope,
              theme: revision.theme,
              live: enabled,
            })
          }}
          compare={() =>
            compare(
              {
                left: pointAt(view, revision.commits.length - 3),
                right: pointAt(view, revision.commits.length - 1),
              },
              'impact',
            )
          }
        />
      )}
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
      {view && frame?.overflow && popup === 'search' && (
        <Catalog
          view={view}
          close={closePopup}
          read={(path) => {
            closePopup()
            enter(path)
          }}
        />
      )}
      {frame && !frame.overflow && (popup === 'search' || popup === 'places' || popup === 'destination') && (
        <SearchDialog
          landmarks={popup === 'places'}
          destination={popup === 'destination'}
          frame={frame}
          close={closePopup}
          choose={(p) => {
            closePopup()
            if (popup === 'destination') {
              setDestination(p)
              return
            }
            if (stage) enterMode('map')
            choose(p, true)
          }}
        />
      )}
      {popup === 'changes' && view && (
        <ChangeDialog
          view={view}
          compare={() => compare()}
          merge={() => show('merge')}
          close={closePopup}
          history={() => show('history')}
          go={(index, path) => {
            closePopup()
            if (index === frame?.index) {
              if (stage) enterMode('map')
              if (frame.overflow) enter(path)
              else if (frame.files.some((f) => f.path === path)) choose(path, true)
              else setError('该文件过大或为二进制文件，当前版本无法预览。')
            } else {
              pendingSelection.current = { index, path }
              app.seek(index)
            }
          }}
        />
      )}
      {popup === 'history' && <CommitDialog app={app} close={closePopup} />}
      {popup === 'merge' && view && (
        <MergeDialog
          view={view}
          close={closePopup}
          compare={compare}
          visit={(id) => void visit({ id, anchor: id, branch: view.revision.branch })}
        />
      )}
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
