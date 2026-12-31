import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { Parcel, SourceFile } from '../shared/model.ts'
import { Parcels, wholeBlock, maxBuildings } from '../shared/parcels.ts'
import { directory, walkStart } from '../src/city/roles.ts'
import { Atlas, onLand, dist2 } from '../src/city/layout.ts'
import { building } from '../src/city/buildings.ts'
import { silhouette } from '../src/city/landmarks.ts'
import { City } from '../server/city.ts'
import { demoProject } from '../server/demo.ts'

const file = (path: string, parcel?: Parcel): SourceFile => ({
  path,
  lines: 62,
  hash: 'v1',
  language: 'Go',
  parcel,
})
const edits = (...paths: string[]) => ({
  updates: paths.map((s): [string, string] => (s.startsWith('-') ? [s.slice(1), ''] : [s, 'new'])),
})
const range = (n: number, prefix: string) => Array.from({ length: n }, (_, i) => prefix + '/f' + i + '.ts')

test('a shared past has one set of addresses, including files absent at both branch tips', () => {
  const early = range(104, 'src/old')
  const opening = edits('main.go', ...early)
  const mid = edits(...range(108, 'incoming'), ...early.slice(4, 18))
  const main = new Parcels([opening, mid, edits(...early.map((p) => '-' + p), 'app/storage/server.go')])
  const fork = new Parcels([opening, mid, edits('app/jobs/server.go', '-main.go', 'cmd/server/main.go')])
  const list = ['main.go', ...early, ...range(108, 'incoming')]
  const before = new Atlas([]).build(list.slice(0, 105).map((p) => file(p, main.at(p, 0))))
  const later = new Atlas([]).build(list.reverse().map((p) => ({ ...file(p, main.at(p, 1)), lines: 450 })))
  for (const [p, s] of before.sites) {
    assert.equal(dist2(s, later.sites.get(p)!), 0)
    assert.deepEqual(main.at(p, 0), fork.at(p, 1))
  }
  assert.deepEqual(main.at('main.go', 0), { ...fork.at('cmd/server/main.go', 2)!, born: 0 })
  assert.equal(main.at(early[0], 2), undefined)
  assert.equal(fork.at('cmd/server/main.go', 1), undefined)
})

test('a demolition frees the plot, but cannot displace an existing neighbour', () => {
  const start = edits(...range(20, 'core'))
  const lease = new Parcels([start, edits('-core/f0.ts'), edits('core/f0.ts')])
  const before = lease.at('core/f0.ts', 0)!
  const built = range(19, 'core')
    .slice(1)
    .concat('core/f19.ts')
    .map((path) => file(path, lease.at(path, 1)))
  assert.deepEqual(lease.vacant(1, built), [before])
  assert.equal(lease.at('core/f0.ts', 1), undefined)
  const after = lease.at('core/f0.ts', 2)!
  assert.equal(after.born, 2)
  assert.deepEqual({ ...before, born: 2 }, after)
  assert.deepEqual(lease.vacant(2, [...built, file('core/f0.ts', after)]), [])
  assert.deepEqual(lease.vacant(13, built), [])
  const plan = new Atlas([]).build(built, 0, [before])
  assert.ok([...plan.blocks.values()].some((b) => b.vacant))
})

test('crossing the file limit and returning leaves all existing addresses valid', () => {
  const names = range(maxBuildings, 'domain')
  const ledger = new Parcels([edits('main.go'), edits(...names), edits('-domain/f1.ts')])
  assert.equal(ledger.at('main.go', 2)?.lot, wholeBlock)
  assert.deepEqual(ledger.at('main.go', 2), ledger.at('main.go', 0))
  assert.equal(ledger.at('domain/f1.ts', 2), undefined)
  assert.equal(ledger.at('domain/f0.ts', 2)?.born, 1)
  const shared = new Parcels(
    [edits('main.go', ...names), edits('domain/f0.ts', '-domain/f1.ts')],
    '',
    undefined,
    Parcels.registry([], ''),
  )
  assert.equal(shared.at('domain/f0.ts', 1)?.born, 0)
  const active = ['main.go', ...names.filter((x) => x !== 'domain/f1.ts')].map((p) =>
    file(p, ledger.at(p, 2)),
  )
  assert.ok(active.every((f) => f.parcel))
  const plan = new Atlas([]).build(active)
  assert.equal(new Set([...plan.sites.values()].map((s) => s.x + '/' + s.z)).size, maxBuildings)
  assert.ok([...plan.sites.values()].every((s) => onLand(plan, s.x, s.z)))
})

