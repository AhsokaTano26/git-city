import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { Vector3 } from 'three'
import { boundedSet } from '../shared/cache.ts'
import { Atlas } from '../src/city/layout.ts'
import { CameraRig } from '../src/city/camera.ts'

test('cache budgets shrink immediately even when refreshing an existing key', () => {
  for (const [small, large] of [
    [28, 5],
    [10, 3],
  ]) {
    const cache = new Map<number, number>()
    for (let i = 0; i < small; i++) boundedSet(cache, i, i, small)
    boundedSet(cache, 0, 99, small)
    assert.equal(cache.size, small)
    boundedSet(cache, small, 123, large)
    assert.equal(cache.size, large)
    assert.deepEqual([...cache.keys()].slice(-2), [0, small])
    boundedSet(cache, 0, 321, large)
    assert.equal(cache.size, large)
    assert.equal(cache.get(0), 321)
  }
})

function camera(t: TestContext, reduced: boolean) {
  const mock = new EventTarget()
  const globals = {
    window: Object.getOwnPropertyDescriptor(globalThis, 'window'),
    matchMedia: Object.getOwnPropertyDescriptor(globalThis, 'matchMedia'),
  }
  Object.assign(globalThis, { window: mock, matchMedia: () => ({ matches: reduced }) })
  t.after(() => {
    for (const [key, d] of Object.entries(globals)) {
      if (d) Object.defineProperty(globalThis, key, d)
      else Reflect.deleteProperty(globalThis, key)
    }
  })
  const noop = () => {}
  const rig = new CameraRig(mock as HTMLCanvasElement, {
    click: noop,
    target: noop,
    walk: noop,
    enter: noop,
    move: noop,
  })
  t.after(() => rig.dispose())
  return rig
}

test('a full-size city remains inside both camera clipping planes at every portrait zoom', (t) => {
  const rig = camera(t, true)
  const files = Array.from({ length: 4000 }, (_, i) => ({
    path: `src/lib-${i % 160}/${i}.ts`,
    hash: String(i),
    lines: 2,
    language: 'TypeScript',
  }))
  const plan = new Atlas(files).build(files)
  for (const [w, h] of [
    [390, 844],
    [320, 568],
    [1360, 830],
  ]) {
    rig.resize(w, h)
    rig.setPlan(plan)
    rig.reset(true)
    for (const factor of [1, 1.28, 1.28, 10]) {
      rig.zoomBy(factor)
      rig.update(0.016, 0)
      for (const site of plan.sites.values()) {
        const p = new Vector3(site.x, 0, site.z).project(rig.camera)
        assert.ok(p.z < 1 && p.z > -1 && Math.abs(p.x) < 1 && Math.abs(p.y) < 1)
      }
    }
  }
})

test('map depth separates glass from walls at the far bank without clipping a doorway', (t) => {
  const rig = camera(t, true)
  const files = Array.from({ length: 239 }, (_, i) => ({
    path: `src/lib-${i % 32}/${i}.ts`,
    hash: String(i),
    lines: 180 + i,
    language: 'TypeScript',
  }))
  const plan = new Atlas(files).build(files)
  rig.setPlan(plan)
  for (const [w, h] of [
    [1280, 800],
    [390, 844],
  ]) {
    rig.resize(w, h)
    rig.reset(true)
    for (const factor of [1, 3]) {
      rig.zoomBy(factor)
      rig.update(0.016, 0)
      const cam = rig.camera
      // The glass is 0.022 world units in front of the masonry. Leave several
      // depth buckets between them, even at 24-bit precision on the far side.
      const farthest = Math.max(
        ...Array.from(
          plan.sites.values(),
          (s) => -new Vector3(s.x, 0, s.z).applyMatrix4(cam.matrixWorldInverse).z,
        ),
      )
      const depth = (d: number) => new Vector3(0, 0, -d).applyMatrix4(cam.projectionMatrix).z
      assert.ok((depth(farthest) - depth(farthest - 0.022)) * 2 ** 23 > 4)
    }
  }
  const site = plan.sites.get(files[0].path)!
  rig.setWalk(true, site)
  rig.update(0.016, 0)
  assert.ok(rig.camera.near <= 0.09)
  rig.setWalk(false)
  rig.enter(site, () => {})
  rig.update(0.016, performance.now() + 1000)
  assert.ok(rig.camera.near <= 0.09)
})

test('a settled orbit stops changing and restores the same projection after a refresh', (t) => {
  const rig = camera(t, false)
  const files = [{ path: 'main.go', hash: 'a', language: 'Go', lines: 330 }]
  rig.resize(1280, 800)
  rig.setPlan(new Atlas(files).build(files))
  rig.reset(true)
  rig.zoomBy(1.28)
  rig.pan(21, 9)
  let time = 0
  do {
    rig.update(0.016, (time += 16))
    assert.ok(time < 3000)
  } while (rig.moving)
  const world = rig.camera.matrixWorld.clone(),
    lens = rig.camera.projectionMatrix.clone()
  rig.update(0.016, time + 16)
  assert.ok(world.equals(rig.camera.matrixWorld))
  assert.ok(lens.equals(rig.camera.projectionMatrix))
  const saved = rig.bookmark()!
  rig.reset(true)
  rig.restore(saved)
  rig.update(0.016, time + 32)
  assert.ok(world.equals(rig.camera.matrixWorld))
  assert.ok(lens.equals(rig.camera.projectionMatrix))
})
