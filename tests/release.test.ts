import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, mkdirSync, rmSync, chmodSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { City } from '../server/city.ts'
import { localProject } from '../server/git.ts'
import type { Project } from '../server/git.ts'
import { Review, activity } from '../server/review.ts'
import { comparisonMap } from '../shared/review.ts'
import { journeys, journeyMap, regions, planJourney } from '../src/city/atlas.ts'
import { health } from '../src/city/health.ts'
import type { Change } from '../server/git.ts'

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

test('Go calls retain exact source and destination lines through operators, receiver types and duplicate imports', async (t) => {
  const { root, write, save } = repo(t)
  write('go.mod', 'module example.test/probe\n')
  write(
    'main.go',
    [
      'package main',
      'import a "example.test/probe/lib"',
      'import b "example.test/probe/lib"',
      'func main() {',
      ' if !a.Ready() {}',
      ' if a.Ready() && b.Ready() {}',
      ' if false || b.Ready() {}',
      ' x:=a.New()',
      ' x.Ready()',
      ' var y a.Other',
      ' y.Ready()',
      ' a.Start()',
      '}',
    ].join('\n'),
  )
  write(
    'lib/check.go',
    [
      'package lib',
      'type Check struct{}',
      'func (x *Check) Ready() bool { return true }',
      'func Ready() bool { return true }',
      'type Other struct{}',
      'func (v Other) Ready() {}',
      'func New()*Check{return &Check{}}',
      'func (x *Check) Start(){}',
      'func Start(){}',
    ].join('\n'),
  )
  save('entry')
  const c = await City.open(await localProject(root))
  const f = await c.frame(0)
  assert.equal(f.links.filter((x) => x.kind === 'import').length, 1)
  const { occurrences } = await c.source(0, 'main.go')
  assert.deepEqual(
    occurrences.map((r) => [r.line, r.targetLine]),
    [
      [5, 4],
      [6, 4],
      [6, 4],
      [7, 4],
      [8, 7],
      [9, 3],
      [11, 6],
      [12, 9],
    ],
  )
})

test('nested project aliases honor the committed tsconfig on each frame and in a scope', async (t) => {
  const { root, write, save } = repo(t)
  const api = 'export function start(){}\n'
  write('src/start.ts', api)
  write('apps/shop/src/start.ts', api)
  write('apps/shop/lib/start.ts', api)
  write('apps/shop/src/main.ts', "import {start} from '@/start'\nstart()\n")
  const config = (dir: string) =>
    write(
      'apps/shop/tsconfig.json',
      JSON.stringify({ compilerOptions: { baseUrl: '.', paths: { '@/*': [dir + '/*'] } } }),
    )
  config('src')
  save('first alias')
  config('lib')
  save('change only config')
  for (const scope of ['', 'apps/shop', 'apps/shop/src']) {
    const c = await City.open(await localProject(root, scope))
    assert.equal(c.revision.commits.length, 2)
    const dest = async (i: number) => (await c.frame(i)).links.find((x) => x.kind === 'call')?.to
    assert.equal(await dest(0), 'apps/shop/src/start.ts')
    assert.equal(await dest(1), scope.endsWith('/src') ? undefined : 'apps/shop/lib/start.ts')
  }
})

test('oversized history can be played and a removed file is readable without analyzing its whole tree', async () => {
  const paths = Array.from({ length: 4000 }, (_, i): [string, string] => ['src/f' + i + '.ts', 'a'])
  const extra: [string, string] = ['extra.ts', 'b']
  const history = [paths, [extra], [['extra.ts', ''] as [string, string]]].map((updates, i) => ({
    updates,
    meta: { id: String(i), author: 'Q', time: i, message: '', added: 0, edited: 0, removed: 0 },
  }))
  const p: Project = {
    name: 'test',
    scope: '',
    current: 'main',
    branches: new Map([['main', 'end']]),
    demo: false,
    shallow: false,
    history: async () => history,
    blobs: async (ids) => new Map(ids.map((id) => [id, 'export const ' + id + '=1'])),
  }
  const c = await City.open(p)
  assert.equal((await c.source(1, 'extra.ts')).content, 'export const b=1')
  assert.equal((await c.frame(1)).overflow?.total, 4001)
  const left = await c.frame(2)
  assert.equal(left.files.length, 4000)
  const right = { ...left, files: [...left.files.slice(1), { ...left.files[0], path: 'fresh.ts' }] }
  const combined = comparisonMap({ left, right })
  assert.equal(combined.limit?.total, 4001)
  assert.equal(combined.frame.files.length, 4000)
  const withGhost = comparisonMap({ left, right: { ...left, files: left.files.slice(1) } })
  assert.equal(withGhost.limit, undefined)
  assert.equal(withGhost.frame.files.at(-1)?.ghost, true)
  assert.equal(withGhost.frame.files.at(-1)?.path, left.files[0].path)
  await assert.rejects(() => c.source(2, 'extra.ts'))
})

