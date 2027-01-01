import { revisionLabel } from '../../shared/model.ts'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, List, Pause, Play, RotateCcw, ArrowRight, ArrowLeft } from 'lucide-react'
import type { RepositoryState } from '../client.ts'
import { date } from '../client.ts'
import { base, folder, type Chapter } from '../../shared/model.ts'
import type { Plan } from '../city/layout.ts'
import type { Engine } from '../city/engine.ts'
import type { Overlay } from '../city/overlay.ts'
import { callRoads, findRoad } from '../city/roads.ts'
import { roadProjection } from '../city/guide.ts'
import { describeChapter, changed, previousChange, type Presentation, type Story } from '../city/chapter.ts'
import { IconButton } from './Primitives.tsx'
import { CallDetails, Marker, RouteChooser } from './CallDetails.tsx'

const serial = (n: number) => String(n).padStart(2, '0')
interface Props {
  engine: Engine
  app: RepositoryState
  stage: Presentation
  read: (path: string, line?: number) => void
  history: () => void
  changes: () => void
  compare: (index: number) => void
  back: () => void
}
function ChapterBar({
  app,
  chapter,
  go,
}: {
  app: RepositoryState
  chapter: Chapter
  go: (index: number) => void
}) {
  const { chapters, commits } = app.view!.revision
  const step = chapters.indexOf(chapter)
  const title = describeChapter(chapter, commits[chapter.index]).title
  return (
    <>
      <div className="story-play">
        <IconButton label="上一站" disabled={step <= 0} onClick={() => go(step - 1)}>
          <ChevronLeft size={21} />
        </IconButton>
        <IconButton
          className="story-start"
          label={app.playing ? '暂停' : '播放建设史'}
          disabled={chapters.length < 2}
          onClick={app.toggle}
        >
          {app.playing ? (
            <Pause size={20} fill="currentColor" />
          ) : step === chapters.length - 1 ? (
            <RotateCcw size={20} />
          ) : (
            <Play size={20} fill="currentColor" />
          )}
        </IconButton>
        <IconButton label="下一站" disabled={step === chapters.length - 1} onClick={() => go(step + 1)}>
          <ChevronRight size={21} />
        </IconButton>
      </div>
      <div className="story-stations">
        {chapters.map((c, i) => {
          const commit = commits[c.index]
          const mark = describeChapter(c, commit).title
          const stamp = date(commit.time)
          const suffix = stamp + '　' + mark + '　' + revisionLabel(commit.id)
          return (
            <button
              key={c.index}
              className={'story-stop' + (i < step ? ' past' : '')}
              aria-label={suffix}
              title={suffix}
              aria-current={i === step ? 'step' : undefined}
              onClick={() => go(i)}
            >
              <time>{stamp.slice(0, 4)}</time>
              <i />
              <b>{mark}</b>
            </button>
          )
        })}
      </div>
      <div className="story-step">
        {title}
        <small>
          {serial(step + 1)} / {serial(chapters.length)}
        </small>
      </div>
    </>
  )
}

