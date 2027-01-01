import * as T from 'three'
import { EYE, landing, walkFov } from './landing.ts'
import { HALF, dist2, onLand } from './layout.ts'
import type { Plan, Point, Site } from './layout.ts'
import { silhouette } from './landmarks.ts'

export interface CameraEvents {
  move: (x: number, y: number) => void
  click: (x: number, y: number, dbl: boolean) => void
  target: (path: string | null) => void
  enter: (path: string) => void
  walk: (walking: boolean) => void
}

const clamp = T.MathUtils.clamp
export const START_AZ = 0.6
export interface CameraPosition {
  frame?: PanelFrame
  panel?: boolean
  walk?: { feet: number[]; yaw: number; pitch: number; overview: boolean }
  aim: number[]
  zoom: number
  yaw: number
  pitch: number
  offset: number
  shift: number
}
const START_TILT = 0.496
const vec = new T.Vector3()

// Test rays to the portico, the wings and the open plaza before choosing a
// bearing. Neighbour heights change across commits, even at fixed addresses.
export function landmarkView(plan: Plan, site: Site, range: number) {
  if (site.front < 0) return { yaw: Math.PI + 0.18, pitch: 0.47 }
  const top = silhouette(site)
  const center = new T.Vector3(site.x, top * 0.419, site.z + 1.06)
  const targets = [
    [0, 1.26, site.d / 2 + 0.29, 18],
    [0, 0.29, site.d / 2 + 1.61, 9],
    [-site.w * 0.41, 1.08, site.d / 2, 3],
    [site.w * 0.41, 1.08, site.d / 2, 3],
    [-2.82, 0.27, 5.39, 1],
    [2.82, 0.27, 5.39, 1],
    [0, top, 0, 5],
  ].map(([dx, y, dz, weight]) => ({ point: new T.Vector3(site.x + dx, y, site.z + dz), weight }))
  const blocks = [...plan.sites.values()]
    .filter((s) => s.z > site.z + site.d / 2 && Math.abs(s.x - site.x) < 42 && s.z - site.z < 56)
    .map(
      (s) =>
        new T.Box3(
          new T.Vector3(s.x - s.w / 2 - 0.12, 0, s.z - s.d / 2 - 0.12),
          new T.Vector3(s.x + s.w / 2 + 0.12, silhouette(s), s.z + s.d / 2 + 0.12),
        ),
    )
  const hall = site.use.landmark === 'hall'
  const base = hall ? 0.371 : 0.508
  const eye = new T.Vector3(),
    ray = new T.Ray(),
    hit = new T.Vector3()
  let score = Infinity,
    pose = { yaw: 0, pitch: 0 }
  for (const yaw of [hall ? 0.293 : 0.357, -0.342, 0.154, -0.135, 0.54, -0.563, 0.01, 0.689, -0.699]) {
    for (const pitch of [base, base + 0.073, base + 0.163, 0.789, 0.927]) {
      let penalty = Math.abs(pitch - base) * 6 + Math.abs(Math.abs(yaw) - 0.32) + (yaw < 0 ? 0.04 : 0)
      if (penalty >= score) continue
      eye.setFromSphericalCoords(range, Math.PI / 2 - pitch, yaw).add(center)
      for (const { point, weight } of targets) {
        ray.origin.copy(point)
        ray.direction.subVectors(eye, point).normalize()
        if (
          blocks.some(
            (b) => ray.intersectBox(b, hit) && point.distanceToSquared(hit) < point.distanceToSquared(eye),
          )
        )
          penalty += weight
        if (penalty >= score) break
      }
      if (penalty < score) {
        score = penalty
        pose = { yaw, pitch }
      }
    }
  }
  return pose
}

/** Pixel insets of the title and transport bar. The walk and ordinary panel
 * cameras don't inherit these insets. Route bounds include every street bend. */
