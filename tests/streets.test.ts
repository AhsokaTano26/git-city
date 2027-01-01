import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Mesh, MeshBasicMaterial } from 'three'
import type { SourceFile } from '../shared/model.ts'
import { Atlas, dist2, groundHeight, onLand, PITCH, type Point } from '../src/city/layout.ts'
import { architecture } from '../src/city/architecture.ts'
import { landing } from '../src/city/landing.ts'
import { approach, entrance, streetsOf } from '../src/city/streets.ts'
import { streetGuide, turnBy } from '../src/city/walking.ts'
import { routes } from '../src/city/transport.ts'
import { landscape } from '../src/city/scenery.ts'
import { disposeTree } from '../src/city/geometry.ts'
import { City } from '../server/city.ts'
import { demoProject, demoStart } from '../server/demo.ts'

const make = (path: string, lines = 135): SourceFile => ({ path, lines, hash: path, language: 'Go' })
const serviceFiles = [
  'cmd/app/main.go',
  'app/gateway/server.go',
  'app/clinic/server.go',
  'app/sheet/server.go',
  'app/gateway/client/rpc.go',
  'app/clinic/handlers/start.go',
  'app/sheet/repository/data.go',
].map((path) => make(path))
const demo = async () => {
  const city = await City.open(await demoProject())
  const frame = await city.frame(city.revision.commits.findIndex((c) => c.id === demoStart))
  return new Atlas(frame.files).build(frame.files)
}

test('the station, city hall and canal arch share contiguous avenues on the real street graph', () => {
  const files = [
    ...serviceFiles,
    ...Array.from({ length: 130 }, (_, i) => make('lib/sub' + (i % 7) + '/file' + i + '.go')),
  ]
  const plan = new Atlas(files).build(files)
  const hall = plan.sites.get(serviceFiles[0].path)!
  const station = plan.sites.get(serviceFiles[1].path)!
  assert.equal(station.use.landmark, 'station')
  assert.equal(hall.use.landmark, 'hall')
  assert.equal(hall.block.j, station.block.j)
  assert.equal(Math.abs(hall.block.i - station.block.i), 1)
  const network = streetsOf(plan)
  assert.equal(streetsOf(plan), network)
  assert.ok(network.frontage(hall).main)
  assert.ok(network.frontage(station).main)
  assert.equal(network.frontage(hall).name, '市政厅前街')
  const trunk = [...network.segments.values()].filter((s) => s.main)
  assert.ok(trunk.some((s) => s.kind === 'bridge'))
  assert.ok(trunk.length < network.segments.size)
  const linked = new Set([network.frontage(hall).a])
  for (const id of linked)
    for (const s of trunk)
      if (id === s.a || id === s.b) {
        linked.add(s.a)
        linked.add(s.b)
      }
  for (const s of trunk) {
    assert.ok(linked.has(s.a) && linked.has(s.b))
    assert.ok(network.graph[s.a].includes(s.b))
  }
  const start = approach(hall)
  const path = streetGuide(plan, station)(start)
  assert.ok(path.toward)
  assert.deepEqual(path.waypoints.at(-1), entrance(station))
  assert.ok(path.distance >= PITCH)
  assert.equal(streetGuide(plan, station)(entrance(station)).distance, 0)
  const [{ points }] = routes(plan, [
    { from: hall.file.path, to: station.file.path, names: [], kind: 'call' },
  ])
  assert.deepEqual(points[0], entrance(hall))
  assert.deepEqual(points.at(-1), entrance(station))
})

