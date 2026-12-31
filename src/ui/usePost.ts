import { useEffect, useState } from 'react'
import { post } from '../client.ts'

/** A view must never label a previous response with a newly selected SHA. */
export function usePost<T>(endpoint: string, body: object | null) {
  const key = body === null ? '' : JSON.stringify(body)
  const [result, set] = useState<{ key: string; data?: T; error?: string }>()
  useEffect(() => {
    if (!key) return
    const ctrl = new AbortController()
    post<T>(endpoint, JSON.parse(key), ctrl.signal)
      .then((data) => {
        if (!ctrl.signal.aborted) set({ key, data })
      })
      .catch((e) => {
        if (!ctrl.signal.aborted) set({ key, error: e.message })
      })
    return () => ctrl.abort()
  }, [key, endpoint])
  return result?.key === key ? result : { key }
}