test('branches with identical trees and different histories use identical addresses', async (t) => {
  const { root, git, write, save } = repo(t)
  write('main.go', 'package main\nfunc main(){}')
  save('root')
  git('branch', 'other')
  const paths = Array.from({ length: 18 }, (_, i) => 'pkg/' + i + '/a.ts')
  for (const path of paths) write(path, 'export const x=1')
  save('together')
  git('switch', '-q', 'other')
  for (const path of paths.toReversed()) {
    write(path, 'export const x=1')
    save(path)
  }
  git('switch', '-q', 'main')
  const project = await localProject(root)
  const current = await City.open(project)
  const other = await City.open(project, 'other')
  const at = async (c: City) =>
    (await c.frame(c.revision.commits.length - 1)).files.map((x) => [
      x.path,
      x.parcel?.i,
      x.parcel?.j,
      x.parcel?.lot,
    ])
  assert.deepEqual(await at(other), await at(current))
})

test('compare actual trees across branches, merge expansion, renamed file diff and attribution', async (t) => {
  const { root, write, git, save } = repo(t)
  write('src/old.ts', 'export function task(){\n  const n = 10\n  return n + 1\n}\n')
  write('src/start.ts', "import {task} from './old'\ntask()\n")
  write('src/run.sh', 'echo hello\n')
  write('src/retired.ts', 'export const unused=true')
  const first = save('initial')
  git('switch', '-q', '-c', 'payments')
  git('mv', 'src/old.ts', 'src/next.ts')
  git('rm', '-q', 'src/retired.ts')
  write('src/next.ts', 'export function task(){\n  const n = 10\n  return n + 2\n}\n')
  write('src/start.ts', "import {task} from './next'\ntask()\n")
  write('src/generated.pb.go', '// Code generated by test. DO NOT EDIT.\npackage generated\n')
  write('src/new.ts', 'export const added=true\n')
  chmodSync(join(root, 'src/run.sh'), 0o755)
  git('add', '-A')
  git('update-index', '--chmod=+x', 'src/run.sh')
  git('commit', '--author=Ana <ana@example.invalid>', '-qm', 'move and adapt')
  const moved = git('rev-parse', 'HEAD')
  write('src/new.ts', 'export const added=false\n')
  git('add', 'src/new.ts')
  git('commit', '--author=Bo <bo@example.invalid>', '-qm', 'prepare')
  const peer = git('rev-parse', 'HEAD')
  git('switch', '-q', 'main')
  write('log.md', 'notes')
  const before = save('docs only')
  git('merge', '--no-ff', '-qm', 'integration', 'payments')
  const after = git('rev-parse', 'HEAD')
  const city = await City.open(await localProject(root))
  const review = new Review(city)
  const a = { id: before, branch: 'main' },
    b = { id: after, branch: 'main' }
  assert.deepEqual(
    (await review.merged(2)).map((c) => c.id),
    [moved, peer],
  )
  await assert.rejects(review.merged(1))
  const pivot = await review.point({ id: moved, anchor: moved, branch: 'main' })
  assert.equal(pivot.commit.id, moved)
  await assert.rejects(review.point({ id: after, anchor: after, branch: 'payments' }))
  const pair = await review.compare(a, b)
  assert.deepEqual(
    pair.changes.map((d) => [d.path, d.kind]),
    [
      ['src/new.ts', 'add'],
      ['src/next.ts', 'rename'],
      ['src/retired.ts', 'remove'],
      ['src/run.sh', 'mode'],
      ['src/start.ts', 'edit'],
    ],
  )
  const move = pair.changes.find((d) => d.kind === 'rename')!
  assert.equal(move.oldPath, 'src/old.ts')
  assert.deepEqual(pair.calls, { added: 1, removed: 1 })
  assert.deepEqual(pair.imports, { added: 1, removed: 1 })
  const diff = await review.diff(a, b, move.path, move.oldPath)
  assert.deepEqual(
    diff.parts.filter((p) => p.kind !== 'same'),
    [
      { kind: 'remove', text: '  return n + 1\n' },
      { kind: 'add', text: '  return n + 2\n' },
    ],
  )
  assert.deepEqual((await review.diff(a, b, 'src/retired.ts')).parts, [
    { kind: 'remove', text: 'export const unused=true' },
  ])
  assert.deepEqual((await review.diff(a, b, 'src/new.ts')).parts, [
    { kind: 'add', text: 'export const added=false\n' },
  ])
  await assert.rejects(review.diff(a, b, 'src/generated.pb.go'))
  assert.deepEqual((await review.compare(b, { id: peer, branch: 'payments' })).changes, [])
  assert.equal((await review.compare({ id: first, branch: 'main' }, a)).changes.length, 0)
  assert.equal((await review.diff(a, b, 'src/run.sh')).parts[0].kind, 'same')
  const full = await review.insights(2, 0, true),
    main = await review.insights(2, 0, false)
  assert.equal(full.integratedCommits, 3)
  assert.deepEqual(full.files.find((f) => f.path === 'src/new.ts')!.authors, [
    ['Ana', 1],
    ['Bo', 1],
  ])
  assert.deepEqual(main.files.find((f) => f.path === 'src/new.ts')!.authors, [['Robin', 1]])
  assert.equal(full.files.find((f) => f.path === 'src/run.sh')!.touches, 1)
  assert.equal(
    full.files.some((f) => f.path === 'src/retired.ts'),
    false,
  )
  assert.equal(
    (await review.insights(1, 0, true)).files.some((f) => f.path === 'src/new.ts'),
    false,
  )
  const sub = await City.open(await localProject(root, 'src'))
  assert.equal(sub.revision.commits.length, 2)
  const scopedReview = new Review(sub)
  const untouched = await scopedReview.point({ ...a, anchor: a.id })
  assert.equal(untouched.commit.id, before)
  assert.equal(untouched.commit.edited, 0)
  assert.equal((await scopedReview.compare({ ...a, anchor: a.id }, b)).changes.length, 5)
  const scoped = await scopedReview.insights(1, 0, true)
  assert.deepEqual(scoped.files.find((f) => f.path === 'src/new.ts')!.authors, [
    ['Ana', 1],
    ['Bo', 1],
  ])
})