export interface MapCrop {
  top: number
  bottom: number
  left: number
  right: number
  paths?: string[]
  points?: Point[]
  companion?: Plan
}
type PanelFrame = { mode: 'study' | 'review'; paths?: string[] }
export class CameraRig {
  private framing?: PanelFrame
  private crop?: MapCrop
  fitMap(crop?: MapCrop) {
    if (!crop && !this.crop) return
    this.crop = crop
    if (!this.walking && !this.entering) this.reset(true)
  }
  camera = new T.PerspectiveCamera(20, 1, 0.09, 5300)
  width = 1
  height = 1
  yaw = START_AZ
  pitch = START_TILT
  walking = false
  near: string | null = null
  autoFit = true
  moving = false
  private aim = new T.Vector3()
  private center = new T.Vector3()
  private zoom = 100
  private distance = 100
  private fitDistance = 100
  private offset = 0
  private shift = 0
  private goalShift = 0
  private orientation?: { yaw: number; pitch: number }
  private landmark?: string
  private panelOpen = false
  private drawerHeight = 0
  private focusPath?: string
  private feet = new T.Vector3()
  private pose = { yaw: START_AZ, pitch: START_TILT }
  private pressed = new Set<string>()
  private fingers = new Map<number, [number, number]>()
  private anchor: [number, number] | null = null
  private dragged = false
  private lastTap = { time: 0, x: 0, y: 0 }
  private canvas: HTMLCanvasElement
  private events: CameraEvents
  private plan!: Plan
  private skyline = 0
  private abort = new AbortController()
  private entering?: {
    start: number
    site: Site
    origin: T.Vector3
    rotation: T.Quaternion
    complete: () => void
  }
  private pointerAxis = { x: 0, y: 0 }
  private reduced = matchMedia('(prefers-reduced-motion: reduce)').matches
  private lastGround = 0

  constructor(canvas: HTMLCanvasElement, events: CameraEvents) {
    this.canvas = canvas
    this.events = events
    const { signal } = this.abort
    canvas.addEventListener('pointerdown', this.down, { signal })
    canvas.addEventListener('pointermove', this.move, { signal })
    canvas.addEventListener('pointerup', this.up, { signal })
    canvas.addEventListener('pointerleave', () => events.move(-1, -1), { signal })
    canvas.addEventListener('pointercancel', this.cancel, { signal })
    canvas.addEventListener('wheel', this.wheel, { passive: false, signal })
    canvas.addEventListener('contextmenu', (e) => e.preventDefault(), { signal })
    window.addEventListener('keydown', this.keyDown, { signal })
    window.addEventListener('keyup', (e) => this.pressed.delete(e.code), { signal })
    window.addEventListener('blur', () => this.clearKeys(), { signal })
  }
  dispose() {
    this.abort.abort()
  }
  clearKeys() {
    this.pressed.clear()
    this.fingers.clear()
    this.pointerAxis = { x: 0, y: 0 }
  }
  setJoystick(x: number, y: number) {
    this.pointerAxis = { x, y }
  }
  bookmark(): CameraPosition | undefined {
    if ((this.autoFit && !this.walking) || !this.plan) return
    return {
      frame: this.walking ? undefined : this.framing,
      panel: this.panelOpen,
      walk: this.walking
        ? { feet: this.feet.toArray(), yaw: this.yaw, pitch: this.pitch, overview: this.autoFit }
        : undefined,
      aim: this.aim.toArray(),
      zoom: this.zoom,
      yaw: this.walking ? this.pose.yaw : this.yaw,
      pitch: this.walking ? this.pose.pitch : this.pitch,
      offset: this.offset,
      shift: this.goalShift,
    }
  }
  restore(p: CameraPosition) {
    if (
      !this.plan ||
      !Array.isArray(p.aim) ||
      p.aim.length !== 3 ||
      ![...p.aim, p.zoom, p.yaw, p.pitch, p.shift, p.offset].every(Number.isFinite)
    )
      return
    if (
      p.frame &&
      (p.frame.mode === 'study' || p.frame.mode === 'review') &&
      (!p.frame.paths || Array.isArray(p.frame.paths))
    ) {
      this.reset(true, p.frame)
      return
    }
    this.autoFit = false
    this.framing = undefined
    this.panelOpen = !!p.panel
    this.landmark = undefined
    this.orientation = undefined
    this.aim.fromArray(p.aim)
    this.center.copy(this.aim)
    this.zoom = this.distance = clamp(p.zoom, 5.8, this.fitDistance * 3)
    this.pitch = p.pitch
    this.yaw = p.yaw
    this.shift = this.goalShift = clamp(p.shift, -1, 1)
    this.offset = clamp(p.offset, -1, 1)
    const w = p.walk
    if (
      !w ||
      !Array.isArray(w.feet) ||
      w.feet.length !== 3 ||
      ![...w.feet, w.pitch, w.yaw].every(Number.isFinite)
    )
      return
    if (w.overview) this.reset(true)
    if (!this.walkable(w.feet[0], w.feet[2]) || !this.plan.sites.size) return
    this.setWalk(true)
    this.feet.fromArray(w.feet)
    this.yaw = w.yaw
    this.pitch = clamp(w.pitch, -1.4, 1.31)
    this.update(0, performance.now())
  }
  setPlan(plan: Plan, keepCamera = false) {
    const previous = this.plan
    this.plan = plan
    // District heights exclude the rooftop equipment and the radio mast.
    this.skyline = 9 + plan.districts.reduce((h, d) => Math.max(h, d.top), 0)
    if (this.walking && !this.walkable(this.feet.x, this.feet.z)) this.setWalk(false)
    if (this.walking || keepCamera) return
    // A long seek can remove the entire neighborhood under the camera. Preserve an
    // intentional close-up only when its point of interest is still on the island.
    const lost =
      previous &&
      previous.signature !== plan.signature &&
      (!this.walkable(this.aim.x, this.aim.z) ||
        plan.span * 2.5 < previous.span ||
        plan.span > previous.span * 2.5)
    const place = this.landmark && plan.sites.get(this.landmark)
    if (place && place.use.landmark) this.faceLandmark(place)
    else if (this.autoFit || lost) this.reset(!previous || this.width <= 1)
  }
  resize(width: number, height: number) {
    this.width = width
    this.height = height
    if (this.framing && this.plan && !this.walking) this.reset(true, this.framing)
    else if (this.autoFit && this.plan && !this.walking) this.reset(true)
    else if (this.panelOpen && !this.walking) {
      const place = this.landmark && this.plan?.sites.get(this.landmark)
      const site = this.focusPath && this.plan?.sites.get(this.focusPath)
      if (place && place.use.landmark) this.faceLandmark(place)
      else if (site) this.faceFile(site)
      else this.fitPanel()
    }
  }
  private aspectOffset() {
    const mobile = this.width < 720
    return this.height <= 530 && this.width > this.height ? 29 : mobile ? 96 : 61
  }

