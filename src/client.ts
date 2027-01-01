import { useCallback, useEffect, useRef, useState } from 'react'
import type { OpenOptions, Revision, Snapshot } from '../shared/model.ts'
import { boundedSet } from '../shared/cache.ts'
import { resume } from './session.ts'
import { nextFrame, storyAt, type Presentation } from './city/chapter.ts'

export interface View {
  initialPath?: string
  revision: Revision
  frame: Snapshot
}

export async function post<T>(endpoint: string, body: object, signal?: AbortSignal): Promise<T> {
  const response = await fetch('/api/' + endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal,
  })
  const result = await response.json().catch(() => null)
  if (!result || !response.ok)
    throw new Error(result?.error || '未能连接本地服务，请通过 npm start 启动 Git 城市。')
  return result
}

export function useRepository() {
  const [entry] = useState(() =>
    location.hash === '#story' ? 'story' : location.hash === '#routes' ? 'route' : undefined,
  )
  const [saved] = useState(() => (entry ? undefined : resume()))
  const [presentation, setPresentation] = useState<Presentation>()
  const restore = useRef(saved)
  const [view, setView] = useState<View | null>(null)
  const [goal, setGoal] = useState(0)
  const [error, setError] = useState('')
  const [opening, setOpening] = useState(false)
  const [playing, setPlaying] = useState(false)
  const [speed, setSpeed] = useState(saved?.speed ?? 1)
  const [paused, pause] = useState(saved?.paused ?? false)
  const [skip, setSkip] = useState(saved?.skip ?? true)
  const openId = useRef(0)
  const frames = useRef(new Map<number, Snapshot>())
  const [loadingFrame, setLoadingFrame] = useState(false)
  const pull = useRef<AbortController | null>(null)
  const newest = useRef(0)
  const revision = view?.revision
  const displayed = view?.frame.index

  const open = useCallback(
    async (options: OpenOptions = {}) => {
      const id = ++openId.current
      pull.current?.abort()
      setLoadingFrame(false)
      setOpening(true)
      setPlaying(false)
      setError('')
      try {
        const response = await post<View>('open', options)
        if (openId.current !== id) return false
        frames.current = new Map([[response.frame.index, response.frame]])
        newest.current = response.frame.index
        if (!options.live) pause(false)
        const selected = response.revision.commits[response.frame.index]
        if (options.commit && selected.id !== options.commit && selected.preview) {
          // A previous diff may point at a working file which has since disappeared.
          if (restore.current)
            restore.current = {
              ...restore.current,
              review: restore.current.review ?? restore.current.fromDiff,
              reading: undefined,
              fromDiff: undefined,
            }
        } else if (options.commit && selected.id !== options.commit) {
          restore.current = undefined
          setError('原提交已不在时间轴上，已打开此分支的最新版本。')
        }
        const { revision, frame } = response
        let stage = restore.current?.presentation
        if (entry && id === 1) {
          stage = entry === 'story' ? storyAt(revision, frame.index, true) : { mode: 'route' }
          history.replaceState(null, '', location.pathname + location.search)
        } else if (stage?.mode === 'story') {
          const savedIndex = stage.index
          if (
            !revision.chapters.some((c) => c.index === savedIndex) ||
            savedIndex - Number(!!stage.before) !== frame.index
          )
            stage = undefined
        }
        if (stage?.mode === 'route' && !frame.links.some((link) => link.kind === 'call')) stage = undefined
        setPresentation(stage)
        setView(response)
        setGoal(stage?.mode === 'story' ? stage.index - Number(!!stage.before) : frame.index)
        return true
      } catch (e) {
        if (openId.current === id) setError((e as Error).message)
        return false
      } finally {
        if (openId.current === id) setOpening(false)
      }
    },
    [entry],
  )
  useEffect(() => {
    if (!saved) {
      void open()
      return
    }
    let active = true
    void open(saved.request).then(async (ok) => {
      if (!active || ok) return
      restore.current = undefined
      if (
        await open({
          path: saved.request.path,
          demo: saved.request.demo,
          scope: saved.request.scope,
          theme: saved.request.theme,
        })
      ) {
        setError('上次浏览的分支已不可用，已打开默认分支。')
      }
    })
    return () => {
      active = false
    }
  }, [open, saved])

  useEffect(() => {
    newest.current = goal
    if (!revision || opening) return
    if (displayed === goal) {
      // Returning to the currently visible frame cancels a slow request still in flight.
      if (loadingFrame) {
        pull.current?.abort()
        setLoadingFrame(false)
      }
      return
    }
    const cache = frames.current
    const cached = cache.get(goal)
    const replace = (frame: Snapshot) =>
      setView((old) => (old?.revision === revision ? { revision, frame } : old))
    if (cached) {
      pull.current?.abort()
      setLoadingFrame(false)
      replace(cached)
      return
    }
    // During a continuous drag, coalesce pointer events into one in-flight request
    // and a single latest target. This keeps the city moving without a request backlog.
    if (loadingFrame) return
    const ctrl = new AbortController()
    pull.current = ctrl
    setLoadingFrame(true)
    post<Snapshot>('frame', { session: revision.session, index: goal }, ctrl.signal)
      .then((data) => {
        if (ctrl.signal.aborted || cache !== frames.current) return
        boundedSet(cache, goal, data, data.files.length < 300 ? 28 : 5)
        if (newest.current === goal || !cache.has(newest.current)) replace(data)
      })
      .catch((e) => {
        if (!ctrl.signal.aborted && newest.current === goal) {
          setError(e.message)
          setPlaying(false)
          setPresentation(undefined)
          setGoal(displayed ?? 0)
        }
      })
      .finally(() => {
        if (pull.current === ctrl) {
          pull.current = null
          setLoadingFrame(false)
        }
      })
  }, [goal, revision, displayed, loadingFrame, opening])

  const seek = useCallback(
    (index: number) => {
      if (!revision) return
      setError('')
      setPlaying(false)
      setPresentation(undefined)
      setGoal(Math.max(0, Math.min(index, revision.commits.length - 1)))
    },
    [revision],
  )
  const present = useCallback(
    (next?: Presentation) => {
      if (!revision) return
      setError('')
      setPlaying(false)
      setPresentation(next)
      if (next?.mode === 'story') setGoal(next.index - Number(!!next.before))
      else if (displayed !== undefined) setGoal(displayed)
    },
    [revision, displayed],
  )
  const toggle = useCallback(() => {
    if (!revision || revision.commits.length <= 1) return
    if (presentation?.mode === 'route') return
    if (!playing && presentation?.mode === 'story') {
      if (revision.chapters.length < 2) return
      const index = presentation.before
        ? presentation.index
        : goal === revision.chapters.at(-1)?.index
          ? revision.chapters[0].index
          : goal
      setPresentation({ mode: 'story', index })
      setGoal(index)
    } else if (!playing && goal === revision.commits.length - 1) setGoal(0)
    setPlaying((v) => !v)
  }, [goal, playing, revision, presentation])

  const tour = useCallback(() => {
    if (!revision || revision.commits.length <= 1) return
    setPresentation(undefined)
    setGoal(0)
    setSpeed(0)
    setPlaying(true)
  }, [revision])

  useEffect(() => {
    if (!playing || !revision || displayed !== goal) return
    const { commits } = revision
    const end = commits.length - 1
    if (goal === end) {
      setPlaying(false)
      return
    }
    const story = presentation?.mode === 'story'
    const fast = speed === 0
    const next = story
      ? revision.chapters.find((c) => c.index > goal)?.index
      : nextFrame(revision, goal, fast, skip)
    if (next === undefined) {
      setPlaying(false)
      return
    }
    const delay = story
      ? 4100
      : fast
        ? revision.chapters.some((c) => c.index === goal)
          ? 1600
          : 640
        : 1050 / speed
    const timer = setTimeout(() => {
      if (story) setPresentation({ mode: 'story', index: next })
      setGoal(next)
    }, delay)
    return () => clearTimeout(timer)
  }, [goal, displayed, playing, revision, speed, skip, presentation])

  const replacePreview = useCallback((next: View) => {
    pull.current?.abort()
    setLoadingFrame(false)
    const index = next.frame.index
    frames.current = new Map([[index, next.frame]])
    newest.current = index
    setGoal(index)
    setView(next)
  }, [])
  return {
    paused,
    pause,
    replacePreview,
    restore,
    presentation,
    present,
    view,
    goal,
    open,
    opening,
    playing,
    seek,
    toggle,
    tour,
    speed,
    setSpeed,
    setPlaying,
    error,
    setError,
    skip,
    setSkip,
  }
}

export function date(seconds: number, showTime = false) {
  const value = new Date(seconds * 1000)
  if (!Number.isFinite(value.getTime())) return '日期未知'
  return value
    .toISOString()
    .slice(0, showTime ? 19 : 10)
    .replace('T', ' ')
    .replaceAll('-', showTime ? '-' : '.')
}
export type RepositoryState = ReturnType<typeof useRepository>