export function Showcase({ engine, app, stage, read, history, changes, compare, back }: Props) {
  const { present, setPlaying, playing } = app
  const view = app.view!
  const { revision, frame } = view
  const { chapters, commits } = revision
  const head = useRef<HTMLDivElement>(null)
  const footer = useRef<HTMLElement>(null)
  const paths = useRef<HTMLDivElement>(null)
  const comparison = useRef<{ chapter: Chapter; before?: Plan; after?: Plan } | undefined>(undefined)
  const [picking, pick] = useState(false)
  const [context, show] = useState<'A' | 'B'>()
  const pending = app.goal !== frame.index
  const story = stage.mode === 'story' ? stage : undefined
  const chapter = story ? chapters.find((c) => c.index === story.index) : undefined
  const route = stage.mode === 'route' ? stage : undefined
  const { roads, pairs } = useMemo(
    () => (route ? callRoads(frame) : { roads: [], pairs: 0 }),
    [frame, !!route],
  )
  const index = findRoad(roads, route?.id, route?.origin)
  const road = roads[index]
  const pre = !!story?.before
  const commit = commits[frame.index]
  const selected = chapter && commits[chapter.index]
  const words = chapter && selected && describeChapter(chapter, selected, pre)
  const go = (i: number) => {
    if (chapters[i]) present({ mode: 'story', index: chapters[i].index })
  }
  const move = (delta: number) => {
    if (route && roads.length)
      present({ ...route, id: roads[(index + roads.length + delta) % roads.length].id })
    if (chapter) go(chapters.indexOf(chapter) + delta)
  }
  const previous = chapter && previousChange(commits, chapter.index)
  const focused = chapter && (pre ? chapter.previousFocus : chapter.focus)
  const overlay = useMemo<Overlay>(() => {
    const colors = new Map<string, string>()
    if (road) {
      colors.set(road.from, '#ffbd56')
      colors.set(road.to, '#60e5c7')
      return { colors, route: [], pair: [road.from, road.to], labels: false }
    }
    if (chapter?.language) {
      for (const file of frame.files) if (file.language === chapter.language) colors.set(file.path, '#64e7cd')
    }
    if (focused) colors.set(focused, '#ffbd56')
    return {
      colors,
      route: [],
      areas: focused
        ? [{ path: focused, label: base(focused), count: 1, badge: pre ? '原文件' : '变更' }]
        : undefined,
    }
  }, [road, chapter, frame, focused, pre])

  // The parent owns the snapshot. Measure after its layout effect has applied
  // the new plan. Reproject labels during camera changes without React renders.
  useLayoutEffect(
    () => () => {
      engine.observeMap()
      engine.setOverlay()
      engine.rig.fitMap()
    },
    [engine],
  )
  useEffect(() => {
    const hero = head.current,
      bar = footer.current,
      host = paths.current
    if (!hero || !bar || pending) return
    engine.setOverlay(overlay)
    // Frame a comparison on the union, including any lots from the other
    // commit that disappeared. Release the extra plan on leaving this stop.
    if (chapter) {
      if (comparison.current?.chapter !== chapter) comparison.current = { chapter }
      comparison.current[pre ? 'before' : 'after'] = engine.plan
    } else comparison.current = undefined
    const companion = comparison.current?.[pre ? 'after' : 'before']
    const resize = () => {
      if (!hero.isConnected || !bar.isConnected) return
      const title = hero.getBoundingClientRect()
      const hud = hero.closest('.hud')!
      const header = hud.querySelector('.toolbar')!.getBoundingClientRect()
      const available = bar.getBoundingClientRect().top
      const { width: w, height: h } = engine.rig
      const short = h <= 530 && w > h,
        portrait = !short && (w < 760 || w / h <= 0.8)
      const points = road ? engine.streetPath(road.from, road.to) : undefined
      engine.rig.fitMap({
        paths: overlay.pair,
        points,
        companion,
        left: portrait ? 12 : Math.min(w * 0.44, title.right * (road ? 1 : 0.92)),
        right: short ? 44 : portrait ? 12 : w * 0.035,
        top: portrait
          ? title.bottom + (road ? 42 : 14)
          : header.bottom + (road ? (short ? 50 : 84) : short ? 12 : 32),
        bottom: h - available + (short ? 15 : portrait ? 53 : 44),
      })
      const pins = overlay.pair?.map((p) => engine.plan.sites.get(p)!).filter(Boolean)
      const avoid = Array.from(hud.querySelectorAll('.map-zoom,.totals,.map-file')).map((n) =>
        n.getBoundingClientRect(),
      )
      const project =
        host && pins?.length === 2 && points
          ? roadProjection(
              engine.rig,
              pins,
              points,
              host,
              title,
              { left: 6, right: w - 6, top: header.bottom + 6, bottom: available - 6 },
              avoid,
            )
          : undefined
      engine.observeMap(project, title)
    }
    const observer = new ResizeObserver(resize)
    observer.observe(hero)
    observer.observe(bar)
    resize()
    return () => {
      observer.disconnect()
      engine.observeMap()
    }
  }, [engine, overlay, pending, frame, road, chapter, pre])

  useEffect(() => {
    engine.setCovered(picking || !!context)
    return () => engine.setCovered(false)
  }, [engine, picking, context])
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (
        e.defaultPrevented ||
        e.altKey ||
        e.ctrlKey ||
        e.metaKey ||
        document.querySelector('dialog[open]') ||
        (e.target as HTMLElement).closest('input,textarea,select,dialog,[role=dialog]') ||
        head.current?.closest<HTMLElement>('.hud')?.inert
      )
        return
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault()
        move(e.key === 'ArrowLeft' ? -1 : 1)
      }
      if ((e.key === 'Home' || e.key === 'End') && chapter) {
        e.preventDefault()
        go(e.key === 'Home' ? 0 : chapters.length - 1)
      }
      if (e.code === 'Space' && chapter && !(e.target as HTMLElement).closest('button')) {
        e.preventDefault()
        app.toggle()
      }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  })
  useEffect(() => {
    if (!playing) return
    const stop = () => setPlaying(false)
    const canvas = document.getElementById('city')
    canvas?.addEventListener('pointerdown', stop)
    document.addEventListener('visibilitychange', stop)
    return () => {
      canvas?.removeEventListener('pointerdown', stop)
      document.removeEventListener('visibilitychange', stop)
    }
  }, [playing, setPlaying])

  const setBefore = (before: boolean) => story && present({ ...story, before })
  const tour: Story | undefined = route?.back
  return (
    <>
      <div className="scene-shade" aria-hidden />
      <div className="show-title" ref={head} aria-busy={pending}>
        <div aria-live="polite">
          <div className="show-date">
            <time>{date(commit.time)}</time>
            <button onClick={history} title="查看提交记录">
              #{frame.index + 1}
            </button>
            <button className="show-sha" onClick={changes} disabled={pending} title={commit.message}>
              {revisionLabel(commit.id)}
            </button>
          </div>
          {chapter && words ? (
            <>
              <h2>{pending ? '正在切换版本…' : words.heading}</h2>
              <p>{pending ? '正在根据提交记录重建街区。' : words.note}</p>
              {!pre && !pending && changed(commit) && (
                <button className="chapter-delta" onClick={changes} aria-label="查看本次文件变更">
                  {!!commit.added && (
                    <span>
                      新建 <b>{commit.added}</b>
                    </span>
                  )}
                  {!!commit.edited && (
                    <span>
                      修改 <b>{commit.edited}</b>
                    </span>
                  )}
                  {!!commit.removed && (
                    <span>
                      拆除 <b>{commit.removed}</b>
                    </span>
                  )}
                  <ChevronRight size={15} />
                </button>
              )}
            </>
          ) : (
            road && (
              <>
                <h2 title={road.name + '()'}>
                  {road.name}
                  <em>()</em>
                </h2>
                {road.inferred && <small>静态推断</small>}
                <div className="end-key">
                  <Marker side="A" />
                  调用方{' '}
                  <code>
                    {folder(road.from)}
                    {road.line && ' · L' + road.line}
                  </code>
                </div>
                <div className="end-key">
                  <Marker side="B" />
                  定义处{' '}
                  <code>
                    {folder(road.to)}
                    {road.targetLine && ' · L' + road.targetLine}
                  </code>
                </div>
              </>
            )
          )}
        </div>
        {chapter && selected && chapter.index > 0 && changed(selected) ? (
          <section className="show-choice" aria-label="对照相邻提交">
            <button aria-pressed={pre} onClick={() => setBefore(true)}>
              提交前
            </button>
            <button aria-pressed={!pre} onClick={() => setBefore(false)}>
              提交后
            </button>
          </section>
        ) : chapter && previous !== undefined && previous > 0 ? (
          <button className="show-pick" onClick={() => compare(previous)}>
            最近改动
            <ArrowRight size={15} />
          </button>
        ) : null}
        {road && (
          <button className="show-pick" aria-haspopup="dialog" onClick={() => pick(true)}>
            <List size={17} />
            选择路线
          </button>
        )}
        {route && (tour || route.origin) && (
          <button className="show-back" onClick={back}>
            <ArrowLeft size={15} />
            {tour ? '返回建设史' : '返回建筑'}
          </button>
        )}
      </div>
      {road && (
        <div className="road-drawing" ref={paths}>
          <svg aria-hidden="true">
            <path className="street-halo" />
            <path className="street-line" />
            <path className="street-directions" />
          </svg>
          {([road.from, road.to] as const).map((path, i) => (
            <button
              className="roof-pin"
              key={i}
              aria-label={'查看' + path + '源码'}
              title={path}
              onClick={() => show(i ? 'B' : 'A')}
            >
              <Marker side={i ? 'B' : 'A'} />
              <b>{base(path)}</b>
              <em />
            </button>
          ))}
        </div>
      )}
      <footer
        ref={footer}
        className={'show-dock ' + (chapter ? 'story-dock' : 'road-dock')}
        aria-label={chapter ? '建设史时间轴' : '当前调用路线'}
      >
        {chapter && <ChapterBar app={app} chapter={chapter} go={go} />}
        {road && (
          <CallDetails
            road={road}
            view={view}
            index={index}
            total={roads.length}
            move={move}
            pick={() => pick(true)}
            context={context}
            show={show}
            read={read}
          />
        )}
        {route && !road && (
          <div className="road-empty">
            当前版本没有可追踪的跨文件调用。<button onClick={back}>返回</button>
          </div>
        )}
      </footer>
      {picking && road && route && (
        <RouteChooser
          roads={roads}
          pairs={pairs}
          current={road}
          choose={(item) => {
            pick(false)
            present({ ...route, id: item.id })
          }}
          close={() => pick(false)}
        />
      )}
    </>
  )
}