test('RPC navigation joins only a containing handler and a unique IDL definition', async (t) => {
  const { root, write, save } = repo(t)
  write('go.mod', 'module shop.test/store\n')
  write(
    'cmd/app/main.go',
    'package main\nimport "shop.test/store/app/gateway"\nfunc main(){ start(gateway.Run) }\n',
  )
  write('app/gateway/server.go', 'package gateway\nfunc Run(){}\n')
  write(
    'idl/api/user_api.thrift',
    [
      'namespace go user_api',
      'service UserAPI {',
      ' UserResponse SignIn(1:UserRequest req)',
      ' UserResponse Status(1:UserRequest req)',
      '}',
    ].join('\n'),
  )
  write(
    'idl/rpc/user.proto',
    [
      'syntax = "proto3";',
      'package user;',
      'option go_package = "shop.test/store/gen/user;userpb";',
      'service UserService {',
      '  rpc Login (Request) returns (Response);',
      '}',
    ].join('\n'),
  )
  write(
    'app/gateway/hertz_handler/user/user_api.go',
    [
      'package user',
      'import service "shop.test/store/gen/user"',
      'func SignIn(){',
      '  userClient.Login()',
      '}',
      'func Status(){}',
    ].join('\n'),
  )
  write('gen/user/user.pb.go', '// Code generated by test. DO NOT EDIT.\npackage user\n')
  write('app/user/handlers.go', 'package user\ntype UserImpl struct{}\nfunc(s *UserImpl) Login(){}\n')
  write('app/user/handlers_test.go', 'package user\nfunc(s *UserImpl) Login(){}\n')
  save('services')
  write(
    'idl/rpc/same.proto',
    'package user;\noption go_package = "shop.test/store/gen/user";\nservice UserService {rpc Login (Request) returns (Response);}',
  )
  save('ambiguous')
  const city = await City.open(await localProject(root))
  const frame = await city.frame(0)
  const atlas = regions(frame)
  assert.equal(atlas.byPath.get('app/gateway/server.go')!.paths.length, 2)
  assert.equal(atlas.byPath.get('app/user/handlers.go')!.tests, 1)
  assert.equal(frame.excludedGenerated, 1)
  assert.equal(frame.business?.filter((r) => r.kind === 'schema').length, 1)
  const trips = journeys(frame, atlas)
  const route = trips.find((x) => x.kind === 'rpc')!
  assert.deepEqual(route.paths, [
    'idl/api/user_api.thrift',
    'app/gateway/hertz_handler/user/user_api.go',
    'idl/rpc/user.proto',
    'app/user/handlers.go',
  ])
  assert.deepEqual(
    route.steps.map((l) => [l.name, l.line, l.targetLine]),
    [
      ['SignIn', 3, 3],
      ['Login', 4, 5],
      ['Login', 5, 3],
    ],
  )
  assert.equal(route.inferred, true)
  assert.equal(journeyMap(route, undefined).route?.length, 3)
  assert.deepEqual(planJourney(trips, route.paths[0], route.paths.at(-1)!)?.paths, route.paths)
  assert.equal(planJourney(trips, route.paths.at(-1)!, route.paths[0]), undefined)
  assert.equal(trips.filter((x) => x.kind === 'startup').length, 1)
  assert.equal(
    (await city.frame(1)).business?.some((x) => x.kind === 'rpc'),
    false,
  )
  assert.ok(
    (await city.source(0, 'idl/rpc/user.proto')).outline.some(
      (o) => o.kind === 'function' && o.line === 5 && o.name === 'Login',
    ),
  )
})

