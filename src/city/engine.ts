import * as T from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import type { Snapshot } from '../../shared/model.ts'
import { base } from '../../shared/model.ts'
import { Atlas, palette, PITCH } from './layout.ts'
import { silhouette } from './landmarks.ts'
import { directory, walkStart } from './roles.ts'
import { symbols } from './symbols.ts'
import type { Plan, Site } from './layout.ts'
import { building, GROUND } from './buildings.ts'
import { StreetSigns } from './lettering.ts'
import { StreetDetail } from './detail.ts'
import { outlook } from './floors.ts'
import { Batch, disposeTree } from './geometry.ts'
import { CameraRig, START_AZ } from './camera.ts'
import { construction } from './works.ts'
import { DEMOLITION_MS, landscape, recedingLand } from './scenery.ts'
import { masonry, waterfront, sky, WATER } from './sea.ts'
import { hills } from './hinterland.ts'
import { sailing } from './river.ts'
import { lamps } from './lamps.ts'
import { routes, trafficOverlay } from './transport.ts'
import type { Layers, Route } from './transport.ts'
import { MapPaint, type Overlay } from './overlay.ts'

export interface CityActions {
  select(path: string | null, focus?: boolean): void
  enter(path: string): void
  district(path: string): void
  walk(walk: boolean): void
  target(path: string | null): void
  error(message: string): void
}

type Tower = { site: Site; mesh: T.Mesh | null; box: T.Box3 }
type CityChunk = { sites: Site[]; mesh: T.Mesh }
type Tween = {
  mesh: T.Mesh
  t: number
  start: number
  end: number
  remove: boolean
  height: number
  effect?: ReturnType<typeof construction>
}
const THREE_ZERO = new T.Vector3()

export class Engine {
  rig: CameraRig
  plan!: Plan
  private renderer: T.WebGLRenderer
  private softwareRendering: boolean
  private world = new T.Scene()
  private day = { value: 0 }
  private sun = new T.DirectionalLight()
  private haze = new T.HemisphereLight()
  private ambient = new T.AmbientLight()
  private solid = masonry(this.day)
  private painted = new T.MeshBasicMaterial({ vertexColors: true, side: T.DoubleSide })
  private through = new T.MeshBasicMaterial({
    vertexColors: true,
    side: T.DoubleSide,
    transparent: true,
    depthTest: false,
    depthWrite: false,
    opacity: 0.96,
  })
  private ghost = new T.MeshLambertMaterial({
    vertexColors: true,
    transparent: true,
    opacity: 0.21,
    depthWrite: false,
  })
  private marker = new T.MeshBasicMaterial({
    vertexColors: true,
    transparent: true,
    depthTest: false,
    depthWrite: false,
    opacity: 0.92,
  })
  private water = waterfront(this.day)
  private hills = hills(this.day)
  private riverWidth = 30
  private lamps = lamps(this.day)
  private skybox = sky(this.day)
  private lastReflection = -1000
  private signs = new StreetSigns()
  private detail = new StreetDetail()
  private windowCamera = new T.PerspectiveCamera(65, 2, 0.075, 5300)
  private room?: { target: HTMLCanvasElement; path: string; floor: number; side: number }
  private blocks = new T.Group()
  private highlights = new T.Group()
  private endpoints = new T.Group()
  private projectMap?: () => void
  private caption?: DOMRect
  observeMap(callback?: () => void, caption?: DOMRect) {
    this.projectMap = callback
    this.caption = caption
    this.dirty = true
  }
  streetPath(from: string, to: string) {
    return this.routeList.find((r) => r.link.kind === 'call' && r.link.from === from && r.link.to === to)
      ?.points
  }
  private tint = new MapPaint()
  private hasGhost = false
  private overlay?: Overlay
  private towers = new Map<string, Tower>()
  private chunks = new Map<string, CityChunk>()
  private moves: Tween[] = []
  private atlas?: Atlas
  private routeList: Route[] = []
  private traffic?: ReturnType<typeof trafficOverlay>
  private scenery?: ReturnType<typeof landscape>
  private shore?: ReturnType<typeof recedingLand>
  private shoreTime = 0
  private session = ''
  private frame?: Snapshot
  private shadowUpdated = false
  private selected: string | null = null
  private hover: string | null = null
  private tracing: string | null = null
  private layers: Layers
  private events: CityActions
  private stage: HTMLCanvasElement
  private labelRoot: HTMLDivElement
  private tooltip: HTMLDivElement
  private areaLabels: { node: HTMLButtonElement; anchor: Site }[] = []
  private stops: { node: HTMLButtonElement; anchor: Site }[] = []
  private labels: { node: HTMLButtonElement; anchor: Site }[] = []
  private compass: HTMLElement
  private observer: ResizeObserver
  private id = 0
  private previous = 0
  private lastTransform = new T.Matrix4()
  private lastLens = new T.Matrix4()
  private zero = performance.now()
  private lod = -1
  private reduced = matchMedia('(prefers-reduced-motion: reduce)').matches
  private segment = new T.Raycaster()
  private paused = false
  private covered = false
  private lastDraw = 0
  private stopped = false
  private dirty = true
  private justEntered = false

