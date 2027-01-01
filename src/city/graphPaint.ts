import { dependency, type Arc, type Point } from './functions.ts'
import { evidence, type ImpactItem, type Reach, type SiteChange } from './impact.ts'
import type { Overlay } from './overlay.ts'

export const paint = {
  focus: '#ffb458',
  incoming: '#8bc6ff',
  outgoing: '#61dcca',
  removed: '#ff765f',
  direct: '#fdd568',
  indirect: '#7fbafd',
  test: '#74daa1',
  rpc: '#d8a0ff',
}
export const reachTint = (hit: Reach) =>
  hit.test ? paint.test : hit.depth === 1 ? paint.direct : paint.indirect
export const impactTint = (entry: ImpactItem) =>
  entry.change?.kind === 'remove'
    ? paint.removed
    : entry.change
      ? paint.focus
      : entry.reach
        ? reachTint(entry.reach)
        : paint.focus
export const riskLabel = (hit: Reach) =>
  (hit.test ? '关联测试 · ' : '') +
  (hit.depth === 0 ? '连线变化' : hit.depth === 1 ? '直接上游' : hit.depth + ' 层上游')
const rpc = (e: Arc) => e.kind === 'rpc' || e.kind === 'implements'
export const maxStreets = 64

function network() {
  const colors = new Map<string, string>(),
    notes = new Map<string, string>()
  const route: NonNullable<Overlay['route']> = []
  const seen = new Set<string>()
  const overlay: Overlay = { colors, notes, route, labels: false, network: true }
  const mark = (path: string, tint: string, note: string) => {
    colors.set(path, tint)
    notes.set(path, note)
  }
  const road = (arc: Arc, tint: string) => {
    const from = arc.from.path,
      to = arc.to.path,
      kind = dependency(arc) ? 'import' : 'call'
    const key = [from, to, kind].join('\0')
    if (from === to || seen.has(key) || seen.size >= maxStreets) return
    seen.add(key)
    route.push({ from, to, kind, names: [arc.to.label], tint })
  }
  return { overlay, mark, road }
}

export function functionPaint(
  point: Point | undefined,
  incoming: Arc[],
  outgoing: Arc[],
  upstream?: Map<string, Reach>,
  selected?: Reach,
): Overlay {
  const { overlay, mark, road } = network()
  if (!point) return overlay
  if (upstream) {
    for (const hit of upstream.values()) {
      const color = reachTint(hit)
      mark(hit.path, color, riskLabel(hit))
      if (!selected && hit.trail) road(hit.trail.arc, color)
    }
    if (selected) for (const arc of evidence(selected)) road(arc, rpc(arc) ? paint.rpc : paint.direct)
  } else {
    for (const arc of [...incoming, ...outgoing]) {
      if (dependency(arc)) continue
      const prev = arc.to === point
      const peer = prev ? arc.from : arc.to
      const color = rpc(arc) ? paint.rpc : prev ? paint.incoming : paint.outgoing
      mark(peer.path, color, (prev ? '调用者 · ' : '调用目标 · ') + peer.label)
      road(arc, color)
    }
  }
  mark(point.path, paint.focus, point.label)
  return overlay
}

export function impactPaint(
  list: ImpactItem[],
  sites: SiteChange[],
  selected?: ImpactItem,
  site?: SiteChange,
): Overlay {
  const { overlay, mark, road } = network()
  for (const item of list) {
    const color = impactTint(item)
    const tag = item.change ? (item.change.kind === 'remove' ? '已拆除' : '源码变动') : riskLabel(item.reach!)
    mark(item.path, color, tag)
    if (item.change?.oldPath) mark(item.change.oldPath, color, '迁至 ' + item.path)
  }
  if (selected?.reach && (selected.reach.trail || selected.reach.cause.arc)) {
    for (const arc of evidence(selected.reach)) {
      const tint = rpc(arc) ? paint.rpc : selected.side === 'left' ? paint.removed : paint.direct
      road(arc, tint)
      for (const p of [arc.from, arc.to]) if (!overlay.colors.has(p.path)) mark(p.path, tint, p.label)
    }
  } else {
    if (!site)
      for (const item of list) {
        if (item.change || !item.reach?.trail) continue
        const { arc } = item.reach.trail
        road(arc, rpc(arc) ? paint.rpc : item.side === 'left' ? paint.removed : reachTint(item.reach))
      }
    for (const { arc, side } of site ? [site] : sites) {
      const tint = side === 'left' ? paint.removed : rpc(arc) ? paint.rpc : paint.outgoing
      road(arc, tint)
      if (site || !list.length) for (const p of [arc.from, arc.to]) mark(p.path, tint, p.label)
    }
  }
  return overlay
}
