import { Vector3 } from 'three'
import type { Point, Site } from './layout.ts'
import type { CameraRig } from './camera.ts'
import { silhouette } from './landmarks.ts'

type Rect = Pick<DOMRect, 'left' | 'right' | 'top' | 'bottom'>
interface Tag extends Rect {
  anchor: number
  baseY: number
  distance: number
  score: number
}
const clamp = (v: number, l: number, h: number) => Math.min(Math.max(v, l), h)

/** Keep both labels next to the rooftops without covering controls. Prefer
 * short vertical leaders, then move sideways, then collapse to a letter. */
export function placeTag(
  x: number,
  y: number,
  w: number,
  h: number,
  view: Rect,
  obstacles: Rect[],
  pad: number,
  stem: number,
) {
  let best: Tag | undefined
  if (w > view.right - view.left || h > view.bottom - view.top) return
  const xx = [x - w / 2, view.left, view.right - w],
    yy = [y - h - stem, y - h - 6, view.top, y + 9]
  for (const r of obstacles) {
    xx.push(r.right + pad, r.left - pad - w)
    yy.push(r.top - pad - h, r.bottom + pad)
  }
  for (const u of xx)
    for (const v of yy) {
      const left = clamp(u, view.left, view.right - w),
        top = clamp(v, view.top, view.bottom - h)
      const right = left + w,
        bottom = top + h
      if (
        obstacles.some(
          (r) =>
            left < r.right + pad - 0.5 &&
            right > r.left - pad + 0.5 &&
            top < r.bottom + pad - 0.5 &&
            bottom > r.top - pad + 0.5,
        )
      )
        continue
      const above = bottom <= y - 3
      if (!above && top < y + 3) continue
      const anchor = clamp(x, left + 9, right - 9),
        baseY = above ? bottom : top,
        distance = Math.hypot(anchor - x, baseY - y)
      if (distance > 130) continue
      const score =
        Math.abs(bottom + stem - y) +
        Math.abs(left + w / 2 - x) * 0.35 +
        Math.abs(x - anchor) * 1.5 +
        (above ? 0 : 60)
      if (!best || score < best.score) best = { left, right, top, bottom, anchor, baseY, distance, score }
    }
  return best
}

// Updated by the renderer only on camera changes. All SVG coordinates are
// projected from the actual road, including cross-river bridge approaches.
export function roadProjection(
  rig: CameraRig,
  sites: Site[],
  points: Point[],
  host: HTMLElement,
  header: DOMRect,
  bounds: Rect,
  avoid: Rect[],
) {
  const line = host.querySelector<SVGPathElement>('.street-line')!
  const shadow = host.querySelector<SVGPathElement>('.street-halo')!
  const arrows = host.querySelector<SVGPathElement>('.street-directions')!
  const nodes = [...host.querySelectorAll<HTMLElement>('.roof-pin')]
  const v = new Vector3()
  const project = (s: Point, y: number) => {
    v.set(s.x, y, s.z).project(rig.camera)
    return { x: ((v.x + 1) * rig.width) / 2, y: ((1 - v.y) * rig.height) / 2, visible: v.z < 1 && v.z >= -1 }
  }
  const short = rig.height <= 530 && rig.width > rig.height
  const stem = short ? 10 : rig.width < 760 ? 14 : 32
  const entries = nodes.map((node, i) => {
    node.hidden = false
    node.classList.remove('mini')
    return {
      node,
      site: sites[i],
      leader: node.querySelector('em')!,
      w: node.offsetWidth,
      h: node.offsetHeight,
    }
  })
  return () => {
    const obstacles: Rect[] = [header, ...avoid]
    for (const { site, node, leader, w, h } of entries) {
      const { x, y, visible } = project(site, silhouette(site) + 0.6)
      if (!visible || x < 0 || x > rig.width || y < bounds.top || y > bounds.bottom + 5) {
        node.hidden = true
        continue
      }
      let tag = placeTag(x, y, w, h, bounds, obstacles, 6, stem)
      node.classList.toggle('mini', !tag)
      tag ??= placeTag(x, y, 28, 28, bounds, obstacles, 4, 9)
      node.hidden = !tag
      if (!tag) continue
      obstacles.push(tag)
      const { left, top, anchor, baseY, distance } = tag
      node.style.transform = `translate(${Math.round(left)}px,${Math.round(top)}px)`
      leader.style.height = distance + 'px'
      leader.style.left = anchor - left - 1 + 'px'
      leader.style.top = baseY < y ? '100%' : '0'
      leader.style.transform = `rotate(${Math.atan2(anchor - x, y - baseY)}rad)`
    }
    let d = '',
      marks = ''
    let prev: ReturnType<typeof project> | undefined
    for (const p of points) {
      const next = project(p, 0.22)
      if (!next.visible) {
        prev = undefined
        continue
      }
      const { x, y } = next
      d += (prev ? 'L' : 'M') + x.toFixed(1) + ' ' + y.toFixed(1)
      if (prev) {
        const px = prev.x,
          py = prev.y,
          len = Math.hypot(x - px, y - py)
        if (len > 26) {
          const dx = (x - px) / len,
            dy = (y - py) / len,
            steps = Math.min(45, Math.ceil(len / 105))
          for (let k = 0; k < steps; k++) {
            const t = (k + 0.5) / steps,
              a = px + (x - px) * t,
              b = py + (y - py) * t
            if (a < 0 || a > rig.width || b < 0 || b > rig.height) continue
            marks += `M${a - 4 * dx - 3 * dy} ${b - 4 * dy + 3 * dx}L${a + dx} ${b + dy}L${a - 4 * dx + 3 * dy} ${b - 4 * dy - 3 * dx}`
          }
        }
      }
      prev = next
    }
    line.setAttribute('d', d)
    shadow.setAttribute('d', d)
    arrows.setAttribute('d', marks)
  }
}