  constructor(
    stage: HTMLCanvasElement,
    labelRoot: HTMLDivElement,
    tooltip: HTMLDivElement,
    compass: HTMLElement,
    events: CityActions,
    layers: Layers,
  ) {
    this.events = events
    this.stage = stage
    this.layers = layers
    this.labelRoot = labelRoot
    this.tooltip = tooltip
    this.compass = compass
    this.renderer = new T.WebGLRenderer({
      canvas: stage,
      antialias: true,
      alpha: false,
      powerPreference: 'high-performance',
    })
    // CPU rasterizers pay for every extra sample. Keep the same scene and
    // CSS layout, but avoid supersampling it on machines without a GPU.
    const gl = this.renderer.getContext()
    const info = gl.getExtension('WEBGL_debug_renderer_info')
    this.softwareRendering =
      !!info && /SwiftShader|llvmpipe|softpipe/i.test(gl.getParameter(info.UNMASKED_RENDERER_WEBGL))
    this.renderer.setClearColor('#162c3e')
    this.renderer.shadowMap.enabled = true
    this.renderer.shadowMap.type = T.PCFSoftShadowMap
    this.renderer.shadowMap.autoUpdate = false
    this.world.background = new T.Color('#2a4056')
    this.world.add(
      this.lamps.points,
      this.hills,
      this.signs.mesh,
      this.water.mesh,
      this.skybox,
      this.blocks,
      this.highlights,
      this.haze,
      this.ambient,
    )
    this.lighting()
    this.sun.castShadow = true
    this.sun.shadow.mapSize.setScalar(this.softwareRendering || stage.clientWidth < 780 ? 1024 : 2048)
    this.sun.shadow.bias = -0.00032
    this.sun.shadow.normalBias = 0.032
    this.world.add(this.sun, this.sun.target)
    this.rig = new CameraRig(stage, {
      move: (x, y) => this.pointer(x, y),
      click: (x, y, dbl) => {
        const hit = this.pick(x, y)
        if (this.rig.walking) {
          if (hit && (hit === this.rig.near || dbl)) events.enter(hit)
        } else if (dbl && hit) events.enter(hit)
        else events.select(hit, !!hit && !!this.plan.sites.get(hit)?.use.landmark)
      },
      enter: events.enter,
      target: events.target,
      walk: (walk) => {
        events.walk(walk)
        if (this.plan) this.redrawRoutes()
        this.dirty = true
      },
    })
    this.observer = new ResizeObserver(() => this.resize())
    this.observer.observe(stage)
    this.resize()
    stage.addEventListener('webglcontextlost', this.contextLost)
    this.id = requestAnimationFrame(this.tick)
  }

  private contextLost = (e: Event) => {
    e.preventDefault()
    this.events.error('显卡上下文已断开。请重新载入页面，或缩小仓库范围。')
  }

  private resize() {
    const width = this.stage.clientWidth,
      height = this.stage.clientHeight
    if (!width || !height) return
    this.renderer.setPixelRatio(
      this.softwareRendering
        ? Math.min(1, Math.sqrt(1_000_000 / width / height))
        : Math.min(Math.max(window.devicePixelRatio || 1, 1.35), Math.sqrt(4_560_000 / width / height), 2),
    )
    this.renderer.setSize(width, height, false)
    this.rig.resize(width, height)
    this.dirty = true
  }
  private pick(x: number, y: number) {
    if (!this.frame || x < 0 || y < 0) return null
    const point = new T.Vector2((x / this.rig.width) * 2 - 1, 1 - (y / this.rig.height) * 2)
    this.segment.setFromCamera(point, this.rig.camera)
    let closest = Infinity,
      path: string | null = null
    for (const [key, tower] of this.towers) {
      if (this.segment.ray.intersectBox(tower.box, THREE_ZERO)) {
        // A tower's bounding box contains a lot of air above the wings.
        // Only pick a landmark there if this ray hits its actual architecture.
        const landmark = tower.site.use.landmark && tower.mesh?.visible
        const distance = landmark
          ? (this.segment.intersectObject(tower.mesh!, false)[0]?.distance ?? Infinity) ** 2
          : this.segment.ray.origin.distanceToSquared(THREE_ZERO)
        if (distance < closest) {
          path = key
          closest = distance
        }
      }
    }
    return path
  }
  private pointer(x: number, y: number) {
    if (!this.frame) return
    const path = this.pick(x, y)
    if (path !== this.hover) {
      this.hover = path
      this.highlight()
      this.stage.classList.toggle('over', !!path)
    }
    const site = path && this.plan.sites.get(path)
    if (site && !this.rig.walking && !this.paused) {
      this.tooltip.textContent =
        (site.use.name === '办公楼' ? '' : site.use.name + ' · ') +
        base(site.file.path) +
        '  ·  ' +
        site.file.lines.toLocaleString() +
        ' 行' +
        (this.overlay?.notes?.get(site.file.path) ? ' · ' + this.overlay.notes.get(site.file.path) : '')
      this.tooltip.hidden = false
      this.tooltip.style.transform = `translate(${Math.max(10, Math.min(x + 14, this.rig.width - this.tooltip.offsetWidth - 12))}px,${Math.max(8, y - 42)}px)`
    } else this.tooltip.hidden = true
  }

