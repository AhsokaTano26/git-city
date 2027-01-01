import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Atlas, HALF, groundHeight, dist2, onLand, random } from '../src/city/layout.ts'
import { overview, routes } from '../src/city/transport.ts'
import { firstLine, floorAt, outlook } from '../src/city/floors.ts'
import { building, elevation, GROUND } from '../src/city/buildings.ts'
import { lamps } from '../src/city/lamps.ts'
import { MeshBasicMaterial, Mesh, Scene, Vector3 } from 'three'
import { StreetDetail } from '../src/city/detail.ts'
import { DEMOLITION_MS, recedingLand } from '../src/city/scenery.ts'
import { WATER } from '../src/city/sea.ts'
import { sailing } from '../src/city/river.ts'
import type { SourceFile } from '../shared/model.ts'

const files = (count: number, dirs = 5) =>
  Array.from(
    { length: count },
    (_, i): SourceFile => ({
      path: `folder-${i % dirs}/subdir/file-${i}.js`,
      lines: (i * 89) % 2048,
      language: 'JavaScript',
      hash: String(i),
    }),
  )

test('empty commits are navigable, then files can appear and disappear again', () => {
  const atlas = new Atlas([])
  assert.equal(atlas.build([]).sites.size, 0)
  assert.equal(atlas.build([]).blocks.size, 1)
  assert.equal(atlas.build(files(13)).sites.size, 13)
  assert.equal(atlas.build([]).districts.length, 0)
})

test('each source has a unique site, fixed across rewinds and height changes', () => {
  for (const n of [1, 2, 3, 4, 5, 7, 9, 24, 25, 26, 48, 89, 120, 249, 1007, 4000]) {
    const collection = files(n, n < 100 ? 7 : 36)
    const atlas = new Atlas(collection)
    for (const variant of [
      collection,
      collection
        .slice(2)
        .reverse()
        .map((f) => ({ ...f, lines: f.lines + 1 })),
      files(12, 9),
      [],
    ]) {
      const plan = atlas.build(variant)
      const sites = [...plan.sites.values()]
      assert.equal(sites.length, variant.length)
      assert.equal(new Set(sites.map((s) => s.x + ':' + s.z)).size, variant.length)
      assert.ok(sites.every((s) => !s.block.park && s.height > 0))
      assert.equal(
        plan.districts.reduce((n, d) => n + d.sites.length, 0),
        sites.length,
      )
      assert.ok(plan.span > 0)
    }
    const prev = atlas.build(collection)
    const next = atlas.build(collection.map((f) => ({ ...f, lines: f.lines + 5 })))
    for (const [path, s] of prev.sites) {
      const after = next.sites.get(path)!
      assert.equal(dist2(s, after), 0)
      assert.ok(s.height < after.height)
    }
    if (n >= 25) assert.ok([...prev.blocks.values()].some((b) => b.park))
  }
  for (const n of [0, 10, 1599, 1600, 1601, 150000]) assert.ok(groundHeight(n) < groundHeight(n + 1))
})

test('routed links go to the actual front doors and stay within connected street blocks', () => {
  const list = files(83, 9)
  const plan = new Atlas(list).build(list.filter((_, i) => i % 4 !== 1))
  const paths = [...plan.sites.keys()]
  const links = paths.map((from, i) => ({
    from,
    to: paths[(i + 13) % paths.length],
    kind: 'call' as const,
    names: ['fn'],
  }))
  const all = routes(plan, links)
  assert.equal(all.length, links.length)
  for (const { link, points } of all) {
    assert.equal(points[0].x, plan.sites.get(link.from)!.x)
    assert.equal(points.at(-1)!.x, plan.sites.get(link.to)!.x)
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1],
        b = points[i]
      assert.ok(Math.abs(a.x - b.x) < 1e-6 || Math.abs(a.z - b.z) < 1e-6)
      const x = (a.x + b.x) / 2,
        z = (a.z + b.z) / 2
      assert.ok(
        [...plan.blocks.values()].some(
          (c) => Math.abs(c.x - x) < HALF + 1e-5 && Math.abs(c.z - z) < HALF + 1e-5,
        ),
      )
    }
  }
})