test('the reserved park does not migrate, even in sparse revisions, and architecture respects each address', async () => {
  const plan = await demo()
  const parks = streetsOf(plan).gardens
  assert.ok(new Set(parks.values()).size >= 4)
  assert.equal([...parks.values()].filter((k) => k === 'fair').length, 1)
  const files = [...plan.sites.values()].map((s) => s.file)
  const atlas = new Atlas(files)
  for (const sample of [files.slice(0, 25), files.slice(8, 53), files.toReversed()]) {
    const replay = atlas.build(sample)
    const [[fair]] = Array.from(streetsOf(replay).gardens.entries()).filter(([, type]) => type === 'fair')
    assert.deepEqual([fair.i, fair.j], [0, 2])
    for (const site of replay.sites.values()) {
      const original = plan.sites.get(site.file.path)!
      assert.equal(dist2(site, original), 0)
      assert.equal(architecture(site), architecture(original))
      assert.equal(site.height, groundHeight(site.file.lines))
    }
  }
  assert.equal(new Set([...plan.sites.values()].map(architecture)).size, 5)
  assert.ok(![...streetsOf(atlas.build(files.slice(0, 15))).gardens.values()].includes('fair'))
})

test('entrance views clear walls and planting, and holding forward leads through the correct door', async () => {
  const plans = [await demo(), new Atlas(serviceFiles).build(serviceFiles)]
  for (const plan of plans)
    for (const site of plan.sites.values())
      for (const aspect of [0.406, 0.44, 0.461, 0.565, 1.6]) {
        const start = landing(plan, site, aspect)
        assert.ok(start.clear, site.file.path + ' at ' + aspect)
        assert.ok(onLand(plan, start.x, start.z))
        const door = entrance(site)
        const travel = Math.sqrt(dist2(start, door))
        assert.ok(travel > 0 && travel < 7)
        assert.ok(Math.abs(start.x - Math.sin(start.yaw) * travel - door.x) < 0.001)
        assert.ok(Math.abs(start.z - Math.cos(start.yaw) * travel - door.z) < 0.001)
        for (let k = 0; k < 1; k += 0.08)
          assert.ok(onLand(plan, start.x + (door.x - start.x) * k, start.z + (door.z - start.z) * k))
      }
})

test('all sample entrances can navigate to one another without walking across water', async () => {
  const plan = await demo()
  const sites = [...plan.sites.values()]
  const starts = sites.map((s) => landing(plan, s, 1.6))
  let crossings = 0
  for (const site of sites) {
    const guide = streetGuide(plan, site)
    for (const start of starts) {
      const journey = guide(start)
      assert.ok(journey.nearest)
      assert.ok(journey.toward, site.file.path)
      assert.deepEqual(journey.waypoints.at(-1), entrance(site))
      let prev: Point = start
      for (const p of journey.waypoints) {
        if (Math.abs(prev.z - p.z) > PITCH - 0.001) crossings++
        for (let k = 0; k <= 10; k++) {
          const x = prev.x + ((p.x - prev.x) * k) / 10,
            z = prev.z + ((p.z - prev.z) * k) / 10
          if (!onLand(plan, x, z)) assert.fail(JSON.stringify({ start, site: site.file.path, x, z }))
        }
        prev = p
      }
    }
  }
  assert.ok(crossings > 0)
  const p = { x: 0, z: 0 }
  assert.equal(turnBy(p, { x: 0, z: -1 }, 0).text, '直行')
  assert.equal(turnBy(p, { x: -10, z: 0 }, 0).text, '向左')
  assert.equal(turnBy(p, { x: 1, z: 0 }, Math.PI * 2).text, '向右')
  assert.equal(turnBy(p, { x: 0, z: -2 }, Math.PI).text, '回转')
})

test('city furniture and civic forecourts produce finite geometry at every detail', async () => {
  const material = new MeshBasicMaterial()
  const plan = await demo()
  for (const town of [new Atlas(serviceFiles).build(serviceFiles), plan])
    for (const lod of [0, 1, 2]) {
      const scene = landscape(town, material, lod)
      scene.animate(3.7)
      let count = 0
      scene.group.traverse((obj) => {
        if (!(obj instanceof Mesh)) return
        const attribute = obj.geometry.getAttribute('position')
        if (!attribute) return
        for (const v of attribute.array) if (!Number.isFinite(v)) assert.fail('non-finite geometry')
        count += attribute.count
      })
      assert.ok(count > 100)
      disposeTree(scene.group)
    }
  material.dispose()
})