  setFrame(session: string, snapshot: Snapshot, seconds: number, keepCamera = false) {
    if (snapshot === this.frame && session === this.session) return
    const first = session !== this.session
    const prev = this.frame
    this.frame = snapshot
    this.hasGhost = snapshot.files.some((f) => f.ghost)
    if (
      !first &&
      prev &&
      !prev.vacant?.length &&
      !snapshot.vacant?.length &&
      prev.links.length === snapshot.links.length &&
      prev.links.every(
        (l, i) =>
          l.kind === snapshot.links[i].kind &&
          l.from === snapshot.links[i].from &&
          l.to === snapshot.links[i].to,
      ) &&
      !directory(snapshot.files, snapshot.theme).places.some((p) => p.kind === 'hall') &&
      prev.files.length === snapshot.files.length &&
      prev.files.every(
        (f, i) =>
          f.path === snapshot.files[i].path &&
          f.ghost === snapshot.files[i].ghost &&
          f.hash === snapshot.files[i].hash &&
          f.parcel?.born === snapshot.files[i].parcel?.born &&
          f.parcel?.i === snapshot.files[i].parcel?.i &&
          f.parcel?.j === snapshot.files[i].parcel?.j &&
          f.parcel?.lot === snapshot.files[i].parcel?.lot &&
          f.entry === snapshot.files[i].entry,
      )
    )
      return
    this.detail.clear()
    if (first) {
      this.rig.setWalk(false)
      this.atlas = new Atlas(snapshot.files, snapshot.theme)
      this.session = session
      this.selected = this.tracing = null
      this.rig.autoFit = true
    }
    this.hover = null
    this.tooltip.hidden = true
    this.stage.classList.remove('over')
    const plan = this.atlas!.build(snapshot.files, seconds, snapshot.vacant)
    const lod = snapshot.files.length > 850 ? 2 : snapshot.files.length > 220 ? 1 : 0
    const resetBuildings = first || this.lod !== lod
    const rebuild = resetBuildings || this.plan?.signature !== plan.signature
    this.lod = lod
    if (rebuild) {
      if (this.scenery) disposeTree(this.scenery.group)
      this.scenery = landscape(plan, this.solid, lod)
      this.scenery.mobile.visible = this.layers.traffic
      this.world.add(this.scenery.group)
      const focus = new T.Vector3(plan.center.x, 0, plan.center.z)
      this.hills.position.set(focus.x, WATER, focus.z)
      this.riverWidth = sailing(plan.span, plan.sites.size >= 8).coast
      const radius = plan.span * 0.85 + 8
      this.sun.position.copy(focus).add(new T.Vector3(-radius * 1.76, radius * 0.93, radius * 0.64))
      this.sun.target.position.copy(focus)
      Object.assign(this.sun.shadow.camera, {
        left: -radius,
        right: radius,
        top: radius,
        bottom: -radius,
        near: 0.1,
        far: radius * 5,
      })
      this.sun.shadow.camera.updateProjectionMatrix()
      this.renderer.shadowMap.enabled = lod < 2
    }
    const now = performance.now()
    // Going back to the very beginning is a new establishing shot. Dismantling
    // a whole skyline over the first file would hide it for most of its frame.
    const restart = snapshot.index === 0 && !!prev && prev.index > 1
    const animate =
      !resetBuildings &&
      !restart &&
      !this.reduced &&
      !this.paused &&
      !keepCamera &&
      !prev?.files.some((f) => f.ghost)
    if (this.shore) disposeTree(this.shore.mesh)
    this.shore = animate && rebuild ? recedingLand(this.plan, plan, this.solid) : undefined
    if (this.shore) {
      this.shoreTime = now
      this.world.add(this.shore.mesh)
    }
    for (const tween of this.moves) {
      if (tween.effect) disposeTree(tween.effect.frame)
      if (tween.remove) disposeTree(tween.mesh)
      else tween.mesh.scale.y = 1
    }
    this.moves = []
    const track = (mesh: T.Mesh, site: Site, kind: 'add' | 'remove' | 'edit') => {
      const remove = kind === 'remove'
      const effect = this.moves.length < 24 ? construction(site, kind, this.painted) : undefined
      if (effect) this.world.add(effect.frame)
      this.moves.push({
        mesh,
        t: now,
        start: mesh.scale.y,
        end: remove ? 0.001 : 1,
        remove,
        height: site.height,
        effect,
      })
    }
    if (resetBuildings) {
      disposeTree(this.blocks)
      this.world.add(this.blocks)
      this.towers.clear()
      this.chunks.clear()
    }
    // Large maps group unchanged façades into small areas. Rebuild just the areas
    // that changed and leave active construction on individually animated meshes.
    const batches = new Map<string, Site[]>()
    const still = (site: Site) => {
      const key = Math.floor(site.block.i / 4) + ',' + Math.floor(site.block.j / 4)
      if (!batches.has(key)) batches.set(key, [])
      batches.get(key)!.push(site)
    }
    const createMesh = (site: Site) => {
      const mesh = new T.Mesh(building(site, lod), this.solid)
      mesh.position.set(site.x, GROUND, site.z)
      mesh.castShadow = true
      mesh.receiveShadow = true
      this.blocks.add(mesh)
      return mesh
    }
    const canAnimate = () => animate && (lod < 2 || this.moves.length < 36)
    for (const [path, t] of this.towers) {
      if (!plan.sites.has(path)) {
        if (canAnimate()) track(t.mesh ?? createMesh(t.site), t.site, 'remove')
        else if (t.mesh) disposeTree(t.mesh)
        this.towers.delete(path)
      }
    }
    for (const [path, site] of plan.sites) {
      const old = this.towers.get(path)
      if (
        old &&
        old.site.file.ghost === site.file.ghost &&
        old.site.file.hash === site.file.hash &&
        old.site.use.landmark === site.use.landmark &&
        old.site.clock === site.clock &&
        old.site.x === site.x &&
        old.site.z === site.z
      ) {
        if (lod === 2) {
          if (old.mesh) disposeTree(old.mesh)
          old.mesh = null
          if (!site.file.ghost) still(old.site)
        }
        continue
      }
      if (old?.mesh) disposeTree(old.mesh)
      const moving = canAnimate() && (!old || old.site.file.hash !== site.file.hash)
      const mesh = !site.file.ghost && (lod < 2 || moving) ? createMesh(site) : null
      if (mesh && moving) {
        mesh.scale.y = old ? old.site.height / site.height : 0.012
        track(mesh, site, old ? 'edit' : 'add')
      } else if (!mesh && !site.file.ghost) still(site)
      const box = new T.Box3(
        new T.Vector3(site.x - site.w / 2, 0, site.z - site.d / 2),
        new T.Vector3(site.x + site.w / 2, silhouette(site), site.z + site.d / 2),
      )
      this.towers.set(path, { site, mesh, box })
    }
    for (const [key, chunk] of this.chunks) {
      if (!batches.has(key)) {
        disposeTree(chunk.mesh)
        this.chunks.delete(key)
      }
    }
    for (const [key, sites] of batches) {
      const old = this.chunks.get(key)
      if (old && old.sites.length === sites.length && old.sites.every((s, i) => s === sites[i])) continue
      if (old) disposeTree(old.mesh)
      const pieces = sites.map((site) => building(site, lod).translate(site.x, GROUND, site.z))
      const mesh = new T.Mesh(mergeGeometries(pieces), this.solid)
      for (const geo of pieces) geo.dispose()
      this.blocks.add(mesh)
      this.chunks.set(key, { sites, mesh })
    }
    this.plan = plan
    this.lamps.place(plan, lod < 2, this.towers)
    this.routeList = routes(plan, snapshot.links)
    this.rig.setPlan(plan, keepCamera)
    if (first || (!keepCamera && restart && !this.rig.walking)) this.rig.reset(true)
    this.tint.draw(this.world, plan, this.overlay)
    this.shadowUpdated = false
    this.makeLabels()
    this.highlight()
    this.redrawRoutes()
    this.dirty = true
  }