test('routes from interleaved streets keep link order and the same paths in either query order', () => {
  const list = files(1008, 45)
  const plan = new Atlas(list).build(list)
  const links = list.flatMap((item, i) =>
    [17, 149, 513].map((step) => ({
      from: item.path,
      to: list[(i + step) % list.length].path,
      kind: step === 17 ? ('import' as const) : ('call' as const),
      names: ['x'],
    })),
  )
  const forward = routes(plan, links)
  const reversed = routes(plan, [...links].reverse()).reverse()
  assert.equal(forward.length, links.length)
  for (const [i, route] of forward.entries()) {
    assert.equal(route.link, links[i])
    assert.deepEqual(route.points, reversed[i].points)
  }
  const removed = { ...links[0], to: 'retired.js' }
  assert.deepEqual(routes(plan, [links[2], removed, links[0]]), [forward[2], forward[0]])
  assert.deepEqual(routes(plan, []), [])
})

test('metro overview only uses real imports and keeps distinct pairs of districts', () => {
  const list = files(83, 9)
  const plan = new Atlas(list).build(list)
  const links = list.map((item, i) => ({
    from: item.path,
    to: list[(i + 5) % list.length].path,
    kind: i % 4 ? ('import' as const) : ('call' as const),
    names: ['test'],
  }))
  const all = routes(plan, links)
  const top = overview(all, 'import', 5, plan)
  assert.equal(top.length, 5)
  assert.ok(top.every((route) => all.includes(route) && route.link.kind === 'import'))
  const pairs = top.map(({ link }) => [link.from.split('/')[0], link.to.split('/')[0]].sort().join('|'))
  assert.equal(new Set(pairs).size, top.length)
  assert.deepEqual(overview(all, 'import', 5, plan), top)
  assert.deepEqual(overview([], 'import', 5, plan), [])
})

test('receding coast supports the old buildings until demolition finishes', () => {
  const data = files(42)
  const atlas = new Atlas(data)
  const town = atlas.build(data),
    island = atlas.build(data.slice(0, 1))
  const material = new MeshBasicMaterial()
  const ground = recedingLand(town, island, material)!
  assert.ok(ground)
  assert.equal(recedingLand(island, town, material), undefined)
  assert.equal(recedingLand(town, town, material), undefined)
  for (const time of [0, 200, DEMOLITION_MS]) {
    assert.equal(ground.update(time), true)
    assert.ok(Math.abs(ground.mesh.position.y) < 1e-7)
  }
  assert.equal(ground.update(DEMOLITION_MS + 100), true)
  assert.ok(ground.mesh.position.y < 0)
  assert.equal(ground.update(DEMOLITION_MS + 250), false)
  ground.mesh.geometry.computeBoundingBox()
  assert.ok(ground.mesh.position.y + ground.mesh.geometry.boundingBox!.max.y < WATER)
  ground.mesh.geometry.dispose()
  material.dispose()
})

test('renderable geometry and working bounds for all three levels of detail', () => {
  const data = files(27)
  const plan = new Atlas(data).build(data)
  for (const lod of [0, 1, 2])
    for (const site of plan.sites.values()) {
      const geometry = building(site, lod)
      geometry.computeBoundingBox()
      const box = geometry.boundingBox!
      assert.ok(box.max.y >= site.height - 0.1)
      assert.ok(box.max.x < 2.65 && box.min.x > -2.65)
      assert.ok(Number.isFinite(box.min.y))
      geometry.dispose()
    }
})