test('history windows, fresh leases, test exclusion and cached source positions follow the selected date', async () => {
  const history: Change[] = Array.from({ length: 65 }, (_, i) => {
    const updates: Change['updates'] =
      i === 0
        ? [
            ['src/main.ts', 'main'],
            ['src/fn.ts', 'impl'],
            ['src/item_test.ts', 'test'],
            ['src/life.ts', 'born'],
          ]
        : i === 12
          ? [['src/life.ts', '']]
          : i === 31
            ? [['src/life.ts', 'again']]
            : i === 63
              ? [['src/life.ts', 'again']]
              : i === 64
                ? [['src/life.ts', 'modified']]
                : []
    return {
      updates,
      meta: {
        id: String(i),
        time: i * 86400,
        author: i === 64 ? 'Later' : 'Early',
        message: '',
        added: 0,
        edited: 0,
        removed: 0,
      },
    }
  })
  const p: Project = {
    name: 'history',
    current: 'main',
    branches: new Map([['main', '64']]),
    demo: false,
    shallow: false,
    scope: '',
    history: async () => history,
    blobs: async (ids) =>
      new Map(
        ids.map((id) => [
          id,
          id === 'main'
            ? "import {fn} from './fn'\nfn()\n"
            : id === 'impl'
              ? '\n\nexport function fn(){}\n'
              : 'const value=1',
        ]),
      ),
  }
  const c = await City.open(p)
  const initial = await c.frame(0)
  for (let i = 1; i <= 12; i++) await c.frame(i)
  assert.equal((await c.source(0, 'src/main.ts')).occurrences[0].targetLine, 3)
  assert.equal(journeys(initial, regions(initial)).find((r) => r.kind === 'call')?.steps[0].line, 2)
  assert.equal(
    activity(c, 20, 0).files.some((f) => f.path === 'src/life.ts'),
    false,
  )
  const frame = await c.frame(64)
  const stats = activity(c, 64, 30)
  assert.equal(stats.start, 35)
  assert.deepEqual(
    stats.files.find((f) => f.path === 'src/life.ts'),
    { path: 'src/life.ts', born: 31, last: 64, changes: 2, touches: 1, authors: [['Later', 1]] },
  )
  const heat = (mode: Parameters<typeof health>[3], who?: string) =>
    health(frame, c.revision.commits, stats, mode, who, true)
  assert.equal(heat('age').rows.length, 3)
  assert.equal(heat('age').rows.find((r) => r.file.path === 'src/life.ts')!.count, 33)
  assert.equal(heat('recency').rows[0].count, 0)
  assert.equal(heat('incoming').rows[0].count, 1)
  assert.equal(heat('authors', 'Later').paint.colors.size, 1)
  assert.equal(heat('changes').rows[0].file.path, 'src/life.ts')
  assert.equal(activity(c, 64, 90).files.find((r) => r.path === 'src/life.ts')?.touches, 2)
})

test('the byte budget is measured on distinct blobs, and file mode still reads the selected file', async () => {
  const entries = Array.from({ length: 97 }, (_, i): [string, string] => ['src/' + i + '.ts', String(i)])
  const changes: Change[] = [entries, [['src/96.ts', '0'] as [string, string]]].map((updates, i) => ({
    updates,
    meta: { id: String(i), time: i, author: 'R', message: 'size', added: 0, edited: 0, removed: 0 },
  }))
  let reads = 0
  const project: Project = {
    name: 'big',
    current: 'main',
    branches: new Map([['main', '1']]),
    demo: false,
    shallow: false,
    scope: '',
    sizes: new Map(entries.map(([, hash]) => [hash, 1024 * 1024])),
    history: async () => changes,
    blobs: async (ids) => {
      reads += ids.length
      return new Map(ids.map((id) => [id, 'export const data=' + id]))
    },
  }
  const c = await City.open(project)
  assert.deepEqual((await c.frame(0)).overflow, { total: 97, reason: 'bytes' })
  assert.equal(reads, 0)
  assert.equal((await c.source(0, 'src/42.ts')).content, 'export const data=42')
  assert.equal(reads, 1)
  assert.equal((await c.frame(1)).files.length, 97)
  assert.equal(c.catalog(0, '42.TS', 0).total, 1)
})