  private lighting() {
    const daytime = !!this.layers.daylight
    this.day.value = daytime ? 1 : 0
    this.sun.color.set(daytime ? '#ffddb0' : '#ff9558')
    this.sun.intensity = daytime ? 2.55 : 1.16
    this.haze.color.set(daytime ? '#e2f2ff' : '#aecfee')
    this.haze.groundColor.set(daytime ? '#b8baec' : '#7389ac')
    this.haze.intensity = daytime ? 1.68 : 1.04
    this.ambient.color.set(daytime ? '#fff4eb' : '#b4c8f2')
    this.ambient.intensity = daytime ? 0.4 : 0.16
    this.world.fog = new T.Fog(daytime ? '#b1c5d4' : '#765f73', 120, 410)
    this.shadowUpdated = false
    this.lastReflection = -1000
    this.dirty = true
  }
  setLayers(layers: Layers) {
    if (layers === this.layers) return
    const relight = this.layers.daylight !== layers.daylight
    this.layers = layers
    if (relight) this.lighting()
    if (this.scenery) this.scenery.mobile.visible = layers.traffic
    if (this.plan) this.redrawRoutes()
    this.dirty = true
  }

  setSelection(path: string | null, tracing: string | null) {
    if (this.selected === path && this.tracing === tracing) return
    this.selected = path
    this.tracing = tracing
    if (!path && !this.overlay) this.rig.releasePanel()
    if (this.plan) {
      this.highlight()
      this.redrawRoutes()
    }
  }