  reset(immediate = false, panel?: PanelFrame) {
    if (!this.plan) return
    if (this.walking) this.setWalk(false)
    this.framing = panel
    this.autoFit = !panel
    this.orientation = undefined
    this.landmark = undefined
    this.panelOpen = !!panel
    this.focusPath = undefined
    const w = this.width,
      h = this.height,
      small = w < 720 && h > w
    this.yaw = small ? 1.14 : START_AZ
    const short = h <= 530 && w > h
    let bottom = short ? 72 : w <= 720 ? 141 : 108
    let top = short ? 42 : w <= 820 && h > 530 ? 84 : 56
    let right = 0
    const { blocks, sites } = this.plan
    const crop = panel ? undefined : this.crop
    const group = (crop?.paths ?? panel?.paths)?.map((path) => sites.get(path)).filter((s): s is Site => !!s)
    const left = crop?.left ?? 0
    if (crop) {
      top = crop.top
      bottom = crop.bottom
      right = crop.right
    }
    if (panel) {
      if (panel.mode === 'review') {
        top = this.bottomPanel ? 115 : short ? 44 : 68
        bottom = this.bottomPanel ? h * 0.46 + 9 : short ? 54 : 76
      } else if (this.bottomPanel) bottom += clamp(0.43 * h, 225, 420) + 12
      if (!this.bottomPanel)
        right = short ? Math.min(w * 0.47, 320) + 7 : clamp(0.275 * w, 312, 376) + clamp(0.0162 * w, 16, 30)
      if (group?.length) top += short ? 52 : Math.min(60, h * 0.096)
    }
    const space = h - top - bottom
    this.pitch = small ? 0.845 : clamp(Math.asin(clamp((space / w) * 0.96, 0.35, 0.63)), 0.35, 0.59)
    let center = this.plan.center
    const pair = crop?.companion
    if (pair) {
      const both = [...blocks.values(), ...pair.blocks.values()]
      const xs = both.map((b) => b.x),
        zs = both.map((b) => b.z)
      center = { x: (Math.min(...xs) + Math.max(...xs)) * 0.5, z: (Math.min(...zs) + Math.max(...zs)) * 0.5 }
    }
    if (group?.length) {
      const bounds = [...group, ...(crop?.points ?? [])]
      const xs = bounds.map((s) => s.x),
        zs = bounds.map((s) => s.z)
      center = { x: (Math.min(...xs) + Math.max(...xs)) / 2, z: (Math.min(...zs) + Math.max(...zs)) / 2 }
      this.pitch = small ? 0.82 : short ? 0.56 : 0.68
      if (crop && group.length === 2) {
        const [a, b] = group
        this.yaw = Math.atan2(a.z - b.z, b.x - a.x) + (small ? 0.91 : 0.42)
      }
    }
    const points: [number, number, number][] = []
    const cy = Math.cos(this.yaw),
      sy = Math.sin(this.yaw),
      cp = Math.cos(this.pitch),
      sp = Math.sin(this.pitch)
    const project = (x: number, y: number, z: number) => {
      const u = x - center.x,
        v = z - center.z,
        f = u * sy + v * cy
      points.push([u * cy - v * sy, y * cp - f * sp, y * sp + f * cp])
    }
    for (const p of crop?.points ?? []) project(p.x, 0.2, p.z)
    if (!group?.length)
      for (const b of pair ? [...blocks.values(), ...pair.blocks.values()] : blocks.values())
        for (const i of [-1, 1])
          for (const j of [-1, 1]) {
            project(b.x + (HALF + 1.4) * i, -0.6, b.z + (HALF + 1.4) * j)
          }
    for (const s of group?.length
      ? group
      : pair
        ? [...sites.values(), ...pair.sites.values()]
        : sites.values()) {
      project(s.x, s.use.landmark ? silhouette(s) : s.height + (s.height > 14 ? 3.5 : 1.1), s.z)
      if (group?.length)
        for (const i of [-1, 1])
          for (const j of [-1, 1]) project(s.x + i * (s.w / 2 + 2), 0, s.z + j * (s.d / 2 + 2))
    }
    this.aim.set(center.x, 0, center.z)
    const focal = h / (2 * Math.tan(Math.PI / 18))
    const span = Math.max(this.plan.span, pair?.span ?? 0)
    let lo = group?.length ? 32 : span * 0.62,
      hi = span * 20 + 200
    let minY = 0,
      maxY = 0,
      minX = 0,
      maxX = 0
    const maxWidth =
      Math.max(105, w - right - left) *
      (group?.length ? 0.86 : crop?.paths ? 0.9 : crop?.left ? 0.985 : small ? 0.94 : 0.91)
    const maxHeight =
      space -
      (crop
        ? group?.length
          ? space * 0.085
          : 6
        : panel
          ? Math.min(50, space * 0.14)
          : small
            ? 105
            : h < 520
              ? 26
              : 96)
    for (let k = 0; k < 19; k++) {
      const d = (lo + hi) / 2
      minY = minX = Infinity
      maxY = maxX = -Infinity
      for (const [x, y, z] of points) {
        const s = focal / Math.max(0.1, d - z)
        maxY = Math.max(y * s, maxY)
        minY = Math.min(y * s, minY)
        maxX = Math.max(x * s, maxX)
        minX = Math.min(x * s, minX)
      }
      if (maxX - minX > maxWidth || maxY - minY > Math.max(80, maxHeight)) lo = d
      else hi = d
    }
    if (!group?.length) this.fitDistance = hi
    this.zoom = hi
    this.offset = (maxY + minY + (top - bottom) + (small ? -10 : 3)) / h
    this.goalShift = (maxX + minX + right - left) / w
    if (immediate || this.reduced) {
      this.distance = this.zoom
      this.center.copy(this.aim)
      this.shift = this.goalShift
    }
  }

