import { useCallback, useEffect, useRef, useState } from 'react'
import type { OpenOptions, Revision, Snapshot } from '../shared/model.ts'

export interface View {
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
  const [view, setView] = useState<View | null>(null)
  const [goal, setGoal] = useState(0)
  const [error, setError] = useState('')
  const [opening, setOpening] = useState(false)
  const [playing, setPlaying] = useState(false)
  const [speed, setSpeed] = useState(1)
  const [skip, setSkip] = useState(true)
  const openId = useRef(0)
  const frames = useRef(new Map<number, Snapshot>())
  const [loadingFrame, setLoadingFrame] = useState(false)
  const pull = useRef<AbortController | null>(null)
  const newest = useRef(0)
  const revision = view?.revision
  const displayed = view?.frame.index

  const open = useCallback(async (options: OpenOptions = {}) => {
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
      setView(response)
      setGoal(response.frame.index)
      return true
    } catch (e) {
      if (openId.current === id) setError((e as Error).message)
      return false
    } finally {
      if (openId.current === id) setOpening(false)
    }
  }, [])
  useEffect(() => {
    void open()
  }, [open])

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
        if (cache.size >= (data.files.length < 300 ? 28 : 5)) cache.delete(cache.keys().next().value!)
        cache.set(goal, data)
        if (newest.current === goal || !cache.has(newest.current)) replace(data)
      })
      .catch((e) => {
        if (!ctrl.signal.aborted && newest.current === goal) {
          setError(e.message)
          setPlaying(false)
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
      setPlaying(false)
      setGoal(Math.max(0, Math.min(index, revision.commits.length - 1)))
    },
    [revision],
  )
  const toggle = useCallback(() => {
    if (!revision || revision.commits.length <= 1) return
    if (!playing && goal === revision.commits.length - 1) setGoal(0)
    setPlaying((v) => !v)
  }, [goal, playing, revision])

  const tour = useCallback(() => {
    if (!revision || revision.commits.length <= 1) return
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
    const fast = speed === 0
    const step = fast ? Math.max(1, Math.ceil(commits.length / 130)) : 1
    let next = Math.min(goal + step, end)
    if (skip)
      while (next < end && !commits[next].added && !commits[next].removed && !commits[next].edited) next++
    const timer = setTimeout(() => setGoal(next), fast ? 640 : 1050 / speed)
    return () => clearTimeout(timer)
  }, [goal, displayed, playing, revision, speed, skip])

  return {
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