test('service profiles, nested project roots and nonstandard entry points stay separate', () => {
  const services = [
    'gateway',
    'user',
    'auth',
    'storage',
    'checkout',
    'inventory',
    'clinic',
    'sheet',
    'workers',
  ]
  const local = (relative: string) => ({ ...file('packages/core/' + relative), relative })
  const files = [
    ...services.map((s) => local('app/' + s + '/server.go')),
    { ...local('main.go'), entry: false },
    { ...local('launch.go'), entry: true },
    local('idl/contracts.thrift'),
    local('app/checkout/server_test.go'),
  ]
  const auto = directory(files),
    defaultGuide = directory(files, 'general')
  const name = (p: string) => defaultGuide.byPath.get('packages/core/' + p)!.name
  assert.equal(auto.theme, 'harbor')
  assert.equal(auto.byPath.get('packages/core/app/clinic/server.go')?.name, '义诊中心')
  assert.equal(defaultGuide.theme, 'general')
  assert.equal(name('app/clinic/server.go'), '医疗中心')
  assert.equal(name('app/user/server.go'), '市民中心')
  assert.equal(name('app/auth/server.go'), '通行证局')
  assert.equal(name('app/checkout/server.go'), '交易所')
  assert.equal(name('app/checkout/server_test.go'), '实验楼')
  assert.equal(name('app/storage/server.go'), '档案馆')
  assert.equal(name('app/inventory/server.go'), 'inventory 服务局')
  assert.equal(name('idl/contracts.thrift'), '接口馆')
  assert.equal(name('launch.go'), '市政厅')
  assert.notEqual(name('main.go'), '市政厅')
  assert.equal(directory([file('app/sheet/server.go')]).theme, 'general')
  assert.equal(directory([file('app/sheet/server.go')], 'harbor').places[0].kind, 'works')
  assert.equal(directory([file('app/user/server.go')]).places.length, 1)
  const plan = new Atlas(files, 'general').build(files)
  assert.equal(plan.sites.size, files.length)
  for (const site of plan.sites.values())
    for (const lod of [0, 1, 2]) {
      const geo = building(site, lod)
      geo.computeBoundingBox()
      const bounds = geo.boundingBox!
      assert.ok(bounds.min.x > -5.25 && bounds.max.x < 5.25)
      assert.ok(bounds.max.y <= silhouette(site) + 0.35, site.file.path)
      assert.ok(geo.getAttribute('normal').array.every(Number.isFinite))
      geo.dispose()
    }
})

test('a package entry promoted in an existing ordinary lot keeps its neighbours and street side', () => {
  const parcels = new Parcels([edits('src/launch.ts', 'src/other.ts')])
  const files = ['src/launch.ts', 'src/other.ts'].map((p) => file(p, parcels.at(p, 0)))
  const atlas = new Atlas(files)
  const before = atlas.build(files)
  const updated = atlas.build([{ ...files[0], entry: true }, files[1]])
  const site = updated.sites.get(files[0].path)!
  assert.equal(site.use.landmark, 'hall')
  assert.equal(dist2(site, before.sites.get(files[0].path)!), 0)
  const mesh = building(site, 0)
  mesh.computeBoundingBox()
  assert.ok(mesh.boundingBox!.max.x < 2.4 && mesh.boundingBox!.min.x > -2.4)
  mesh.dispose()
})

test('the offline library starts a walk at an implementation with navigable calls', async () => {
  const demo = await City.open(await demoProject())
  const frame = await demo.frame(2802)
  assert.equal(walkStart(frame), 'src/core/core.controller.js')
  assert.ok(
    frame.links.some(
      (l) =>
        l.kind === 'call' &&
        l.from.endsWith('controller.bar.js') &&
        l.to.endsWith('helpers.math.ts') &&
        l.names.includes('sign'),
    ),
  )
  assert.ok(
    frame.links.some(
      (l) =>
        l.kind === 'call' &&
        l.from.endsWith('controller.polarArea.js') &&
        l.to.endsWith('helpers.config.ts') &&
        l.names.includes('_parseObjectDataRadialScale'),
    ),
  )
  assert.ok(!frame.links.some((l) => l.kind === 'call' && l.names.includes('bind')))
})