  setOverlay(value?: Overlay) {
    if (this.overlay === value) return
    const redraw = !!(this.overlay?.route || value?.route)
    this.overlay = value
    if (!this.plan) return
    this.tint.draw(this.world, this.plan, value)
    this.makeStops()
    if (redraw) this.redrawRoutes()
    this.dirty = true
  }
  focusGroup(paths: string[]) {
    if (!this.plan) return
    this.rig.panelOverview('study', paths)
    this.dirty = true
  }
  private redrawRoutes() {
    if (this.traffic) disposeTree(this.traffic.group)
    const guided = this.overlay?.route
    const pair = this.overlay?.pair
    const xray =
      (!!pair || this.layers.all || !!this.tracing || !!guided?.length) && !this.rig.walking && !this.paused
    for (const obj of this.blocks.children) {
      if (obj instanceof T.Mesh) obj.material = xray ? this.ghost : this.solid
    }
    disposeTree(this.endpoints)
    if (pair && xray) {
      for (const path of pair) {
        const tower = this.towers.get(path)
        if (!tower) continue
        if (tower.mesh) tower.mesh.material = this.solid
        else {
          // On a large map this building is part of a merged, translucent chunk.
          const { site } = tower
          const mesh = new T.Mesh(building(site, 1), this.solid)
          mesh.position.set(site.x, GROUND, site.z)
          this.endpoints.add(mesh)
        }
      }
      if (this.endpoints.children.length) this.world.add(this.endpoints)
    }
    this.traffic = trafficOverlay(
      guided ? routes(this.plan, guided) : this.routeList,
      guided ? { ...this.layers, calls: true, metro: true, all: true } : this.layers,
      guided ? (this.overlay?.origin ?? null) : this.selected,
      guided ? null : this.tracing,
      xray ? this.through : this.painted,
      xray,
      this.plan,
      !!guided?.length,
    )
    this.world.add(this.traffic.group)
    this.dirty = true
  }

  private highlight() {
    disposeTree(this.highlights)
    const g = new Batch(),
      plot = new Batch()
    for (const path of new Set([this.selected, this.hover, this.tracing])) {
      const site = path && this.towers.get(path)?.site
      if (!site) continue
      const { x, z, w, d, height } = site
      const t = path === this.selected ? 0.136 : 0.072
      const color = path === this.tracing ? '#91ede1' : path === this.selected ? '#ffbd4e' : '#fff4ce'
      if (site.use.landmark) {
        for (const dir of [-1, 1])
          for (const sign of [-1, 1]) {
            const bx = site.block.x + dir * 5,
              bz = site.block.z + sign * 5
            plot.box(bx - dir * 0.78, GROUND + 0.067, bz, 1.6, 0.027, t, color)
            plot.box(bx, GROUND + 0.067, bz - sign * 0.78, t, 0.027, 1.6, color)
          }
        continue
      }
      for (const side of [-1, 1]) {
        const sx = x + side * (w / 2 + 0.121),
          sz = z + side * (d / 2 + 0.121)
        for (const y of [GROUND + 0.101, height + 0.36]) {
          g.box(x, y, sz, w + 0.31, t, t, color, false)
          g.box(sx, y, z, t, t, d + 0.31, color, false)
        }
        for (const dir of [-1, 1])
          g.box(sx, height / 2 + 0.24, z + dir * (d / 2 + 0.121), t, height + 0.29, t, color, false)
      }
    }
    if (g.length) {
      const wire = g.mesh(this.marker, false)
      wire.renderOrder = 10
      this.highlights.add(wire)
    }
    if (plot.length) this.highlights.add(plot.mesh(this.painted, false))
    this.world.add(this.highlights)
    this.dirty = true
  }

