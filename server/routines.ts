import type { Connection, FileRoutines, Routine } from '../shared/model.ts'
import type { Parsed } from './analysis.ts'

// The resolver has the receiver and the actual callee position. Keeping these
// together prevents two functions on one physical line from sharing a caller.
export type Trace = (
  from: string,
  to: string,
  name: string,
  targetLine: number,
  line: number,
  offset?: number,
  receiver?: string,
  owner?: number,
) => void

function key(name: string, receiver = '') {
  return receiver + '\0' + name
}

function indexFile(info: Parsed) {
  const items: Routine[] = []
  const topLevel: [number, number][] = []
  const byName = new Map<string, Routine | null>()
  const byLine = new Map<number, Routine | null>()
  const source = new Map<string, Routine | null>()
  const ranges: { start: number; stop: number; item: Routine; parent?: number }[] = []
  function unique<K>(map: Map<K, Routine | null>, key: K, item: Routine) {
    map.set(key, map.has(key) ? null : item)
  }
  info.outline.forEach(({ kind, receiver, name, line }, i) => {
    if (kind !== 'function' || info.prototypes?.has(i)) return
    const span = info.spans?.get(i)
    const item: Routine = {
      id: i + 1,
      name,
      line,
      end: span?.last ?? line,
      digest: span?.digest,
      ...(receiver ? { receiver } : {}),
    }
    items.push(item)
    unique(byLine, line, item)
    if (!info.nested?.has(i)) {
      unique(byName, key(name, receiver), item)
      unique(source, key(name, receiver) + '\0' + line, item)
    }
    if (span) ranges.push({ start: span.start, stop: span.stop, item })
  })
  ranges.sort((a, b) => a.start - b.start || b.stop - a.stop)
  const stack: number[] = []
  for (const [i, r] of ranges.entries()) {
    while (stack.length && ranges[stack.at(-1)!].stop <= r.start) stack.pop()
    r.parent = stack.at(-1)
    stack.push(i)
  }
  function owner(offset?: number, hint?: number) {
    if (offset !== undefined) {
      let lo = 0,
        hi = ranges.length
      while (lo < hi) {
        const mid = (lo + hi) >>> 1
        if (ranges[mid].start <= offset) lo = mid + 1
        else hi = mid
      }
      for (let r = ranges[lo - 1]; r; r = ranges[r.parent ?? -1]) {
        if (offset < r.stop) return r.item
      }
      return
    }
    return hint ? (byLine.get(hint) ?? undefined) : undefined
  }
  // Go resolves lexical receivers and same-package calls in connectGo.
  // For the other frontends, only a unique definition can be an internal edge.
  function local(caller: Routine | undefined, target: Routine, line: number) {
    const calls = caller ? (caller.local ??= []) : topLevel
    calls.push([target.id, line])
  }
  if (info.localBindings) {
    const declarations = new Map(ranges.map((r) => [r.start, r.item]))
    for (const ref of info.localBindings) {
      const target = declarations.get(ref.targetStart)
      if (target) local(owner(ref.offset), target, ref.line)
    }
  }
  if (!info.go) {
    const bound = new Set(info.imports.flatMap((i) => i.bindings.map(([alias]) => alias)))
    for (const call of info.calls) {
      const caller = owner(call.offset, call.owner)
      if (bound.has(call.receiver || call.name)) continue
      const self = ['this', 'self', '$this'].includes(call.receiver)
      if (self && !caller?.receiver) continue
      const target = byName.get(key(call.name, self ? caller?.receiver : call.receiver))
      if (target) local(caller, target, call.line)
    }
  }
  return { items, owner, source, local, topLevel }
}

export function routineIndex(parsed: Map<string, Parsed>) {
  const indexes = new Map<string, ReturnType<typeof indexFile>>()
  const routines: FileRoutines[] = []
  for (const [path, info] of parsed) {
    if (!info.outline.length) continue
    const index = indexFile(info)
    if (index.items.length) {
      indexes.set(path, index)
      routines.push({ path, items: index.items, topLevel: index.topLevel })
    }
  }
  type Decl = NonNullable<Connection['declarations']>[number]
  const edges = new Map<string, Pick<Decl, 'sites' | 'callLine' | 'callers' | 'targetId'>>()
  function id(from: string, to: string, name: string, line: number, receiver?: string) {
    return [from, to, key(name, receiver), line].join('\0')
  }
  const trace: Trace = (from, to, name, targetLine, line, offset, receiver, hint) => {
    const owner = indexes.get(from)?.owner(offset, hint)
    const target = indexes.get(to)?.source.get(key(name, receiver) + '\0' + targetLine)
    if (from === to) {
      if (target) indexes.get(from)?.local(owner, target, line)
      return
    }
    const k = id(from, to, name, targetLine, receiver)
    if (!edges.has(k)) edges.set(k, { callLine: line, ...(target ? { targetId: target.id } : {}) })
    const e = edges.get(k)!
    ;(e.sites ??= []).push([owner?.id ?? 0, line])
    if (owner && e.callers?.at(-1)?.[0] !== owner.line) (e.callers ??= []).push([owner.line, line])
  }
  function attach(links: Connection[]) {
    for (const file of routines) if (!file.topLevel?.length) delete file.topLevel
    for (const l of links)
      for (const d of l.declarations ?? []) {
        Object.assign(d, edges.get(id(l.from, l.to, d.name, d.line, d.receiver)))
      }
  }
  return { trace, attach, routines }
}
