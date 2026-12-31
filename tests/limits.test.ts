import { test } from 'node:test'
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

test('a full-size city remains inside both camera clipping planes at every portrait zoom', () => {
  const files = Array.from({ length: 4000 }, (_, i) => ({
    path: `src/lib-${i % 160}/${i}.ts`,
    hash: String(i),
    lines: 2,
    language: 'TypeScript',
  }))
  const plan = new Atlas(files).build(files)
  const mock = new EventTarget()
  const globals = {
    window: Object.getOwnPropertyDescriptor(globalThis, 'window'),
    matchMedia: Object.getOwnPropertyDescriptor(globalThis, 'matchMedia'),
  }
  Object.assign(globalThis, { window: mock, matchMedia: () => ({ matches: true }) })
  try {
    const noop = () => {}
    const rig = new CameraRig(mock as HTMLCanvasElement, {
      click: noop,
      target: noop,
      walk: noop,
      enter: noop,
      move: noop,
    })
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
    rig.dispose()
  } finally {
    for (const [key, d] of Object.entries(globals)) {
      if (d) Object.defineProperty(globalThis, key, d)
      else Reflect.deleteProperty(globalThis, key)
    }
  }
})
