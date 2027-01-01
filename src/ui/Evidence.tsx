import { useState } from 'react'
import { ArrowDown } from 'lucide-react'
import { base } from '../../shared/model.ts'
import { arcName, type Arc } from '../city/functions.ts'
import { evidence, type Reach, type Depth } from '../city/impact.ts'

export function DepthPicker({ value, set }: { value: Depth; set: (v: Depth) => void }) {
  return (
    <select aria-label="上游层数" value={value} onChange={(e) => set(+e.target.value as Depth)}>
      {[1, 2, 3, 5].map((n) => (
        <option value={n} key={n}>
          上游 {n} 层
        </option>
      ))}
    </select>
  )
}
export type ReadSite = (path: string, line: number) => void
function SourceStop({
  path,
  label,
  line,
  read,
}: {
  path: string
  label: string
  line: number
  read: ReadSite
}) {
  const position = base(path) + (line ? ' · L' + line : '')
  return (
    <button title={path + (line ? ' · L' + line : '')} onClick={() => read(path, line || 1)}>
      <b>{label}</b>
      <small>{position}</small>
    </button>
  )
}
export function Trail({
  hit,
  links,
  read,
  version,
}: {
  hit?: Reach
  links?: Arc[]
  read: ReadSite
  version?: string
}) {
  const edges = links ?? (hit ? evidence(hit) : [])
  const [limit, more] = useState(16)
  if (!edges.length && !hit) return null
  return (
    <div className="arc-proof">
      <div className="proof-heading">
        <b>
          {version && version + ' 版 · '}
          {edges.length ? '影响路径' : '变更位置'}
        </b>
        {(hit?.inferred || edges.some((e) => e.inferred)) && <span>含推断</span>}
      </div>
      {!edges.length && hit && (
        <SourceStop path={hit.path} label={hit.cause.point.label} line={hit.cause.point.line} read={read} />
      )}
      {edges.slice(0, limit).map((e, i) => (
        <div className="proof-hop" key={i}>
          <SourceStop path={e.from.path} label={e.from.label} line={e.line} read={read} />
          <span>
            <ArrowDown size={13} />
            {arcName[e.kind]}
            {e.inferred ? ' · 推断' : ''}
          </span>
          <SourceStop path={e.to.path} label={e.to.label} line={e.targetLine} read={read} />
        </div>
      ))}
      {limit < edges.length && (
        <button className="study-more" onClick={() => more(limit + 16)}>
          继续查看路径
        </button>
      )}
    </div>
  )
}
