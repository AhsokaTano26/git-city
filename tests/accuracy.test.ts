import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, mkdirSync, rmSync, renameSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { City } from '../server/city.ts'
import { localProject } from '../server/git.ts'
import { Review } from '../server/review.ts'
import { journeys, regions, planJourney } from '../src/city/atlas.ts'

function repo(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'city-review-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const git = (...args: string[]) =>
    execFileSync(
      'git',
      [
        '-C',
        root,
        '-c',
        'user.name=Robin',
        '-c',
        'user.email=robin@example.invalid',
        '-c',
        'commit.gpgsign=false',
        '-c',
        'core.hooksPath=/dev/null',
        ...args,
      ],
      { encoding: 'utf8' },
    ).trim()
  git('init', '-q', '-b', 'main')
  const write = (path: string, s: string) => {
    mkdirSync(join(root, dirname(path)), { recursive: true })
    writeFileSync(join(root, path), s)
  }
  const save = (msg: string) => {
    git('add', '-A')
    git('commit', '-qm', msg)
    return git('rev-parse', 'HEAD')
  }
  return { root, git, write, save }
}

import { callRoads } from '../src/city/roads.ts'
import { nextFrame } from '../src/city/chapter.ts'

test('scope-aware transfers stay inside their actual function across TS, Go and Python', async (t) => {
  const { root, write, save } = repo(t)
  write('entry.ts', "import { place } from './service'\nexport function main() { return place() }\n")
  write('storage.ts', 'export function save() { return 42 }\n')
  write('go.mod', 'module shop\n\ngo 1.23\n')
  write('cmd/app/main.go', 'package main\nimport "shop/service"\nfunc main() { service.Place() }\n')
  write('storage/db.go', 'package storage\nfunc Save() int { return 42 }\n')
  write('app.py', 'from worker import place\n\ndef main():\n    return place()\n')
  write('db.py', 'def save():\n    return 42\n')
  for (const [label, body] of [
    ['delegated', 'policy()'],
    ['unrelated', '42'],
  ]) {
    write(
      'service.ts',
      "import { save } from './storage'\nexport function place() { return " +
        body +
        ' } function policy() { return save() }\n',
    )
    write(
      'service/order.go',
      'package service\nimport "shop/storage"\nfunc Place() int {return ' +
        body +
        '}\nfunc policy() int {return storage.Save()}\n',
    )
    write(
      'worker.py',
      'from db import save\n\ndef place():\n    return ' + body + '\n\ndef policy():\n    return save()\n',
    )
    save(label)
  }
  write(
    'service.ts',
    "import { save } from './storage'\nexport function place() { return policy() }\nfunction policy(){return other()}\nfunction other() { return policy() || save() }\n",
  )
  save('recursive helper')
  const city = await City.open(await localProject(root))
  for (const i of [0, 1, 2]) {
    const f = await city.frame(i),
      trips = journeys(f, regions(f))
    for (const [from, to] of [
      ['entry.ts', 'storage.ts'],
      ['cmd/app/main.go', 'storage/db.go'],
      ['app.py', 'db.py'],
    ]) {
      const trip = planJourney(trips, from, to)
      if (i === 0 || (i === 2 && from === 'entry.ts')) {
        assert.equal(trip?.paths.length, 3, from)
        assert.equal(trip?.steps[1].via?.[0].name, 'policy')
      } else assert.equal(trip, undefined, from)
    }
  }
})

test('road choices preserve repeated calls, including two calls on one line', async (t) => {
  const { root, write, save } = repo(t)
  write('calc.ts', 'export function bill(){return 2}\n')
  write(
    'order.ts',
    "import { bill } from './calc'\nexport function order(){\n  bill()\n  return bill()+bill()\n}\n",
  )
  save('three calls')
  const city = await City.open(await localProject(root))
  const { pairs, roads } = callRoads(await city.frame(0))
  assert.equal(pairs, 1)
  assert.deepEqual(
    roads.map((r) => r.line),
    [3, 4, 4],
  )
  assert.equal(new Set(roads.map((r) => r.id)).size, 3)
})

test('rename ancestry follows a move with edits, stops on reuse, and retains contributors', async (t) => {
  const { root, write, save, git } = repo(t)
  const body =
    'export function cost(value:number){\n  const base = 0.75\n  const n = Math.abs(value)\n  return base * n\n}\n'
  write('cost.ts', body)
  save('first')
  renameSync(join(root, 'cost.ts'), join(root, 'fee.ts'))
  save('rename')
  git('mv', 'fee.ts', 'total.ts')
  write('total.ts', body.replace('0.75', '0.99'))
  save('rename plus edit')
  write('cost.ts', 'export const other = 0\n')
  save('reuse')
  const city = await City.open(await localProject(root))
  const history = city.fileHistory('total.ts', 3)
  assert.deepEqual(
    history.map((h) => [h.index, h.kind, h.path, h.oldPath]),
    [
      [0, 'add', 'cost.ts', undefined],
      [1, 'rename', 'fee.ts', 'cost.ts'],
      [2, 'rename', 'total.ts', 'fee.ts'],
    ],
  )
  assert.deepEqual(
    city.fileHistory('cost.ts', 0).map((h) => h.index),
    [0, 1, 2],
  )
  assert.deepEqual(
    city.fileHistory('cost.ts', 3).map((h) => h.index),
    [3],
  )
  const rev = new Review(city)
  for (const merged of [true, false]) {
    const a = await rev.insights(3, 0, merged)
    assert.equal(a.files.find((f) => f.path === 'total.ts')?.born, 0)
    assert.equal(a.files.find((f) => f.path === 'total.ts')?.touches, 2)
    assert.equal(a.files.find((f) => f.path === 'cost.ts')?.born, 3)
  }
})

test('manifest-only revisions keep their own diff, and playback does not skip them', async (t) => {
  const { root, write, save } = repo(t)
  write('src/test.ts', "import { fn } from '@mode'\nfn()")
  for (const p of ['a', 'b']) write('src/' + p + '.ts', 'export function fn(){}\n')
  const setup = (path: string) =>
    write('tsconfig.json', JSON.stringify({ compilerOptions: { paths: { '@mode': ['./src/' + path] } } }))
  setup('a')
  const id = save('first')
  setup('b')
  const next = save('switch alias')
  write('src/z.ts', 'export const z=3')
  save('last')
  const city = await City.open(await localProject(root, 'src')),
    rev = new Review(city)
  const a = { branch: 'main', id },
    b = { branch: 'main', id: next }
  const pair = await rev.compare(a, b)
  assert.deepEqual(
    pair.changes.map((c) => [c.kind, c.path]),
    [['config', 'tsconfig.json']],
  )
  assert.deepEqual(pair.calls, { added: 1, removed: 1 })
  assert.ok(
    (await rev.diff(a, b, 'tsconfig.json')).parts.some((p) => p.kind === 'add' && p.text.includes('src/b')),
  )
  assert.equal(nextFrame(city.revision, 0, false, true), 1)
  assert.equal(pair.right.files.length, 3)
})