test('two-point navigation respects direction, handler identity, and opt-in module transfers', async (t) => {
  const { root, write, save } = repo(t)
  write('go.mod', 'module demo.test/tasks\n')
  write('main.go', 'package main\nimport "demo.test/tasks/api"\nfunc main(){api.Run()}\n')
  write(
    'api/server.go',
    'package api\nimport "demo.test/tasks/db"\nfunc Wrong(){ db.Save();db.Drop() }\nfunc Run(){ db.Save() }\n',
  )
  write('db/save.go', 'package db\nfunc Save(){}\n')
  write('db/drop.go', 'package db\nfunc Drop(){}\n')
  write('side.go', 'package main\nimport _ "demo.test/tasks/db"\nfunc helper(){}\n')
  save('routes')
  const f = await (await City.open(await localProject(root))).frame(0)
  const trips = journeys(f, regions(f))
  assert.equal(trips.filter((t) => t.kind === 'startup').length, 1)
  assert.equal(planJourney(trips, 'main.go', 'db/drop.go'), undefined)
  assert.equal(planJourney(trips, 'main.go', 'db/save.go')?.steps[1].line, 4)
  const station = f.links.find((l) => l.kind === 'import' && l.from === 'side.go')!.to
  assert.equal(planJourney(trips, 'side.go', station), undefined)
  assert.equal(planJourney(trips, 'side.go', station, true)?.steps[0].kind, 'import')
  assert.equal(planJourney(trips, station, 'side.go', true), undefined)
})

test('parcel hints reserve city hall for a confirmed executable, including a nonstandard filename', async (t) => {
  const { root, write, save } = repo(t)
  write('main.go', 'package library\nfunc NotMain(){}\n')
  write('cmd/worker/launch.go', 'package main\nfunc main(){}\n')
  save('start worker')
  const frame = await (await City.open(await localProject(root))).frame(0)
  const hall = frame.files.find((f) => f.entry)!
  assert.equal(hall.path, 'cmd/worker/launch.go')
  assert.deepEqual(hall.parcel, { i: 0, j: 0, lot: 4, born: 0 })
})

test('JSONC path inheritance follows changes above a narrowed source directory', async (t) => {
  const { root, write, save } = repo(t)
  write('shop/src/main.ts', "import {open} from '#lib'\nopen()\n")
  write('shop/src/one.ts', 'export function open(){}')
  write('shop/src/two.ts', 'export function open(){}')
  write('shop/tsconfig.json', '{"extends":"../tsconfig.base.json"}')
  const settings = (file: string) =>
    write(
      'tsconfig.base.json',
      '{ // committed JSONC\n "compilerOptions":{"baseUrl":".","paths":{"#lib":["shop/src/' +
        file +
        '"]},},}',
    )
  settings('one')
  save('one')
  settings('two')
  save('two')
  const c = await City.open(await localProject(root, 'shop/src'))
  assert.equal(c.revision.commits.length, 2)
  assert.equal((await c.frame(0)).links.find((l) => l.kind === 'call')?.to, 'shop/src/one.ts')
  assert.equal((await c.frame(1)).links.find((l) => l.kind === 'call')?.to, 'shop/src/two.ts')
})

test('unrelated large sources return both complete texts within the diff budget', async () => {
  const changes: Change[] = ['left', 'right'].map((hash) => ({
    updates: [['large.js', hash]],
    meta: { id: hash, time: 0, author: 'R', message: hash, added: 0, edited: 0, removed: 0 },
  }))
  const source = (id: string) => (id + '\n').repeat(5500)
  const c = await City.open({
    name: 'big',
    current: 'main',
    branches: new Map([['main', 'right']]),
    demo: true,
    shallow: false,
    scope: '',
    history: async () => changes,
    blobs: async (ids) => new Map(ids.map((id) => [id, source(id)])),
  })
  const result = await new Review(c).diff(
    { branch: 'main', id: 'left' },
    { branch: 'main', id: 'right' },
    'large.js',
  )
  assert.equal(result.tooLarge, true)
  assert.equal(result.fallback?.[0], source('left'))
  assert.equal(result.fallback?.[1], source('right'))
})