  panelOverview(mode: PanelFrame['mode'] = 'study', paths?: string[]) {
    this.reset(true, { mode, paths })
  }
  zoomBy(factor: number) {
    if (this.walking) return
    this.autoFit = false
    this.framing = undefined
    this.landmark = undefined
    this.zoom = clamp(this.zoom * factor, 5.8, this.fitDistance * 3)
    this.events.move(-1, -1)
  }
  focus(point: Point, height: number, range: number, panel = false) {
    if (this.walking) this.setWalk(false)
    this.autoFit = false
    this.framing = undefined
    this.focusPath = undefined
    this.aim.set(point.x, height, point.z)
    this.zoom = clamp(range, 15, this.fitDistance)
    this.panelOpen = panel
    this.fitPanel()
    this.orientation = undefined
    this.landmark = undefined
    this.pitch = clamp(this.pitch, 0.64, 0.97)
  }
  resizeDrawer(height: number) {
    if (this.drawerHeight === height) return
    this.drawerHeight = height
    if (!height || this.walking || !this.panelOpen || !this.bottomPanel) return
    const site = this.focusPath && this.plan?.sites.get(this.focusPath)
    const civic = this.landmark && this.plan?.sites.get(this.landmark)
    if (civic) this.faceLandmark(civic)
    else if (site) this.faceFile(site)
    else this.fitPanel()
  }
  faceFile(site: Site, tour = false) {
    const available = this.drawerHeight ? Math.max(134, this.height - 106 - this.drawerHeight) : 0
    const range =
      this.bottomPanel && available
        ? Math.max(
            52,
            (3.15 * this.height * (site.height + 4.55)) / available,
            (24 * this.height) / this.width,
          )
        : Math.max(54, (site.height + 3.5) * (this.bottomPanel ? 10.5 : 5.45))
    this.focus(site, site.height * 0.52, range, !tour)
    this.focusPath = tour ? undefined : site.file.path
  }
  faceLandmark(site: Site) {
    const top = silhouette(site)
    const w = this.width,
      h = this.height
    const available = this.bottomPanel
      ? Math.max(142, this.drawerHeight ? h - this.drawerHeight - 106 : 0.56 * h - 201)
      : Math.max(135, h - (h <= 530 ? 114 : 164))
    const width = this.bottomPanel ? w : w - Math.min(380, Math.max(315, w * 0.245))
    const range = Math.max(((top + 4.69) * h) / available, (14.1 * h) / Math.max(168, width)) * 3.08
    const previous = this.pitch
    this.focus({ x: site.x, z: site.z + (site.compact ? 0.47 : 1.06) * site.front }, top * 0.419, range, true)
    this.pitch = previous
    this.landmark = site.file.path
    this.orientation = landmarkView(this.plan, site, this.zoom)
  }
  get bottomPanel() {
    return this.width <= 720 && !(this.width >= 512 && this.width > this.height && this.height <= 530)
  }
  private fitPanel() {
    const w = this.width,
      h = this.height
    this.goalShift = 0
    this.offset = -this.aspectOffset() / h
    if (!this.panelOpen) return
    if (this.bottomPanel) {
      const head = Math.max(152, 0.56 * h - 153)
      this.offset = this.drawerHeight ? (84 - this.drawerHeight) / h : (head + 84) / h - 1
    } else {
      this.goalShift = h <= 530 && w > h ? Math.min(0.46, 315 / w) : clamp(w * 0.245, 315, 380) / w
    }
  }
  releasePanel() {
    if (this.framing && !this.walking) {
      this.reset()
      return
    }
    this.framing = undefined
    this.landmark = undefined
    this.panelOpen = false
    if (!this.autoFit) {
      this.goalShift = 0
      this.offset = -this.aspectOffset() / this.height
    }
  }
  pan(dx: number, dy: number) {
    this.framing = undefined
    this.landmark = undefined
    const scale = (2 * this.distance * Math.tan(Math.PI / 18)) / this.height
    this.autoFit = false
    const f = (dy * scale) / Math.max(0.27, Math.sin(this.pitch))
    this.aim.x += -dx * scale * Math.cos(this.yaw) - f * Math.sin(this.yaw)
    this.aim.z += dx * scale * Math.sin(this.yaw) - f * Math.cos(this.yaw)
    const { center, span } = this.plan
    this.aim.x = clamp(this.aim.x, center.x - span, center.x + span)
    this.aim.z = clamp(this.aim.z, center.z - span, center.z + span)
  }
  setWalk(walk: boolean, selected?: Site) {
    if (this.walking === walk || !this.plan) return
    this.clearKeys()
    if (walk) {
      this.pose = { yaw: this.yaw, pitch: this.pitch }
      this.orientation = undefined
      const civic = this.autoFit
        ? [...this.plan.sites.values()].find((s) => s.use.landmark === 'hall')
        : undefined
      const ref =
        selected ??
        civic ??
        [...this.plan.sites.values()].sort(
          (a, b) => dist2(a, this.aim) - 2.9 * a.height - (dist2(b, this.aim) - 2.9 * b.height),
        )[0]
      if (!ref) return
      const pose = landing(this.plan, ref, this.width / Math.max(1, this.height))
      this.feet.set(pose.x, EYE, pose.z)
      this.yaw = pose.yaw
      this.pitch = pose.pitch
      this.lastGround = performance.now()
    } else {
      this.yaw = this.pose.yaw
      this.pitch = this.pose.pitch
      this.near = null
      this.events.target(null)
    }
    this.walking = walk
    this.events.move(-1, -1)
    this.events.walk(walk)
  }
  enter(site: Site, complete: () => void) {
    if (this.entering) return
    this.clearKeys()
    this.entering = {
      start: performance.now(),
      site,
      origin: this.camera.position.clone(),
      rotation: this.camera.quaternion.clone(),
      complete,
    }
  }
  cancelEntry() {
    this.entering = undefined
  }
  private down = (e: PointerEvent) => {
    if (!this.plan || this.entering) return
    this.canvas.setPointerCapture(e.pointerId)
    this.fingers.set(e.pointerId, [e.clientX, e.clientY])
    this.anchor = [e.clientX, e.clientY]
    this.dragged = this.fingers.size > 1
  }
  private move = (e: PointerEvent) => {
    const prev = this.fingers.get(e.pointerId)
    if (!prev) {
      if (!this.walking && e.pointerType !== 'touch') this.events.move(e.clientX, e.clientY)
      return
    }
    const x = e.clientX,
      y = e.clientY
    const dx = x - prev[0],
      dy = y - prev[1]
    if (this.anchor && Math.hypot(x - this.anchor[0], y - this.anchor[1]) > 4) this.dragged = true
    this.fingers.set(e.pointerId, [x, y])
    if (!this.dragged) return
    this.framing = undefined
    this.orientation = undefined
    this.landmark = undefined
    this.events.move(-1, -1)
    this.canvas.classList.add('dragging')
    if (this.fingers.size === 2 && !this.walking) {
      const other = [...this.fingers].find(([id]) => id !== e.pointerId)![1]
      const scale =
        Math.hypot(prev[0] - other[0], prev[1] - other[1]) /
        Math.max(2, Math.hypot(x - other[0], y - other[1]))
      this.zoomBy(clamp(scale, 0.6, 1.7))
      this.pan(dx / 2, dy / 2)
    } else if (!this.walking && (e.buttons === 2 || e.buttons === 4 || e.shiftKey)) this.pan(dx, dy)
    else if (this.walking) {
      this.yaw -= dx * 0.005
      this.pitch = clamp(this.pitch + dy * 0.0048, -1.4, 1.31)
    } else {
      this.autoFit = false
      this.yaw -= dx * 0.0054
      this.pitch = clamp(this.pitch + dy * 0.004, 0.08, 1.51)
    }
  }
  private cancel = (e: PointerEvent) => {
    this.fingers.delete(e.pointerId)
    if (!this.fingers.size) this.canvas.classList.remove('dragging')
  }
  private up = (e: PointerEvent) => {
    if (!this.fingers.has(e.pointerId)) return
    this.cancel(e)
    if (this.dragged || e.button !== 0 || this.fingers.size) return
    const x = e.clientX,
      y = e.clientY,
      t = performance.now()
    const dbl = t - this.lastTap.time < 360 && Math.hypot(x - this.lastTap.x, y - this.lastTap.y) < 15
    this.lastTap = { time: dbl ? 0 : t, x, y }
    this.events.click(x, y, dbl)
  }
  private wheel = (e: WheelEvent) => {
    e.preventDefault()
    if (!this.walking) this.zoomBy(Math.exp(clamp(e.deltaY * (e.ctrlKey ? 0.009 : 0.00155), -0.31, 0.31)))
  }
  private keyDown = (e: KeyboardEvent) => {
    if (
      e.ctrlKey ||
      e.metaKey ||
      e.altKey ||
      (e.target as HTMLElement)?.closest('input,select,textarea,dialog,[role=dialog]')
    )
      return
    if (
      [
        'KeyW',
        'KeyA',
        'KeyS',
        'KeyD',
        'KeyQ',
        'ShiftLeft',
        'ShiftRight',
        'Space',
        'ArrowUp',
        'ArrowDown',
        'ArrowLeft',
        'ArrowRight',
      ].includes(e.code)
    ) {
      if (!this.walking && (e.code === 'Space' || e.code.startsWith('Arrow'))) return
      if (e.code === 'Space') e.preventDefault()
      this.pressed.add(e.code)
    }
    if (this.walking && e.code === 'KeyE' && this.near && !e.repeat) this.events.enter(this.near)
  }
  private walkable(x: number, z: number) {
    return !!this.plan && onLand(this.plan, x, z)
  }
  private walk(dt: number, time: number) {
    const key = (c: string) => Number(this.pressed.has(c))
    const turn = key('ArrowLeft') - key('ArrowRight')
    this.yaw += turn * dt * 1.85
    const f = key('KeyW') + key('ArrowUp') - key('KeyS') - key('ArrowDown') - this.pointerAxis.y
    const side = key('KeyD') - key('KeyA') + this.pointerAxis.x
    const up = key('Space') - key('KeyQ')
    const speed =
      ((key('ShiftLeft') || key('ShiftRight') ? 8.5 : 3.95) * dt) / Math.max(1, Math.hypot(f, side))
    const c = Math.cos(this.yaw),
      s = Math.sin(this.yaw)
    const dx = (-f * s + side * c) * speed,
      dz = (-f * c - side * s) * speed
    const next = this.feet
    const nearSites: Site[] = []
    for (const site of this.plan.sites.values()) {
      if (Math.abs(site.x - next.x) < 9 && Math.abs(site.z - next.z) < 10) nearSites.push(site)
    }
    let floor = EYE
    for (const b of nearSites)
      if (Math.abs(next.x - b.x) < b.w / 2 + 0.12 && Math.abs(next.z - b.z) < b.d / 2 + 0.12)
        floor = Math.max(floor, b.height + 1.18)
    next.y = clamp(next.y + up * speed, floor, Math.max(this.plan.span, 48))
    const blocked = (x: number, z: number) =>
      !this.walkable(x, z) ||
      nearSites.some(
        (b) =>
          Math.abs(x - b.x) < b.w / 2 + 0.19 &&
          Math.abs(z - b.z) < b.d / 2 + 0.19 &&
          next.y < b.height + 1.05,
      )
    if (dx && !blocked(next.x + dx, next.z)) next.x += dx
    if (dz && !blocked(next.x, next.z + dz)) next.z += dz
    this.moving ||= !!(f || side || up || turn)
    let closest = 7
    let near: string | null = null
    for (const site of nearSites) {
      const vx = site.x - next.x,
        vz = site.z - next.z
      const len = Math.max(0.02, Math.hypot(vx, vz))
      const distance = site.use.landmark ? len - site.d / 2 : len
      if (next.y < site.height + 1 && distance < closest && (-vx * s - vz * c) / len > 0.72) {
        closest = distance
        near = site.file.path
      }
      const inset = -vz * site.front - site.d / 2
      // Use the direction of travel as well as the view. An angled approach still crosses the door.
      if (
        f > 0 &&
        dz * site.front < 0 &&
        Math.abs(vx) < 0.71 &&
        inset >= 0 &&
        inset < 0.4 &&
        next.y < 1.77 &&
        c * site.front > 0.24 &&
        time - this.lastGround > 420 &&
        !this.entering
      ) {
        this.lastGround = time
        this.events.enter(site.file.path)
      }
    }
    if (this.near !== near) {
      this.near = near
      this.events.target(near)
    }
    this.camera.position.copy(next)
    this.camera.rotation.set(-this.pitch, this.yaw, 0, 'YXZ')
  }

