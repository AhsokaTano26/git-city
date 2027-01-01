import { test } from 'node:test'
import assert from 'node:assert/strict'
import { repo } from './repository.ts'
import { City } from '../server/city.ts'
import { localProject } from '../server/git.ts'
import { Review } from '../server/review.ts'
import { functionGraph, neighbors, dependency } from '../src/city/functions.ts'
import { callers, compareGraph, evidence, impact } from '../src/city/impact.ts'

async function compare(root: string, left: string, right: string) {
  const city = await City.open(await localProject(root))
  return new Review(city).compare({ branch: 'main', id: left }, { branch: 'main', id: right })
}

test('only callers of the changed function are reached, including tests behind a helper cycle', async (t) => {
  const { root, save, write } = repo(t)
  const calc = (amount: number) =>
    'export function bill(){ return ' + amount + ' } export function invoice(){return 5}\n'
  write('calc.ts', calc(1))
  write(
    'order.ts',
    "import { bill } from './calc'\nexport function order(){ return via() }\nfunction via(){ return order() || bill() + bill() }",
  )
  write('ignored.ts', "import { invoice } from './calc'\ninvoice()")
  write('order.test.ts', "import { order } from './order'\nfunction spec(){order()}\nspec()")
  const id = save('original')
  write('calc.ts', '\n' + calc(2))
  const next = save('bill only')
  const model = compareGraph(await compare(root, id, next))
  assert.deepEqual(model.sites, [])
  const g = model.right
  const fn = g.visible.find((p) => p.label === 'bill')!
  assert.equal(fn.line, 2)
  const incoming = neighbors(g, fn, 'incoming')
  assert.deepEqual(
    incoming.map((r) => [r.peer.label, r.sites.map((e) => e.line)]),
    [['via', [3, 3]]],
  )
  assert.deepEqual(
    [...callers(g, [{ point: fn, reason: 'focus' }], { depth: 1 }).keys()],
    ['calc.ts', 'order.ts'],
  )
  const list = impact(model, { depth: 2 })
  assert.deepEqual(
    list.map((x) => [x.path, x.reach?.depth]),
    [
      ['calc.ts', 0],
      ['order.ts', 1],
      ['order.test.ts', 2],
    ],
  )
  const unit = list.find((x) => x.test)!
  assert.deepEqual(
    evidence(unit.reach!).map((e) => [e.from.label, e.to.label, e.line]),
    [
      ['spec', 'order', 2],
      ['order', 'via', 2],
      ['via', 'bill', 3],
    ],
  )
  assert.equal(unit.side, 'right')
  assert.equal(unit.reach?.inferred, false)
  assert.equal(
    impact(model, { depth: 1, imports: true }).find((h) => h.path === 'ignored.ts')?.reach?.inferred,
    true,
  )
  assert.equal(neighbors(g, g.visible.find((p) => p.label === 'spec')!, 'incoming')[0].peer.label, '文件顶层')
})

test('focus isolates one change and direct top-level calls take priority over equally short imports', async (t) => {
  const { root, write, save } = repo(t)
  const prices = (n: number) => {
    write('a.ts', 'export function tax(){return ' + n + '}\nexport const label = "tax"')
    write('z.ts', 'export function bill(){return ' + n + '}')
  }
  prices(1)
  write('invoice.ts', "import {tax} from './a'\nexport function invoice(){return tax()}")
  write('entry.ts', "import {label} from './a'\nimport {bill} from './z'\nconsole.log(label, bill())")
  const first = save('two price functions')
  prices(2)
  const pair = compareGraph(await compare(root, first, save('adjust both')))
  const options = { depth: 2, imports: true } as const
  assert.deepEqual(
    impact(pair, options, 'z.ts').map((r) => r.path),
    ['z.ts', 'entry.ts'],
  )
  assert.deepEqual(
    impact(pair, { depth: 2 }, 'a.ts').map((r) => r.path),
    ['a.ts', 'invoice.ts'],
  )
  const entry = impact(pair, options).find((r) => r.path === 'entry.ts')!.reach!
  assert.equal(entry.inferred, false)
  assert.deepEqual(
    evidence(entry).map((e) => [e.kind, e.to.label, e.line]),
    [['call', 'bill', 3]],
  )
})

test('symbol and frequency changes are visible on a stable road, file moves and line shifts are quiet', async (t) => {
  const { root, git, save, write } = repo(t)
  write('calc.ts', 'export function bill(){} export function invoice(){}')
  const use = (name: string, op: string) =>
    write('use.ts', "import { bill, invoice } from './" + name + "'\nexport function pay(){" + op + '}')
  use('calc', 'bill()')
  const a = save('bill')
  use('calc', 'invoice();invoice()')
  const b = save('two invoices')
  git('mv', 'calc.ts', 'lib.ts')
  use('lib', 'invoice();invoice()')
  const c = save('moved')
  const pair = await compare(root, a, b)
  assert.deepEqual(pair.calls, { added: 0, removed: 0 })
  assert.deepEqual(
    compareGraph(pair).sites.map((s) => [s.side, s.arc.to.label]),
    [
      ['right', 'invoice'],
      ['right', 'invoice'],
      ['left', 'bill'],
    ],
  )
  assert.deepEqual(compareGraph(await compare(root, b, c)).sites, [])
})

