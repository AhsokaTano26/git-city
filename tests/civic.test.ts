import { test } from 'node:test'
import assert from 'node:assert/strict'
import { MeshBasicMaterial, InstancedMesh } from 'three'
import type { SourceFile } from '../shared/model.ts'
import { directory } from '../src/city/roles.ts'
import { Atlas, HALF, groundHeight, onLand } from '../src/city/layout.ts'
import { building } from '../src/city/buildings.ts'
import { landmarkView } from '../src/city/camera.ts'
import { silhouette } from '../src/city/landmarks.ts'
import { routes } from '../src/city/transport.ts'
import { disposeTree } from '../src/city/geometry.ts'
import { pedestrians } from '../src/city/people.ts'

const entry = 'cmd/app/main.go'
const areas = ['gateway', 'user', 'feedback', 'sheet', 'clinic', 'notifier', 'announcement']
const src = (path: string, lines = 98): SourceFile => ({ path, lines, hash: path + lines, language: 'Go' })
const neighborhood = (area: string) =>
  [
    'server.go',
    'service/find.go',
    'service/find_test.go',
    'dal/data.go',
    'conf/conf.go',
    'ent/schema/item.go',
    'wire.go',
  ].map((f, i) => src('app/' + area + '/' + f, i === 2 ? 1056 : 30 + 31 * i))
const files = [
  src(entry),
  ...areas.flatMap(neighborhood),
  src('pkg/cache/redis/client.go'),
  src('tests/domain_test.go'),
]

test('one city hall per revision, with a stable election among executable entry points', () => {
  const hall = (paths: string[]) =>
    directory(paths.map((p) => src(p)))
      .places.filter((p) => p.kind === 'hall')
      .map((p) => p.path)
  for (const p of [
    'main.go',
    'src/main.rs',
    'main.py',
    'src/main.tsx',
    'app/cmd/cli/main.go',
    'SampleApplication.java',
  ]) {
    assert.deepEqual(hall([p]), [p])
  }
  const ignored = [
    'examples/main.go',
    'app/_template/cmd/server/main.go',
    'scripts/main.py',
    'app/foo/testdata/main.go',
    'main_test.go',
    'utils.ts',
  ]
  assert.deepEqual(hall(ignored), [])
  const many = [
    ...ignored,
    'app/user/cmd/server/main.go',
    'cmd/web/main.go',
    'cmd/extra/main.go',
    'main.go',
    entry,
  ]
  assert.deepEqual(hall(many), [entry])
  assert.deepEqual(hall(many.reverse()), [entry])
  const guide = directory(
    files.concat([
      src('app/gateway/hertz_handler/clinic/clinic_api.go'),
      src('app/user/dal/clinic_client.go'),
    ]),
  )
  assert.equal(guide.places.length, 8)
  assert.equal(guide.byPath.get('app/user/dal/clinic_client.go')!.area, 'app/user')
  assert.equal(guide.byPath.get('app/gateway/hertz_handler/clinic/clinic_api.go')!.area, 'app/gateway')
  assert.equal(guide.byPath.get('app/user/service/find_test.go')!.purpose, 'lab')
  assert.equal(guide.byPath.get('app/user/dal/data.go')!.purpose, 'archive')
  assert.equal(guide.byPath.get('app/user/conf/conf.go')!.purpose, 'utility')
  assert.equal(guide.byPath.get('app/clinic/server.go')!.name, '义诊中心')
})

test('dedicated blocks survive rewinds and changes of entry point without double booking', () => {
  const atlas = new Atlas(files)
  const previous = [
    src('cmd/old/main.go'),
    ...files.slice(4),
    ...neighborhood('auth'),
    src('old/service/extra.go'),
  ]
  const current = atlas.build(files)
  const before = atlas.build(previous)
  assert.deepEqual(before.sites.get('cmd/old/main.go')!.block, current.sites.get(entry)!.block)
  const retro = new Atlas([]).build(files)
  for (const plan of [
    current,
    before,
    retro,
    atlas.build(files.slice(1)),
    atlas.build(files.concat(src('cmd/web/main.go'))),
  ]) {
    const all = [...plan.sites.values()]
    for (const s of all) {
      assert.equal(s.height, groundHeight(s.file.lines))
      assert.equal(onLand(plan, s.x, s.z), true)
      if (!s.use.landmark) continue
      assert.equal(s.block.landmark, s.use.landmark)
      assert.equal(all.filter((t) => t.block.i === s.block.i && t.block.j === s.block.j).length, 1)
      assert.ok(onLand(plan, s.x, s.block.z + HALF + 0.238))
      const pose = landmarkView(plan, s, 53)
      assert.ok(Math.abs(pose.yaw) < Math.PI / 4 && pose.pitch > 0 && pose.pitch < 1)
    }
  }
  const again = atlas.build([...files].reverse())
  for (const [path, s] of current.sites) {
    assert.equal(again.sites.get(path)!.x, s.x)
    assert.equal(again.sites.get(path)!.z, s.z)
  }
  const lines = routes(
    current,
    areas.map((area) => ({ kind: 'import', from: entry, to: 'app/' + area + '/server.go', names: [] })),
  )
  assert.equal(lines.length, 7)
  for (const { link, points } of lines) {
    const site = current.sites.get(link.to)!
    assert.equal(points.at(-1)!.x, site.x)
    assert.ok(points.at(-1)!.z >= site.z + site.d / 2)
    assert.ok(points.every((p) => onLand(current, p.x, p.z)))
  }
})

test('all landmark models have valid bounds at every detail, clock follows UTC without changing lines', () => {
  const atlas = new Atlas(files)
  const plan = atlas.build(files, Date.UTC(2025, 3, 5, 16, 20) / 1000)
  const first = plan.sites.get(entry)!
  assert.equal(first.clock, 260)
  const later = atlas.build(files, Date.UTC(2025, 3, 5, 21, 35) / 1000).sites.get(entry)!
  assert.equal(later.clock, 575)
  assert.equal(first.height, later.height)
  const original = building(first, 0),
    moved = building(later, 0)
  assert.notDeepEqual(original.getAttribute('position').array, moved.getAttribute('position').array)
  original.dispose()
  moved.dispose()
  for (const site of plan.sites.values())
    if (site.use.landmark) {
      for (const lod of [0, 1, 2])
        for (const n of [0, 107, 2800]) {
          const s = { ...site, height: groundHeight(n) }
          const geo = building(s, lod)
          geo.computeBoundingBox()
          const { min, max } = geo.boundingBox!
          assert.ok(min.x > -5.25 && max.x < 5.25 && min.z > -3.6 && max.z < 6.64)
          assert.ok(max.y >= s.height && max.y < silhouette(s) + 0.24, site.file.path)
          assert.ok(geo.getAttribute('normal').array.every(Number.isFinite))
          geo.dispose()
        }
    }
})

test('plaza walkers share instanced geometry, move with the simulation and leave an empty atlas alone', () => {
  const atlas = new Atlas(files)
  const material = new MeshBasicMaterial()
  assert.equal(pedestrians(atlas.build([]), material), undefined)
  const { frame, group } = pedestrians(atlas.build(files), material)!
  const meshes = group.children.filter((o): o is InstancedMesh => o instanceof InstancedMesh)
  assert.ok(meshes.length <= 9)
  const matrices = () => meshes.flatMap((m) => Array.from(m.instanceMatrix.array))
  const start = matrices()
  frame(2.1)
  assert.notDeepEqual(matrices(), start)
  assert.ok(matrices().every(Number.isFinite))
  frame(0)
  assert.deepEqual(matrices(), start)
  disposeTree(group)
  material.dispose()
})