  update(dt: number, time: number) {
    const cam = this.camera
    const streetView = this.walking || !!this.entering
    cam.aspect = this.width / this.height
    this.moving = !!this.fingers.size
    let shift = 0,
      offset = 0
    if (this.entering) {
      const { start, site, origin, rotation, complete } = this.entering
      const t = this.reduced ? 1 : clamp((time - start) / (this.walking ? 380 : 690), 0, 1)
      const u = 1 - (1 - t) ** 3
      const standoff = this.walking ? 0 : Math.min(1, t / 0.77)
      const front = site.front * (site.d / 2 + 2.35)
      vec.set(site.x, 1.02, site.z + front)
      cam.position.lerpVectors(origin, vec, u)
      if (this.walking || standoff === 1) {
        const f = this.walking ? t : clamp((t - 0.77) / 0.23, 0, 1)
        if (this.walking) cam.position.copy(origin)
        // Stop at the glass. A camera inside a one-sided mesh would expose the street behind it.
        vec.set(site.x, Math.min(0.79, 0.17 + site.height * 0.24), site.z + site.front * (site.d / 2 + 0.32))
        cam.position.lerp(vec, f * f)
      }
      cam.rotation.set(0, site.front === 1 ? 0 : Math.PI, 0, 'YXZ')
      cam.quaternion.slerpQuaternions(rotation, cam.quaternion.clone(), u)
      cam.fov = this.walking ? walkFov(cam.aspect) : 20 + 49 * u
      this.moving = true
      if (t >= 1) {
        this.entering = undefined
        complete()
      }
    } else if (this.walking) {
      cam.fov = walkFov(cam.aspect)
      this.walk(dt, time)
    } else {
      const key = (code: string) => Number(this.pressed.has(code))
      const dx = key('KeyA') - key('KeyD'),
        dy = key('KeyW') - key('KeyS')
      if (dx || dy) this.pan(dx * dt * 400, dy * dt * 400)
      const ease = this.reduced ? 1 : 1 - Math.exp(-dt * 10)
      if (this.orientation) {
        const delta = this.orientation.yaw - this.yaw
        const az = Math.atan2(Math.sin(delta), Math.cos(delta))
        const tilt = this.orientation.pitch - this.pitch
        this.yaw += az * ease
        this.pitch += tilt * ease
        if (Math.abs(az) + Math.abs(tilt) < 0.0004) this.orientation = undefined
        this.moving = true
      }
      this.distance += (this.zoom - this.distance) * ease
      this.shift += (this.goalShift - this.shift) * ease
      this.center.lerp(this.aim, ease)
      // End the ease at the exact bookmarked pose. Subpixel drift can still
      // change a depth comparison long after the camera appears to stop.
      const epsilon = this.zoom * 1e-5
      if (Math.abs(this.distance - this.zoom) < epsilon) this.distance = this.zoom
      if (Math.abs(this.shift - this.goalShift) < 1e-5) this.shift = this.goalShift
      if (this.center.distanceToSquared(this.aim) < epsilon * epsilon) this.center.copy(this.aim)
      this.moving ||=
        this.distance !== this.zoom || this.shift !== this.goalShift || !this.center.equals(this.aim)
      cam.fov = 20
      cam.position.setFromSphericalCoords(this.distance, Math.PI / 2 - this.pitch, this.yaw).add(this.center)
      cam.lookAt(this.center)
      shift = this.shift
      offset = this.offset
    }
    // The portrait overview alone can be several thousand world units away.
    // Include the entire island even during a zoom, pan or flight into a doorway.
    const span = this.plan?.span ?? 0
    const view = this.plan
      ? Math.hypot(cam.position.x - this.plan.center.x, cam.position.y, cam.position.z - this.plan.center.z)
      : 0
    cam.far = Math.max(5300, view + span * 3 + 400)
    // A street-level near plane puts glass and masonry in the same depth
    // bucket in an overview. Advance it only through empty space above or
    // outside the city. Leave the water, foreground roofs and sky in view.
    const clearance = Math.max(
      cam.position.y - this.skyline,
      view - Math.hypot(span * Math.SQRT1_2, this.skyline),
    )
    cam.near = streetView
      ? 0.09
      : clamp(Math.min(this.distance / 10, cam.position.y / 4, clearance / 4), 0.09, 1500)
    cam.updateProjectionMatrix()
    cam.projectionMatrix.elements[8] = shift
    cam.projectionMatrix.elements[9] = offset
    cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert()
    cam.updateMatrixWorld()
  }
}