  private makeLabels() {
    this.labelRoot.replaceChildren()
    const used = new Set<string>()
    const landmarks = directory(this.frame!.files, this.frame!.theme).places.map(({ path, kind }) => {
      const anchor = this.plan.sites.get(path)!
      const node = document.createElement('button')
      node.type = 'button'
      node.className = 'district-pin place-pin ' + kind
      node.style.setProperty('--district', kind === 'hall' ? '#382412' : palette[anchor.style].dot)
      node.title = anchor.use.name + ' · ' + path
      node.setAttribute('aria-label', anchor.use.name)
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
      const icon = document.createElementNS(svg.namespaceURI, 'path')
      icon.setAttribute('d', symbols[kind])
      svg.setAttribute('viewBox', '0 0 20 20')
      svg.setAttribute('aria-hidden', 'true')
      svg.appendChild(icon)
      const label = document.createElement('span')
      label.textContent = anchor.use.name
      node.append(svg, label)
      this.labelRoot.appendChild(node)
      node.addEventListener('click', () => this.events.select(path, true))
      return { node, anchor }
    })
    const districts = this.plan.districts
      .slice(0, 25)
      .sort((a, b) => Number(a.style > 4) - Number(b.style > 4) || b.sites.length - a.sites.length)
      .map((district) => {
        const node = document.createElement('button')
        node.type = 'button'
        const dot = document.createElement('i')
        node.style.setProperty('--district', palette[district.style].dot)
        dot.textContent = String(district.sites.length)
        dot.setAttribute('aria-hidden', 'true')
        node.className = 'district-pin'
        const name = base(district.path)
        const text = name === '.' ? '根目录' : used.has(name) ? district.path : name
        node.setAttribute('aria-label', text)
        node.title = district.path + ' · ' + district.sites.length + ' 栋建筑'
        const label = document.createElement('span')
        label.textContent = text
        node.append(label, dot)
        node.addEventListener('click', () => this.events.district(district.path))
        this.labelRoot.appendChild(node)
        used.add(name)
        const score = (s: Site) =>
          Math.hypot(s.x - district.x, s.z - district.z) + Math.abs(district.top * 0.79 - s.height)
        const anchor = district.sites.reduce((best, s) => (score(s) < score(best) ? s : best))
        return { node, anchor }
      })
    this.labels = landmarks.concat(districts)
    this.makeStops()
  }
  private makeStops() {
    for (const { node } of this.areaLabels) node.remove()
    this.areaLabels = []
    for (const { path, label, count, badge } of this.overlay?.areas ?? []) {
      const anchor = this.plan.sites.get(path)
      if (!anchor) continue
      const node = document.createElement('button')
      node.type = 'button'
      node.hidden = true
      node.className = 'district-pin area-pin'
      node.title = label + ' · ' + (badge ?? count + ' 栋')
      node.style.setProperty('--district', this.overlay!.colors.get(path) ?? '#80d3c3')
      const text = document.createElement('span'),
        total = document.createElement('i')
      text.textContent = label
      total.textContent = badge ?? String(count)
      node.append(text, total)
      node.addEventListener('click', () => this.events.select(path, true))
      this.labelRoot.appendChild(node)
      this.areaLabels.push({ node, anchor })
    }
    for (const { node } of this.stops) node.remove()
    this.stops = []
    const route = this.overlay?.route
    if (!route?.length || this.overlay?.network) return
    const sequence = [route[0].from, ...route.map((h) => h.to)]
    for (const [i, path] of sequence.entries()) {
      const anchor = this.plan.sites.get(path)
      if (!anchor) continue
      const node = document.createElement('button')
      node.type = 'button'
      node.className = 'stop-pin'
      node.hidden = true
      node.title = `第 ${i + 1} 站 · ${path}`
      node.textContent = String(i + 1)
      node.setAttribute('aria-label', node.title)
      node.style.setProperty('--stop', this.overlay!.colors.get(path) ?? '#ffbd56')
      node.addEventListener('click', () => this.locate(path))
      this.labelRoot.appendChild(node)
      this.stops.push({ node, anchor })
    }
  }
  private positionStops() {
    const { camera, width: w, height: h } = this.rig
    const v = new T.Vector3()
    const taken: { x: number; y: number }[] = []
    for (const { node, anchor } of this.stops) {
      v.set(anchor.x, silhouette(anchor) + 0.4, anchor.z).project(camera)
      const x = Math.round(((v.x + 1) * w) / 2),
        roof = Math.round(((1 - v.y) * h) / 2)
      let y = roof - 22
      while (taken.some((t) => Math.abs(x - t.x) < 30 && Math.abs(y - t.y) < 30)) y -= 31
      node.hidden =
        this.justEntered || this.rig.walking || v.z < -1 || v.z > 1 || x < 12 || x > w - 12 || y < 50 || y > h
      if (node.hidden) continue
      node.style.setProperty('--stem', Math.max(0, roof - y - 11) + 'px')
      node.style.transform = `translate(${x}px,${y}px) translate(-50%,-50%)`
      taken.push({ x, y })
    }
  }
  private positionLabels() {
    if (this.stops.length) this.positionStops()
    const { camera, width: w, height: h } = this.rig
    const boards: { x: number; y: number; radius: number }[] = []
    const civic = !!this.labels[0]?.node.classList.contains('place-pin')
    const limit = w < 620 ? 3 : w < 950 ? 4 : civic ? (w < 1260 ? 6 : 8) : 5
    const short = w > h && h <= 530
    const v = new T.Vector3()
    for (const { node, anchor } of this.areaLabels.length
      ? [...this.areaLabels, ...this.labels]
      : this.labels) {
      const area = node.classList.contains('area-pin')
      const place = node.classList.contains('place-pin')
      const overview = this.rig.autoFit && civic
      let hide =
        !this.layers.labels ||
        (this.overlay?.labels === false && !area) ||
        this.rig.walking ||
        this.justEntered ||
        boards.length >= limit ||
        (overview && !place && boards.length > 0) ||
        (!!this.selected && !this.rig.autoFit && !this.caption)
      if (!hide) {
        v.set(anchor.x, place || area ? silhouette(anchor) + 0.57 : anchor.height + 0.9, anchor.z).project(
          camera,
        )
        const x = ((v.x + 1) * w) / 2,
          y = ((1 - v.y) * h) / 2 - (w < 720 ? 15 : 31)
        const radius = place
          ? w < 720
            ? 41
            : 52
          : Math.min(w < 720 ? 77 : 105, 20 + node.textContent!.length * (w < 720 ? 3.6 : 4.25))
        hide =
          v.z > 1 ||
          x < radius + 13 ||
          x > w - radius - 13 ||
          y < (short ? 74 : !this.caption && w <= 820 && h > 530 ? 120 : w < 720 ? 85 : 103) ||
          y > h - (short ? 86 : w < 720 ? 184 : 153) ||
          (!!this.caption &&
            x - radius < this.caption.right + 5 &&
            y - 35 < this.caption.bottom + 8 &&
            y > this.caption.top - 8) ||
          boards.some((b) => Math.abs(x - b.x) < b.radius + radius + 12 && Math.abs(y - b.y) < 66) ||
          (area &&
            !this.caption &&
            (this.rig.bottomPanel
              ? y > h * 0.57 - 184
              : x + radius > w - Math.min(410, Math.max(335, w * 0.3)))) ||
          (!!this.selected && w >= 800 && x > w - 415)
        if (!hide) {
          boards.push({ x, y, radius })
          const next = `translate(${Math.round(x)}px,${Math.round(y)}px) translate(-50%,-100%)`
          if (node.style.transform !== next) node.style.transform = next
        }
      }
      if (node.hidden !== hide) node.hidden = hide
    }
  }
  locate(path: string, tour = false) {
    const t = this.plan?.sites.get(path)
    if (!t) return
    if (t.use.landmark && !tour) {
      this.rig.faceLandmark(t)
      this.dirty = true
      return
    }
    this.rig.faceFile(t, tour)
    this.dirty = true
  }
  focusDistrict(name: string) {
    const district = this.plan?.districts.find((d) => d.path === name)
    if (!district) return
    const spread = Math.max(...district.sites.map((s) => Math.hypot(s.x - district.x, s.z - district.z)))
    this.rig.focus(district, Math.min(6, district.top * 0.48), Math.max(45, spread * 6 + PITCH), true)
    this.dirty = true
  }
  beginWalk(path?: string | null) {
    if (!path && this.rig.autoFit && this.frame) path = walkStart(this.frame)
    this.rig.setWalk(true, path ? this.plan?.sites.get(path) : undefined)
  }
  setCovered(covered: boolean) {
    this.covered = covered
    if (!covered) this.dirty = true
  }
  enter(path: string, complete: () => void) {
    const site = this.plan?.sites.get(path)
    if (!site || this.justEntered) return
    this.justEntered = true
    this.tooltip.hidden = true
    this.rig.enter(site, () => {
      this.beginReading()
      complete()
    })
  }
  // File mode has no door animation. Still use the same interior so a
  // history jump back to a 3D frame immediately brings the window to life.
  beginReading() {
    this.justEntered = true
    this.tooltip.hidden = true
    this.tint.group.visible = false
    this.endpoints.visible = false
    this.paused = true
    this.highlights.visible = false
    if (this.traffic) this.traffic.group.visible = false
    for (const obj of this.blocks.children) if (obj instanceof T.Mesh) obj.material = this.solid
  }
  showWindow(target: HTMLCanvasElement, path: string, floor: number, side: number) {
    this.room = { target, path, floor, side }
    this.lastReflection = -1000
    this.dirty = true
  }
  exit() {
    this.tint.group.visible = true
    this.endpoints.visible = true
    const wasInside = this.paused
    this.room = undefined
    this.paused = false
    if (wasInside) {
      this.highlights.visible = true
      this.redrawRoutes()
      this.lastReflection = -1000
    }
    this.justEntered = false
    this.dirty = true
    this.rig.cancelEntry()
    this.rig.clearKeys()
  }