test('switching street detail preserves the same lit windows, colours and intensities', () => {
  const data = files(12)
  const plan = new Atlas(data).build(data)
  let total = 0
  for (const site of plan.sites.values()) {
    const panes = (level: number) => {
      const geo = building(site, level)
      const p = geo.getAttribute('position'),
        e = geo.getAttribute('incandescence'),
        c = geo.getAttribute('color')
      const lights = []
      const triangles = geo.getIndex()!
      for (let k = 0; k < triangles.count; k += 3) {
        // Capture the triangle with the pane's bright lower edge and dimmer header.
        const i = triangles.getX(k),
          j = triangles.getX(k + 1),
          top = triangles.getX(k + 2)
        if (p.getY(i) < 1.2 || p.getY(i) !== p.getY(j) || !(e.getX(i) > e.getX(top) && e.getX(top) > 0))
          continue
        lights.push([
          p.getX(i),
          p.getY(i),
          p.getZ(i),
          e.getX(i),
          e.getX(top),
          c.getX(i),
          c.getY(i),
          c.getZ(i),
        ])
      }
      geo.dispose()
      return lights
    }
    const far = panes(1)
    total += far.length
    assert.deepEqual(panes(0), far, site.file.path)
  }
  assert.ok(total > 100)
})

test('construction only moves the glows attached to that building', () => {
  const data = files(3)
  const plan = new Atlas(data).build(data)
  const lights = lamps({ value: 0 })
  const mesh = new Mesh(undefined, new MeshBasicMaterial())
  const towers = new Map([[data[1].path, { mesh }]])
  const heights = () => {
    const p = lights.points.geometry.getAttribute('position')
    return Array.from({ length: p.count }, (_, i) => p.getY(i))
  }
  lights.place(plan, true, towers)
  const full = heights()
  mesh.scale.y = 0.5
  lights.place(plan, true, towers)
  const during = heights()
  assert.equal(during.length, full.length)
  const changed = during.filter((y, i) => y !== full[i])
  assert.equal(changed.length, 2, 'only the two shopfront lamps follow the tween')
  for (const [i, y] of during.entries())
    if (y !== full[i]) assert.ok(Math.abs(y - (full[i] + GROUND) / 2) < 1e-6)
  mesh.scale.y = 1
  lights.sync()
  assert.deepEqual(heights(), full)
  mesh.geometry.dispose()
  mesh.material.dispose()
  lights.points.geometry.dispose()
  lights.material.dispose()
})

test('sparse revisions keep the quay connected, every over-water route needs a real bridge', () => {
  const rng = random(54512)
  let sawCanal = false
  for (const count of [39, 89, 180, 317]) {
    const main = files(count, 9)
    const atlas = new Atlas(main)
    for (let i = 0; i < 27; i++) {
      const rate = i === 0 ? 1 : 0.018 + rng() ** 2 * 0.43
      const data = main.filter(() => rng() < rate)
      if (i % 3 === 2) data.push(...files(i, 4).map((f) => ({ ...f, path: 'historic/' + f.path })))
      const plan = atlas.build(data)
      for (const b of plan.blocks.values()) {
        if (!b.canal) continue
        sawCanal = true
        assert.equal(onLand(plan, b.x, b.z), false)
        assert.equal(onLand(plan, b.x - HALF, b.z), !!b.crossing)
      }
      const all = routes(
        plan,
        data.map(({ path }, j) => ({
          from: path,
          to: data[(j + Math.ceil(data.length * 0.48)) % data.length].path,
          kind: 'import',
          names: ['file'],
        })),
      )
      assert.equal(all.length, data.length)
      for (const { points } of all)
        for (let j = 1; j < points.length; j++) {
          const a = points[j - 1],
            b = points[j]
          assert.ok(
            Math.abs(a.x - b.x) < 1e-6 || Math.abs(a.z - b.z) < 1e-6,
            'A road cannot jump to a disconnected corner',
          )
          for (let k = 0; k <= 8; k++) {
            const x = a.x + ((b.x - a.x) * k) / 8,
              z = a.z + ((b.z - a.z) * k) / 8
            if (!onLand(plan, x, z)) assert.fail(JSON.stringify({ count, i, x, z, a, b }))
          }
        }
    }
  }
  assert.ok(sawCanal)
})