test('deleted declarations retain their A-side trail and no path stitches A to B', async (t) => {
  const { root, save, git, write } = repo(t)
  write('store.ts', 'export function save(){}')
  write('app.ts', "import {save} from './store'\nexport function run(){save()}")
  const a = save('create')
  git('rm', 'store.ts')
  write('new.ts', "import {run} from './app'\nrun()")
  const b = save('removed')
  const model = compareGraph(await compare(root, a, b))
  const app = impact(model, { depth: 3 }).find((x) => x.path === 'app.ts')!
  assert.equal(app.side, 'left')
  assert.equal(app.reach?.depth, 1)
  assert.equal(evidence(app.reach!)[0].to.label, 'save')
  assert.equal(evidence(app.reach!)[0].line, 2)
  const old = model.left.visible.find((n) => n.label === 'save')!
  assert.equal(callers(model.left, [{ point: old, reason: 'focus' }], { depth: 3 }).has('new.ts'), false)
})

test('config-only reroutes include the unchanged caller and its upstream', async (t) => {
  const { root, save, write } = repo(t)
  for (const name of ['a', 'b']) write(name + '.ts', 'export function call(){}')
  write('worker.ts', "import {call} from '@mode'\nexport function job(){call()}")
  write('index.ts', "import {job} from './worker'\njob()")
  const setup = (file: string) =>
    write('tsconfig.json', JSON.stringify({ compilerOptions: { paths: { '@mode': ['./' + file] } } }))
  setup('a')
  const a = save('first')
  setup('b')
  const model = compareGraph(await compare(root, a, save('switch')))
  assert.deepEqual(
    model.sites.filter((s) => !dependency(s.arc)).map((s) => s.arc.to.path),
    ['b.ts', 'a.ts'],
  )
  assert.deepEqual(
    impact(model, { depth: 2 }).map((h) => h.path),
    ['worker.ts', 'index.ts'],
  )
})

test('reverse RPC navigation matches the operation and then the actual handler', async (t) => {
  const { root, write, save } = repo(t)
  write('go.mod', 'module shop.test/store\n')
  write(
    'idl/rpc/user.proto',
    'syntax = "proto3";\npackage user;\noption go_package = "shop.test/store/gen/user;userpb";\nservice UserService {\n rpc Login (Request) returns (Response);\n rpc Status (Request) returns (Response);\n}',
  )
  write(
    'app/gateway/user.go',
    'package gateway\nimport service "shop.test/store/gen/user"\nfunc SignIn(){\n userClient.Login()\n}\n',
  )
  const handler =
    'package user\ntype UserImpl struct{}\nfunc(s *UserImpl) Login(){return}\nfunc(s *UserImpl) Status(){}'
  write('app/user/handlers.go', handler)
  const a = save('begin')
  write('app/user/handlers.go', handler.replace('return', 'println("Hi")'))
  const pair = await compare(root, a, save('new login'))
  const g = functionGraph(pair.right)
  const fn = g.visible.find((p) => p.label === 'UserImpl.Login')!
  const result = callers(g, [{ point: fn, reason: 'focus' }], { depth: 3 })
  const gateway = result.get('app/gateway/user.go')!
  assert.equal(gateway.inferred, true)
  assert.deepEqual(
    evidence(gateway).map((e) => [e.kind, e.line, e.targetLine]),
    [
      ['rpc', 4, 5],
      ['implements', 5, 3],
    ],
  )
  assert.equal(impact(compareGraph(pair), { depth: 2 }).find((r) => r.path === gateway.path)?.reach?.depth, 2)
})

test('removing just the last of two calls points at the removed site', async (t) => {
  const { root, write, save } = repo(t)
  write('x.ts', 'function bill(){}\nfunction order(){\n bill()\n bill()\n}\n')
  const a = save('twice')
  write('x.ts', 'function bill(){}\nfunction order(){\n bill()\n}\n')
  const pair = await compare(root, a, save('once'))
  assert.deepEqual(
    compareGraph(pair).sites.map((s) => [s.side, s.arc.line]),
    [['left', 4]],
  )
})

test('local JS and TypeScript closures bind to their own scope and stop at shadowing parameters', async (t) => {
  const { root, write, save } = repo(t)
  write('calc.ts', 'export function bill(){}')
  write(
    'x.ts',
    "import {bill} from './calc'\nexport function order(){\n return via()\n function via(){bill()}\n}\nexport function other(){ const via=()=>0; return via() }\nexport function shadow(bill:()=>void){bill()}",
  )
  write('main.ts', "import {order} from './x'\norder()")
  save('closures')
  const graph = functionGraph(await (await City.open(await localProject(root))).frame(0))
  const fn = graph.visible.find((p) => p.label === 'bill')!
  const entries = callers(graph, [{ point: fn, reason: 'focus' }], { depth: 2 })
  assert.ok(entries.has('main.ts'))
  assert.deepEqual(
    evidence(entries.get('main.ts')!).map((e) => e.to.label),
    ['order', 'via', 'bill'],
  )
  assert.deepEqual(
    graph.edges.filter((e) => e.to.label === 'via').map((e) => [e.from.label, e.targetLine]),
    [
      ['order', 4],
      ['other', 6],
    ],
  )
  assert.equal(neighbors(graph, fn, 'incoming').length, 1)
})