  private tick = (time: number) => {
    if (this.stopped) return
    this.id = requestAnimationFrame(this.tick)
    if (document.hidden || !this.plan || (this.covered && !this.dirty)) return
    if (this.paused) {
      const interval = this.softwareRendering ? 200 : 75
      if (this.room && (this.dirty || (!this.reduced && time - this.previous >= interval)))
        this.renderWindow(time)
      return
    }
    const elapsed = time - this.previous
    if (
      !this.dirty &&
      !this.rig.moving &&
      !this.moves.length &&
      !this.justEntered &&
      !this.rig.walking &&
      elapsed < (this.reduced ? 56 : 31)
    )
      return
    const dt = Math.min(0.064, elapsed / 1000)
    this.previous = time
    this.rig.update(dt, time)
    if (this.hover && this.rig.moving) this.pointer(-1, -1)
    if (this.shore && !this.shore.update(time - this.shoreTime)) {
      disposeTree(this.shore.mesh)
      this.shore = undefined
    }
    const { camera } = this.rig
    const changed =
      this.dirty ||
      !this.lastTransform.equals(camera.matrixWorld) ||
      !this.lastLens.equals(camera.projectionMatrix)
    // Keep handling navigation on every tick. Only throttle decorative
    // motion when the camera is still and the CPU is doing the rasterizing.
    if (
      !changed &&
      !this.moves.length &&
      !this.shore &&
      (this.reduced || (this.softwareRendering && time - this.lastDraw < 200))
    )
      return
    this.lastDraw = time
    const running = this.reduced ? 0 : (time - this.zero) / 1000
    this.water.mesh.material.uniforms.time.value = running
    this.skybox.position.copy(this.rig.camera.position)
    if (this.layers.traffic) this.scenery?.animate(running)
    this.traffic?.animate(running)
    if (changed) {
      this.lastTransform.copy(camera.matrixWorld)
      this.lastLens.copy(camera.projectionMatrix)
      this.positionLabels()
      this.projectMap?.()
      this.compass.style.transform = `rotate(${-this.rig.yaw + START_AZ}rad)`
    }
    if (this.moves.length) {
      this.moves = this.moves.filter((t) => {
        const p = T.MathUtils.clamp((time - t.t) / (t.remove ? DEMOLITION_MS : 580), 0, 1)
        t.mesh.scale.y = T.MathUtils.lerp(t.start, t.end, p * p * (3 - 2 * p))
        t.effect?.animate(p, t.height * t.mesh.scale.y)
        if (p === 1 && t.effect) disposeTree(t.effect.frame)
        if (p === 1 && t.remove) disposeTree(t.mesh)
        return p < 1
      })
      this.lamps.sync()
      this.shadowUpdated = false
    }
    if (!this.shadowUpdated) {
      this.renderer.shadowMap.needsUpdate = true
      this.shadowUpdated = true
    }
    this.renderView(camera, time, changed)

    this.dirty = false
  }
  private renderWindow(time: number) {
    const { target, path, floor, side } = this.room!
    const s = this.plan.sites.get(path)
    if (!s || !target.clientWidth || !target.clientHeight) {
      this.previous = time
      this.dirty = false
      return
    }
    const rig = this.windowCamera,
      renderer = this.renderer
    const state = outlook(s, floor, side)
    rig.position.set(state.x, state.y, state.z)
    rig.rotation.set(-state.pitch, state.azimuth + Math.PI, 0, 'YXZ')
    const ratio = Math.min(
      renderer.getPixelRatio(),
      this.stage.width / target.clientWidth,
      this.stage.height / target.clientHeight,
    )
    const width = Math.floor(target.clientWidth * ratio),
      height = Math.floor(target.clientHeight * ratio)
    if (target.width !== width || target.height !== height) {
      target.width = width
      target.height = height
    }
    rig.aspect = width / height
    rig.updateProjectionMatrix()
    rig.updateMatrixWorld()
    const seconds = this.reduced ? 0 : (time - this.zero) / 1000
    this.water.mesh.material.uniforms.time.value = seconds
    this.skybox.position.copy(rig.position)
    if (this.layers.traffic) this.scenery?.animate(seconds)
    if (this.traffic) this.traffic.group.visible = false
    const w = width / renderer.getPixelRatio(),
      h = height / renderer.getPixelRatio()
    renderer.setViewport(0, 0, w, h)
    renderer.setScissor(0, 0, w, h)
    renderer.setScissorTest(true)
    try {
      if (!this.shadowUpdated) {
        renderer.shadowMap.needsUpdate = true
        this.shadowUpdated = true
      }
      this.renderView(rig, time, this.dirty)
      target
        .getContext('2d', { alpha: false })
        ?.drawImage(this.stage, 0, this.stage.height - height, width, height, 0, 0, width, height)
    } finally {
      renderer.setScissorTest(false)
      renderer.setViewport(0, 0, this.rig.width, this.rig.height)
    }
    this.dirty = false
    this.previous = time
  }