test('source lines map to the storeys of the actual facade, including uneven and very small files', () => {
  const sizes = [0, 1, 2, 5, 8, 19, 25, 65, 136, 165, 257, 324, 1292, 2301, 28764, 527693]
  const data = files(sizes.length).map((f, i) => ({ ...f, lines: sizes[i] }))
  const plan = new Atlas(data).build(data)
  for (const site of plan.sites.values()) {
    const { lines } = site.file
    const floors = Math.max(1, Math.min(lines, elevation(site).floors))
    assert.equal(floorAt(1, lines, floors), 1)
    assert.equal(firstLine(1, lines, floors), 1)
    let previous = 0
    for (let level = 1; level <= floors; level++) {
      const begin = firstLine(level, lines, floors)
      const end = firstLine(level + 1, lines, floors) - 1
      const { y } = outlook(site, level, 0)
      assert.ok(y > previous && y < site.height + 0.12)
      assert.equal(floorAt(begin, lines, floors), level)
      assert.equal(floorAt(end, lines, floors), level)
      assert.equal(new Set([0, 1, 2, 3].map((s) => outlook(site, level, s).azimuth)).size, 4)
      previous = y
    }
    assert.equal(firstLine(floors + 1, lines, floors), lines + 1)
  }
})

test('ferries clear the islands and point forward around the bends', () => {
  for (const span of [14.2, 28.4, 42.6, 85.2, 142, 284, 512]) {
    const course = sailing(span, span >= 28)
    for (let t = 0; t <= 1564; t += 1.254) {
      const a = course.at(0, t),
        b = course.at(0, t + 0.01)
      const dx = b.x - a.x,
        dz = b.z - a.z
      const heading = (-Math.cos(a.yaw) * dx + Math.sin(a.yaw) * dz) / Math.hypot(dx, dz)
      assert.ok(heading > 0.99999)
      assert.ok(Math.max(Math.abs(a.x), Math.abs(a.z)) > span / 2 + 1.23)
      assert.ok(Math.hypot(a.x, a.z) < course.coast * 0.78)
    }
  }
})

test('entering and leaving the detailed street restores the original map without leaking duplicate buildings', () => {
  const world = new Scene()
  const detail = new StreetDetail()
  const mat = new MeshBasicMaterial()
  const data = files(900)
  const plan = new Atlas(data).build(data)
  const near = plan.sites.get(data[0].path)!
  const far = [...plan.sites.values()].find((s) => dist2(s, near) > 10000)!
  const vector = new Vector3(near.x, 1.16, near.z)
  for (const level of [1, 2]) {
    const a = new Mesh(building(near, level), mat)
    const b = new Mesh(building(far, level), mat)
    const towers =
      level === 1
        ? new Map([
            ['a', { site: near, mesh: a }],
            ['b', { site: far, mesh: b }],
          ])
        : new Map()
    const chunks =
      level === 2
        ? new Map([
            ['a', { sites: [near], mesh: a }],
            ['b', { sites: [far], mesh: b }],
          ])
        : new Map()
    const render = () => detail.update(world, vector, true, plan, level, mat, towers, chunks)
    render()
    assert.equal(a.visible, false)
    assert.equal(b.visible, true)
    const close = detail.group.children.at(-1) as Mesh
    assert.ok(close.geometry.index!.count > a.geometry.index!.count)
    render()
    assert.equal(detail.group.children.at(-1), close)
    let disposed = false
    close.geometry.addEventListener('dispose', () => (disposed = true))
    vector.y = 100
    render()
    assert.equal(disposed, true)
    assert.equal(world.children.length, 0)
    assert.equal(a.visible, true)
    vector.y = 1.16
    render()
    detail.clear()
    assert.equal(a.visible, true)
    assert.equal(world.children.length, 0)
    a.geometry.dispose()
    b.geometry.dispose()
  }
  mat.dispose()
})