  private renderView(camera: T.PerspectiveCamera, time: number, changed: boolean) {
    const active =
      this.paused ||
      this.rig.walking ||
      (!this.layers.all &&
        !this.tracing &&
        !this.overlay?.route?.length &&
        !this.overlay?.pair &&
        !this.hasGhost)
    this.detail.update(
      this.world,
      camera.position,
      active && !this.moves.length,
      this.plan,
      this.lod,
      this.solid,
      this.towers,
      this.chunks,
    )
    this.signs.update(this.plan, camera, active && !this.moves.length)
    const span = Math.max(28, this.plan.span)
    const focus = this.plan.center
    const distance =
      this.rig.walking || this.paused ? 0 : camera.position.distanceTo(THREE_ZERO.set(focus.x, 0, focus.z))
    this.hills.scale.setScalar(Math.max(this.riverWidth, distance * 0.318))
    this.hills.material.uniforms.overview.value = T.MathUtils.smoothstep(distance / span, 0.48, 1.16)
    const fog = this.world.fog as T.Fog
    fog.near = distance + span * (distance ? 0.22 : 0.17)
    fog.far = distance + span * 1.72
    this.lamps.points.visible = !this.day.value && !this.layers.all && !this.tracing
    this.lamps.material.uniforms.pixelHeight.value =
      this.paused && this.room ? this.room.target.height : this.stage.height
    const reflective = this.lod < 2 && !this.layers.all && !this.tracing
    if (changed || this.moves.length || time - this.lastReflection > 420 || !this.shadowUpdated) {
      this.water.reflect(this.renderer, this.world, camera, this.skybox, !!reflective)
      this.lastReflection = time
    }
    this.renderer.render(this.world, camera)
  }
  dispose() {
    this.stopped = true
    cancelAnimationFrame(this.id)
    this.observer.disconnect()
    this.rig.dispose()
    this.stage.removeEventListener('webglcontextlost', this.contextLost)
    this.labelRoot.replaceChildren()
    this.detail.clear()
    this.tint.dispose()
    disposeTree(this.world)
    this.signs.dispose()
    this.sun.shadow.dispose()
    this.solid.dispose()
    this.painted.dispose()
    this.ghost.dispose()
    this.through.dispose()
    this.marker.dispose()
    this.hills.material.dispose()
    this.lamps.material.dispose()
    this.water.dispose()
    this.skybox.material.dispose()
    this.renderer.dispose()
  }
}
