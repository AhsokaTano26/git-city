import { strict as assert } from 'node:assert'
import { spawn, execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { createInterface } from 'node:readline'
import { test } from 'node:test'
import type { TestContext } from 'node:test'
import type { Page } from 'playwright-core'
import { chromium } from 'playwright-core'

async function start(t: TestContext) {
  const server = spawn(process.execPath, ['server/index.ts'], {
    env: { ...process.env, PORT: '0' },
    stdio: ['ignore', 'pipe', 'inherit'],
  })
  t.after(() => {
    if (server.exitCode === null) server.kill()
  })
  const lines = createInterface({ input: server.stdout })
  // A stale client can cause the server to print build progress before
  // it announces the loopback port. Wait for the actual listening URL.
  const url = await new Promise<string>((resolve, reject) => {
    lines.on('line', (line) => {
      const url = line.match(/http:\/\/127\.0\.0\.1:\d+\//)?.[0]
      if (url) resolve(url)
    })
    server.once('error', reject)
    server.once('exit', () => reject(new Error('Server exited before binding')))
  })
  const browser = await chromium.launch({
    ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
    headless: true,
    args: ['--enable-unsafe-swiftshader'],
  })
  t.after(() => browser.close())

  const started = performance.now()
  const stage = (label: string) =>
    console.info(`[${((performance.now() - started) / 1000).toFixed(1)}s] ${label}`)
  const errors: string[] = []
  let driverNotices = 0
  const monitor = (page: Page) => {
    page.setDefaultTimeout(process.env.CI ? 35_000 : 15_000)
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('console', (m) => {
      // SwiftShader emits this exact compositor diagnostic even for a blank
      // WebGL2 canvas cleared with gl.clear(). Check the driver before accepting it.
      if (
        m.type() === 'warning' &&
        /^\[\.WebGL-0x[\da-f]+\]GL Driver Message \(OpenGL, Performance, GL_CLOSE_PATH_NV, High\): GPU stall due to ReadPixels(?: \(this message will no longer repeat\))?$/.test(
          m.text(),
        )
      ) {
        driverNotices++
        return
      }
      if (['error', 'warning'].includes(m.type())) errors.push(m.text())
    })
  }
  const checkPage = async (page: Page) => {
    assert.equal(await page.locator('vite-error-overlay, .toast, .card-message').count(), 0)
    if (driverNotices) {
      const software = await page.locator('#city').evaluate((canvas) => {
        const gl = (canvas as HTMLCanvasElement).getContext('webgl2')
        const info = gl?.getExtension('WEBGL_debug_renderer_info')
        return !!gl && !!info && /SwiftShader/i.test(gl.getParameter(info.UNMASKED_RENDERER_WEBGL))
      })
      assert.ok(software, 'Unexpected readback stalls on a hardware renderer')
      const pixels = await page.locator('#city').evaluate((element) => {
        const canvas = element as HTMLCanvasElement
        return canvas.width * canvas.height
      })
      assert.ok(pixels > 0 && pixels <= 1_000_000, 'software rendering stays inside the pixel budget')
      stage(`SwiftShader reported ${driverNotices} compositor readback notices`)
    }
    assert.deepEqual(errors, [])
  }
  return { browser, url, stage, checkPage, monitor }
}

function repository(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'git-city-civic-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const git = (...args: string[]) =>
    execFileSync('git', [
      '-C',
      dir,
      '-c',
      'core.hooksPath=/dev/null',
      '-c',
      'commit.gpgsign=false',
      '-c',
      'user.name=City Test',
      '-c',
      'user.email=test@example.invalid',
      ...args,
    ])
  git('init', '-q', '-b', 'main')
  const write = (path: string, content: string) => {
    mkdirSync(dirname(join(dir, path)), { recursive: true })
    writeFileSync(join(dir, path), content)
  }

  return { dir, git, write }
}

// The hosted Linux runner renders WebGL in software. Keep per-action timeouts
// and separate test budgets so slow frames cannot mask a failed interaction.
const desktop = { timeout: process.env.CI ? 360_000 : 180_000 }
const touch = { timeout: process.env.CI ? 240_000 : 120_000 }

test('desktop city, source navigation and history', desktop, async (t) => {
  const { browser, url, stage, monitor, checkPage } = await start(t)
  const page = await browser.newPage({
    viewport: { width: 1360, height: 830 },
    locale: 'zh-CN',
    // Exercise the full motion path separately. Keep this interaction suite
    // deterministic when GitHub's CPU-only browser is compositing the scene.
    reducedMotion: process.env.CI ? 'reduce' : 'no-preference',
  })
  monitor(page)
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const wait = (selector: string, text: string) =>
    page.locator(selector).filter({ hasText: text }).first().waitFor()
  stage('Loading Chart.js and testing map layers')
  await page.goto(url)
  assert.equal(await page.title(), 'Git 城市')
  await wait('.totals', '89 建筑')
  await page.locator('.district-pin:not([hidden])').first().waitFor()
  await button('图层').click()
  const daylight = page.getByRole('switch', { name: '白天' })
  assert.equal(await daylight.getAttribute('aria-checked'), 'false')
  await daylight.click()
  assert.equal(await daylight.getAttribute('aria-checked'), 'true')
  await daylight.click()
  for (const [label, count] of [
    ['函数调用道路', '157'],
    ['模块依赖地铁', '289'],
  ]) {
    assert.equal(await page.getByRole('switch', { name: label }).locator('small').innerText(), count)
  }
  const xray = page.getByRole('switch', { name: '透视全部线路' })
  await xray.click()
  assert.equal(await xray.getAttribute('aria-checked'), 'true')
  await xray.click()
  await button('图层').click()

  stage('Walking to the front door')
  // Walk through a physical door, search inside, dismiss search, leave the same building.
  await button('漫游').click()
  await page.locator('.walk-hint button').waitFor()
  const target = (await page.locator('.walk-hint button').innerText()).split('进入 ').at(-1)!
  assert.ok(target.includes('core.controller.js'), 'a walk starts at a connected library implementation')
  await page.reload()
  await wait('.walk-hint button', target)
  await page.keyboard.down('w')
  try {
    await wait('.reader h1', target)
  } finally {
    await page.keyboard.up('w')
  }
  await page.locator('.source-line').first().waitFor()
  await button('在文件中查找').click()
  await page.getByPlaceholder('查找代码').fill('config')
  await page.locator('.source-line.marked').waitFor()
  const row = await page.locator('.source-line.marked').getAttribute('data-line')
  await button('下一处').click()
  assert.notEqual(await page.locator('.source-line.marked').getAttribute('data-line'), row)
  await page.keyboard.press('Escape')
  await page.locator('.findbar').waitFor({ state: 'hidden' })
  await page.keyboard.press('Escape')
  await button('退出漫游').click()

  stage('Keyboard search and live window')
  // A click restores focus to the search button on close. Enter must not reopen it.
  await button('搜索文件').click()
  const query = page.getByPlaceholder('输入文件名或目录路径')
  await query.fill('core.controller.js')
  await page.keyboard.press('Enter')
  await wait('.inspector h2', 'core.controller.js')
  assert.equal(await page.locator('.search-dialog').count(), 0)
  await button('关闭详情').click()

  await page.keyboard.press('Control+k')
  await query.waitFor()
  assert.ok(await query.evaluate((el) => document.activeElement === el))
  await page.keyboard.type('core.controller')
  assert.equal(await query.inputValue(), 'core.controller')
  await page.keyboard.press('Enter')
  await button('进入建筑').click()
  await page
    .getByRole('button', { name: /determineLastEvent/ })
    .first()
    .click()
  await wait('.elevator strong', '02F')
  await wait('.elevator span', 'L69 – 136')
  assert.equal(await page.locator('.source-line.marked').getAttribute('data-line'), '94')
  const look = () =>
    page.locator('.lookout canvas').evaluate((canvas) => {
      const thumb = document.createElement('canvas')
      thumb.width = 32
      thumb.height = 18
      const ctx = thumb.getContext('2d', { willReadFrequently: true })!
      ctx.drawImage(canvas as HTMLCanvasElement, 0, 0, 32, 18)
      return [...ctx.getImageData(0, 0, 32, 18).data].filter((_, i) => i % 4 === 1)
    })
  const first = await look()
  assert.ok(new Set(first).size > 14, 'live window has visible geometry')
  await button('换个朝向').click()
  await page.waitForFunction(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true)))),
  )
  const around = await look()
  assert.ok(
    first.filter((n, i) => Math.abs(n - around[i]) > 7).length > 100,
    'rotating the window changes the view',
  )
  await button('上一层').click()
  await wait('.elevator strong', '03F')
  assert.equal(await page.locator('.source-line.marked').getAttribute('data-line'), '137')
  await button('下一层').click()
  await wait('.elevator strong', '02F')
  assert.equal(await page.locator('.source-line.marked').getAttribute('data-line'), '69')
  await page.locator('.code-area').evaluate((el) => (el.scrollTop = el.scrollHeight))
  await wait('.elevator strong', '19F')
  assert.ok(await button('上一层').isDisabled())
  await page.locator('.code-area').evaluate((el) => (el.scrollTop = 0))
  await wait('.elevator strong', '01F')
  assert.ok(await button('下一层').isDisabled())
  stage('Navigating calls and file history')
  await button('调用').click()
  await page
    .getByRole('dialog')
    .getByRole('button', { name: /helpers.core.ts/ })
    .first()
    .click()
  await wait('.reader h1', 'helpers.core.ts')
  await wait('.source-line.marked', 'callback')
  assert.equal(await page.locator('.source-line.marked').getAttribute('data-line'), '103')
  assert.ok((await page.locator('.lookout canvas').getAttribute('aria-label'))?.includes('helpers.core.ts'))
  await button('返回上一文件').click()
  await wait('.reader h1', 'core.controller.js')
  await button('历史').click()
  const event = page.locator('.file-history .current')
  const sha = (await event.locator('small').innerText()).trim().slice(-7)
  assert.match(sha, /^[0-9a-f]{7}$/)
  assert.notEqual(sha, '7ccd4a2')
  await event.click()
  await wait('.read-revision', sha)
  await page.locator('.source-line').first().waitFor()
  await button('离开建筑').click()
  await wait('.sha', sha)

  stage('Restoring a demolished file and switching branches')
  await button('从头巡览').click()
  await wait('.totals', '1 建筑')
  await button('暂停').click()
  await page.locator('.sha').click()
  const log = page.getByLabel('搜索提交记录')
  await log.waitFor()
  assert.ok(await log.evaluate((el) => document.activeElement === el))
  await page.keyboard.type('d57b619')
  await page.locator('.log-dialog .options button').first().click()
  await wait('.sha', 'd57b619')
  await button('查看文件变更').click()
  await page
    .getByRole('dialog')
    .getByRole('button', { name: /拆除.*controller.bar.js/ })
    .click()
  await wait('.inspector h2', 'controller.bar.js')
  await button('进入建筑').click()
  await wait('.read-revision', '19294be')
  await page.locator('.source-line').first().waitFor()
  await button('离开建筑').click()
  await button('关闭详情').click()
  await page.getByRole('slider').press('End')
  await wait('.totals', '90 建筑')
  await button('切换分支').click()
  await button('2.9').click()
  await wait('.totals', '55 建筑')
  await wait('.count', '482 / 482')
  stage('Testing Go services and generated files')
  // No private repository is needed to exercise zoning, generated-code
  // filtering, street navigation and a real Git version change together.
  const { dir, git, write } = repository(t)
  write('cmd/app/main.go', 'package main\nfunc main() {}\n')
  write('go.mod', 'module town\n')
  write('cmd/app/wire_gen.go', 'package main\n')
  git('add', '-A')
  git('commit', '-qm', 'town hall')
  write('cmd/app/main.go', 'package main\nimport "town/app/gateway"\nfunc main() { gateway.Run() }\n')
  write('app/gateway/server.go', 'package gateway\nfunc Run() {}\n')
  write('app/gateway/server_test.go', 'package gateway\nfunc TestRun() { Run() }\n')
  write('app/gateway/model.go', '// Code generated by mapper. DO NOT EDIT.\npackage gateway\n')
  git('add', '-A')
  git('commit', '-qm', 'open the station')
  await button('打开仓库').click()
  await page.locator('#git-path').fill(dir)
  await button('生成城市').click()
  await wait('.totals', '3 建筑')
  await button('使用帮助').click()
  await wait('.help-dialog', '已排除 2 个自动生成的文件')
  await button('关闭').click()
  await button('城市地标').click()
  assert.equal(await page.locator('.guide-dialog .options button').count(), 2)
  await page.locator('.guide-dialog .options button').filter({ hasText: '市政厅' }).click()
  await wait('.inspector h2', 'main.go')
  await wait('.inspector .tabs', '依赖 1')
  await page.locator('.inspector .options button').filter({ hasText: '交通总站' }).click()
  await wait('.inspector h2', 'server.go')
  await wait('.inspector .options', '实验楼')
  await page.locator('.inspector .file-path').click()
  await wait('.inspector .subtitle', '2 栋建筑')
  await button('关闭街区').click()
  await button('搜索文件').click()
  await query.fill('市政厅')
  await query.press('Enter')
  await wait('.inspector h2', 'main.go')
  await button('漫游').click()
  await wait('.walk-hint button', '市政厅')
  await page.keyboard.press('e')
  await wait('.reader h1', 'main.go')
  await button('依赖').click()
  await page.locator('.reader aside button').filter({ hasText: '交通总站' }).click()
  await wait('.reader h1', 'server.go')
  await wait('.reader .source-line', 'func Run')
  await button('返回上一文件').click()
  await wait('.reader h1', 'main.go')
  await button('离开建筑').click()
  await button('退出漫游').click()
  await page.getByRole('slider').fill('0')
  await wait('.totals', '1 建筑')
  await button('城市地标').click()
  await wait('.guide-dialog', '市政厅')
  assert.equal(await page.locator('.guide-dialog .options button').count(), 1)
  await button('关闭').click()

  stage('Testing scoped services and interfaces')
  // An unrelated scoped service and an IDL file remain usable outside the demo profile.
  write('shop/app/checkout/server.go', 'package checkout\nfunc Pay(){}\n')
  write('shop/idl/user.thrift', 'struct User {}\n')
  write('shop/idl/orders.thrift', 'include "user.thrift"\nservice Orders {}\n')
  write('shop/idl/wire_gen.go', 'package idl\n')
  write('shop/idl/binary.sql', '\0sql')
  git('add', '-A')
  git('commit', '-qm', 'storefront')
  await button('打开仓库').click()
  await page.locator('#git-path').fill(dir)
  await page.locator('#git-scope').fill('shop')
  await page.locator('#theme').selectOption('general')
  await button('生成城市').click()
  await wait('.totals', '3 建筑')
  await button('城市地标').click()
  await page.locator('.guide-dialog .options button').filter({ hasText: '交易所' }).click()
  await wait('.inspector h2', '交易所')
  await button('关闭详情').click()
  await button('搜索文件').click()
  await query.fill('orders.thrift')
  await query.press('Enter')
  await wait('.inspector h2', 'orders.thrift')
  await wait('.inspector .options', 'user.thrift')
  await button('进入建筑').click()
  await wait('.reader h1', 'orders.thrift')
  await wait('.reader aside .options', 'Orders')
  await button('依赖').click()
  await page.locator('.reader aside button').filter({ hasText: 'user.thrift' }).click()
  await wait('.reader h1', 'user.thrift')
  await button('离开建筑').click()
  await button('关闭详情').click()
  await button('使用帮助').click()
  await wait('.help-dialog', '跳过 1 个二进制文件')
  await wait('.help-dialog', '通用城市')
  await button('关闭').click()
  await checkPage(page)
  stage('Desktop workflows complete')
})

test('touch controls, small screens and large-map zoom', touch, async (t) => {
  const { browser, url, stage, monitor, checkPage } = await start(t)
  const { dir, git, write } = repository(t)
  const mobile = await browser.newPage({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
    reducedMotion: 'reduce',
    locale: 'zh-CN',
  })
  monitor(mobile)
  stage('Loading the touch view')
  await mobile.goto(url)
  await mobile.locator('.district-pin:not([hidden])').first().waitFor()
  const tap = (name: string) => mobile.getByRole('button', { name, exact: true }).tap()
  await tap('漫游')
  await mobile.locator('.joystick').waitFor()
  await mobile.locator('.walk-hint button').tap()
  await mobile.locator('.source-line').first().waitFor()
  await tap('切换大纲')
  await mobile.locator('aside.expanded').waitFor()
  await mobile.locator('.lookout canvas').waitFor()
  await tap('换个朝向')
  await tap('上一层')
  await mobile.locator('.source-line[data-line="69"].marked').waitFor()
  await tap('离开建筑')
  await tap('退出漫游')
  await tap('从头巡览')
  await tap('暂停')
  assert.equal(await mobile.locator('.toast').count(), 0)
  stage('Testing small portrait and landscape controls')
  await mobile.setViewportSize({ width: 320, height: 568 })
  await mobile.locator('.subject').tap()
  await mobile.locator('.change-heading').waitFor()
  await tap('关闭')
  await mobile.setViewportSize({ width: 568, height: 320 })
  await tap('播放速度')
  const fits = await mobile.locator('.rate .menu').evaluate((el) => el.scrollHeight <= el.clientHeight + 1)
  assert.ok(fits, 'speed choices fit in landscape')
  await tap('2×')
  await mobile.setViewportSize({ width: 390, height: 844 })
  stage('Testing 4,000 buildings at six zoom levels')
  // Index one shared blob under 3,999 paths without creating thousands of worktree files.
  write('large/main.ts', 'export function main(){}\n')
  git('add', 'large')
  const blob = git('rev-parse', ':large/main.ts').toString().trim()
  execFileSync('git', ['-C', dir, 'update-index', '--index-info'], {
    input: Array.from(
      { length: 3999 },
      (_, i) => `100644 ${blob}\tlarge/libs/${i % 160}/unit-${i}.ts\n`,
    ).join(''),
  })
  git('commit', '-qm', 'portrait scale')
  execFileSync('git', ['-C', dir, 'update-index', '--index-info'], {
    input: '100644 ' + blob + '\tlarge/overflow.ts\n',
  })
  git('commit', '-qm', 'more than four thousand')
  git('update-index', '--remove', 'large/overflow.ts')
  git('commit', '-qm', 'back within limit')
  await tap('打开仓库')
  await mobile.locator('#git-path').fill(dir)
  await mobile.locator('#git-scope').fill('large')
  await tap('生成城市')
  const hall = mobile.locator('.place-pin.hall')
  await hall.waitFor()
  assert.match(await mobile.locator('.totals').innerText(), /4,000/)
  for (let k = 0; k < 6; k++) {
    await tap('缩小')
    await mobile.evaluate(
      () =>
        new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
    )
    assert.ok(await hall.isVisible(), 'the city stays on screen at every zoom')
  }
  stage('Resetting and opening city hall')
  await tap('重置视角')
  await hall.tap()
  await mobile.locator('.inspector h2').filter({ hasText: 'main.ts' }).waitFor()
  await tap('关闭详情')
  stage('Reading an oversize historical tree without losing playback')
  await tap('上一次提交')
  await mobile.locator('.overflow-card').filter({ hasText: '4,001' }).waitFor()
  await tap('浏览文件')
  await mobile.locator('.catalog input').fill('overflow.ts')
  await mobile.locator('.catalog button[title="large/overflow.ts"]').tap()
  await mobile.locator('.reader h1').filter({ hasText: 'overflow.ts' }).waitFor()
  await mobile.locator('.source-line').first().waitFor()
  await tap('离开建筑')
  await tap('浏览文件')
  await mobile.locator('.catalog input').fill('main.ts')
  await mobile.locator('.catalog button[title="large/main.ts"]').tap()
  await mobile.locator('.source-line').first().waitFor()
  await tap('切换大纲')
  await tap('历史')
  await mobile.locator('.file-event button').filter({ hasText: 'portrait scale' }).tap()
  await mobile.locator('.needle.pending').waitFor({ state: 'hidden' })
  await mobile.locator('.lookout canvas').waitFor({ state: 'attached' })
  await tap('切换大纲')
  await mobile.waitForFunction(() => {
    const canvas = document.querySelector<HTMLCanvasElement>('.lookout canvas')
    if (!canvas) return false
    const thumb = document.createElement('canvas')
    thumb.width = 32
    thumb.height = 18
    const ctx = thumb.getContext('2d')!
    ctx.drawImage(canvas, 0, 0, 32, 18)
    return new Set(ctx.getImageData(0, 0, 32, 18).data).size > 14
  })
  await tap('离开建筑')
  await tap('下一次提交')
  await mobile.locator('.overflow-card').filter({ hasText: '4,001' }).waitFor()
  await tap('播放历史')
  await hall.waitFor()
  await mobile.locator('.overflow-card').waitFor({ state: 'hidden' })
  assert.match(await mobile.locator('.totals').innerText(), /4,000/)
  await checkPage(mobile)
  stage('Touch workflows complete')
})

test('live desktop motion, animated entry and automatic playback', { timeout: 120_000 }, async (t) => {
  const { browser, url, stage, monitor, checkPage } = await start(t)
  const page = await browser.newPage({
    viewport: { width: 980, height: 640 },
    locale: 'zh-CN',
    reducedMotion: 'no-preference',
  })
  monitor(page)
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  stage('Checking live city motion')
  await page.goto(url)
  await page.locator('.district-pin:not([hidden])').first().waitFor()
  const clip = { x: 50, y: 100, width: 870, height: 340 }
  const still = await page.screenshot({ clip })
  // The camera is parked. The water and traffic should keep moving.
  await page.waitForFunction(
    () =>
      new Promise((resolve) => {
        const start = performance.now()
        const next = (time: number) => (time - start > 350 ? resolve(true) : requestAnimationFrame(next))
        requestAnimationFrame(next)
      }),
  )
  assert.ok(!still.equals(await page.screenshot({ clip })), 'the 3D scene animates at rest')
  stage('Reloading an overview selection without flying into the building')
  // Click the building under the pin, not the pin that focuses the district.
  const core = await button('core').boundingBox()
  assert.ok(core)
  await page.mouse.click(core.x + core.width / 2, core.y + core.height + 43)
  const card = page.locator('.building-card h2')
  const file = await card.innerText()
  const marker = button('helpers')
  const before = await marker.boundingBox()
  assert.ok(before)
  await page.reload()
  await card.filter({ hasText: file }).waitFor()
  assert.deepEqual(await marker.boundingBox(), before, 'the overview stays framed on the same streets')
  await button('关闭详情').click()
  stage('Entering the controller and leaving it')
  await button('漫游').click()
  await page.locator('.walk-hint button').filter({ hasText: 'core.controller.js' }).click()
  await page.locator('.reader h1').filter({ hasText: 'core.controller.js' }).waitFor()
  await page.locator('.source-line').first().waitFor()
  await button('离开建筑').click()
  await button('退出漫游').click()
  stage('Checking playback advances without another click')
  await button('从头巡览').click()
  const slider = page.getByRole('slider')
  await page.waitForFunction(() => {
    const progress = document.querySelector<HTMLInputElement>('input[type=range]')?.valueAsNumber ?? 0
    return progress > 0 && progress < 2802
  })
  await button('暂停').click()
  await page.locator('.needle.pending').waitFor({ state: 'hidden' })
  assert.ok(Number(await slider.inputValue()) > 0)
  await checkPage(page)
  stage('Animated workflows complete')
})

test(
  'cross-branch review, merger history, interface route, restored reader and health layers',
  desktop,
  async (t) => {
    const { dir, git, write } = repository(t)
    write('go.mod', 'module example.test/project\n')
    write(
      'cmd/app/main.go',
      'package main\nimport "example.test/project/app/gateway"\nfunc main(){ start(gateway.Run) }\n',
    )
    write('app/gateway/server.go', 'package gateway\nfunc Run(){}\n')
    write('app/user/handlers.go', 'package user\ntype UserImpl struct{}\nfunc (s *UserImpl) Login(){}\n')
    write(
      'idl/api/user_api.thrift',
      'namespace go user_api\nservice UserAPI {\n UserResponse Login(1:UserRequest req)\n}',
    )
    write(
      'idl/rpc/user.thrift',
      'namespace go user\nservice UserService {\n UserResponse Login(1:UserRequest req)\n}',
    )
    git('add', '-A')
    git('commit', '-qm', 'Initial services')
    git('switch', '-q', '-c', 'gateway')
    write(
      'app/gateway/hertz_handler/user/user_api.go',
      'package user\nfunc Login(){\n userClient.Login()\n}\n',
    )
    write(
      'app/user/handlers.go',
      'package user\ntype UserImpl struct{}\nfunc (s *UserImpl) Login(){\n println("welcome")\n}\n',
    )
    write('kitex_gen/user/user.go', 'package user\n')
    git('add', '-A')
    git('commit', '--author=Service Author <service@example.invalid>', '-qm', 'Wire login')
    git('switch', '-q', 'main')
    git('merge', '--no-ff', '-qm', 'Merge gateway', 'gateway')
    const { browser, url, stage, monitor, checkPage } = await start(t)
    const page = await browser.newPage({
      viewport: { width: 1280, height: 800 },
      reducedMotion: 'reduce',
      locale: 'zh-CN',
    })
    monitor(page)
    const btn = (name: string) => page.getByRole('button', { name, exact: true })
    const wait = (selector: string, text: string) =>
      page.locator(selector).filter({ hasText: text }).first().waitFor()
    await page.goto(url)
    await wait('.totals', '89 建筑')
    await btn('打开仓库').click()
    await page.locator('#git-path').fill(dir)
    await btn('生成城市').click()
    await wait('.totals', '6 建筑')
    stage('Entering a merged commit, returning to the original timeline and comparing exact Git trees')
    await btn('查看合并记录').click()
    await wait('.merge-dialog', '1 个提交')
    await page.locator('.merge-line button').first().click()
    await wait('.subject', 'Wire login')
    await page.reload()
    await wait('.subject', 'Wire login')
    await page.locator('.anchor-back').click()
    await wait('.subject', 'Merge gateway')
    await btn('版本对比').click()
    await wait('.review-list header', '2')
    await btn('A 版').click()
    await btn('变化').click()
    await page.getByLabel('筛选变更').fill('handlers.go')
    await page.locator('.delta-row button').first().click()
    await wait('.diff-line.add', 'welcome')
    await page.reload()
    await wait('.diff-line.add', 'welcome')
    await btn('打开 A 版第 3 行').click()
    await wait('.source-line.marked[data-line="3"]', 'Login(){}')
    await page.reload()
    await wait('.source-line.marked[data-line="3"]', 'Login(){}')
    await btn('离开建筑').click()
    await wait('.diff-line.add', 'welcome')
    await btn('打开 B 版第 4 行').click()
    await wait('.source-line.marked[data-line="4"]', 'welcome')
    await btn('离开建筑').click()
    await wait('.diff-line.add', 'welcome')
    await page.keyboard.press('Escape')
    assert.equal(await page.getByLabel('筛选变更').inputValue(), 'handlers.go')
    await btn('选择版本 A').click()
    await page.getByLabel('对比分支').selectOption('gateway')
    await page.locator('.revision-picker .options button').filter({ hasText: 'Wire login' }).click()
    await wait('.review-list', '两版的可见源码文件相同')
    await btn('选择版本 B').click()
    await page.locator('.revision-picker .options button').filter({ hasText: 'Initial services' }).click()
    await page.locator('.delta-row').filter({ hasText: 'handlers.go' }).locator('button').first().click()
    await btn('打开 A 版第 4 行').click()
    await wait('.source-line.marked[data-line="4"]', 'welcome')
    await wait('.reader footer', 'gateway')
    await btn('离开建筑').click()
    await btn('打开 B 版第 3 行').click()
    await wait('.source-line.marked[data-line="3"]', 'Login(){}')
    await wait('.reader footer', 'main')
    await btn('离开建筑').click()
    await btn('关闭').click()
    await btn('退出对比').click()
    await wait('.subject', 'Initial services')
    await btn('下一次提交').click()
    await wait('.subject', 'Merge gateway')
    stage('Following a route without showing generated client code')
    await btn('城市分析').click()
    await wait('.area-row', '枢纽区')
    await page.getByLabel('查找服务、区域或文件').fill('gateway')
    await page.locator('.area-row').filter({ hasText: '枢纽区' }).click()
    await page.reload()
    await wait('.area-detail', '枢纽区')
    await btn('全部行政区').click()
    assert.equal(await page.getByLabel('查找服务、区域或文件').inputValue(), 'gateway')
    await btn('业务路线').click()
    await btn('两点寻路').click()
    await page.getByLabel('查找起点文件或地标').fill('idl/api/user_api.thrift')
    await page.locator('.planner .lens-row').first().click()
    await page.getByLabel('查找终点文件或地标').fill('app/user/handlers.go')
    await page.locator('.planner .lens-row').first().click()
    await wait('.study-meta', '最短路线 · 4 站')
    await btn('交换起终点').click()
    await wait('.study-meta', '暂无路线')
    await btn('路线列表').click()
    await page.getByLabel('路线类型').selectOption('rpc')
    await page.getByLabel('查找方法或路径').fill('Login')
    await page.locator('.route-row').first().click()
    await wait('.route-type', '4 站')
    await page.locator('.stop-pin').last().waitFor({ state: 'attached' })
    assert.equal(await page.locator('.stop-pin').count(), 4)
    await btn('查看 app/user/handlers.go 第 3 行').click()
    await page.locator('.source-line.marked[data-line="3"]').waitFor()
    await btn('与上一提交比较').click()
    await wait('.diff-line.add', 'welcome')
    await btn('打开 B 版第 4 行').click()
    await wait('.source-line.marked[data-line="4"]', 'welcome')
    await btn('与上一提交比较').click()
    await wait('.diff-line.add', 'welcome')
    await page.keyboard.press('Escape')
    await page.locator('.diff-dialog').waitFor({ state: 'hidden' })
    await page.locator('.source-line.marked[data-line="4"]').waitFor()
    await page.reload()
    await wait('.reader h1', 'handlers.go')
    await page.locator('.source-line.marked[data-line="4"]').waitFor()
    await btn('离开建筑').click()
    await wait('.route-type', '4 站')
    await page.setViewportSize({ width: 390, height: 844 })
    await page
      .waitForFunction(() =>
        [...document.querySelectorAll('.stop-pin')].every((p) => {
          const r = p.getBoundingClientRect()
          return (
            !!r.width &&
            r.top >= document.querySelector('.toolbar')!.getBoundingClientRect().bottom &&
            r.bottom <= document.querySelector('.study')!.getBoundingClientRect().top
          )
        }),
      )
      .catch(async (error) => {
        stage(
          JSON.stringify(
            await page.evaluate(() =>
              [...document.querySelectorAll('.toolbar,.study,.stop-pin')].map((el) => [
                el.className,
                ...['x', 'y', 'width', 'height'].map((k) =>
                  Math.round(el.getBoundingClientRect()[k as keyof DOMRect] as number),
                ),
              ]),
            ),
          ),
        )
        throw error
      })
    stage('Inspecting contributor filters and building age in portrait')
    await btn('路线列表').click()
    assert.equal(await page.getByLabel('路线类型').inputValue(), 'rpc')
    assert.equal(await page.getByLabel('查找方法或路径').inputValue(), 'Login')
    await btn('城市健康').click()
    await page.getByLabel('健康图层').selectOption('authors')
    await wait('.contributor', 'Service Author')
    await page.getByLabel('合并统计').selectOption('main')
    await wait('.study-meta', '1 位贡献者')
    await page.getByLabel('合并统计').selectOption('all')
    await page.locator('.contributor').filter({ hasText: 'Service Author' }).click()
    await wait('.study-meta', '2 栋建筑')
    await page.getByLabel('健康图层').selectOption('age')
    await page.getByLabel('隐藏测试').check()
    await page.getByLabel('筛选建筑').fill('app/user/handlers.go')
    await page.reload()
    await wait('.heat-row', 'handlers.go')
    assert.equal(await page.getByLabel('隐藏测试').isChecked(), true)
    assert.equal(await page.getByLabel('筛选建筑').inputValue(), 'app/user/handlers.go')
    await page.locator('.heat-row').first().click()
    await page.getByTitle('回到建成版本').click()
    await page.locator('.needle.pending').waitFor({ state: 'hidden' })
    await btn('关闭城市分析').click()
    await wait('.totals', '5 建筑')
    await checkPage(page)
  },
)

test(
  'language filter, lazy highlighting and two-way source navigation in a mixed city',
  desktop,
  async (t) => {
    const { dir, write, git } = repository(t)
    write('lib/main.dart', "import 'api.dart' as api;\nvoid main() {\n  api.send();\n}\n")
    write('lib/api.dart', '// utility\nvoid send() {\n  print("sent");\n}\n')
    write('lib/api.g.dart', 'void send() {}\n')
    write('tools/api.py', 'def send(): pass\n')
    write('tools/entry.py', 'from .api import send\nsend()\n')
    write('Main.vb', 'Module Sample\n  Public Sub Render()\n  End Sub\nEnd Module')
    git('add', '-A')
    git('commit', '-qm', 'sources')
    const { browser, url, stage, monitor, checkPage } = await start(t)
    const page = await browser.newPage({
      viewport: { width: 1300, height: 820 },
      locale: 'zh-CN',
      reducedMotion: 'reduce',
    })
    monitor(page)
    const button = (name: string) => page.getByRole('button', { name, exact: true })
    const match = (selector: string, text: string) =>
      page.locator(selector).filter({ hasText: text }).first().waitFor()
    stage('Selecting Dart and following a cross-file call')
    await page.goto(url)
    assert.equal(page.url(), url)
    assert.equal(await page.title(), 'Git 城市')
    await match('.totals', '89 建筑')
    await button('打开仓库').click()
    await page.locator('#git-path').fill(dir)
    await button('生成城市').click()
    await match('.totals', '5 建筑')
    await button('搜索文件').click()
    const filter = page.getByLabel('按编程语言筛选')
    await filter.selectOption('Dart')
    assert.equal(await filter.locator('option:checked').textContent(), 'Dart · 2')
    const choices = page.locator('.search-dialog .options button')
    assert.equal(await choices.count(), 2)
    await choices.filter({ hasText: 'main.dart' }).click()
    await match('.inspector h2', 'main.dart')
    await button('进入建筑').click()
    await match('.reader footer', '语法树')
    await match('.reader .source-line .hljs-keyword', 'import')
    await button('调用').click()
    await page.locator('.reader aside .options button').filter({ hasText: 'api.dart' }).first().click()
    await match('.reader h1', 'api.dart')
    await match('.reader .source-line.marked[data-line="2"]', 'void send')
    await button('调用').click()
    await page.locator('.reader aside .options button').filter({ hasText: 'main.dart' }).first().click()
    await match('.reader .source-line.marked[data-line="3"]', 'api.send')
    await button('离开建筑').click()
    await button('关闭详情').click()
    stage('Checking the filter and the longest label at phone width')
    await page.setViewportSize({ width: 360, height: 780 })
    await button('搜索文件').click()
    await filter.selectOption('Visual Basic .NET')
    assert.ok(await filter.evaluate((el) => el.clientWidth > 175), 'space for the complete language name')
    assert.equal(await choices.count(), 1)
    await page.getByLabel('文件名或目录路径').fill('Other')
    await match('.search-dialog', '没有匹配')
    await page.getByLabel('文件名或目录路径').fill('Main')
    await choices.first().click()
    await match('.inspector h2', 'Main.vb')
    await button('进入建筑').click()
    await match('.reader footer', '规则')
    await match('.reader .source-line .hljs-keyword', 'Module')
    assert.ok(await page.locator('.reader footer').evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
    await checkPage(page)
  },
)

test('construction history, unchanged versions and guided call sites', desktop, async (t) => {
  const { browser, url, stage, monitor, checkPage } = await start(t)
  const page = await browser.newPage({
    viewport: { width: 1280, height: 800 },
    locale: 'zh-CN',
    reducedMotion: 'reduce',
  })
  monitor(page)
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const wait = (locator: string, label: string) =>
    page.locator(locator).filter({ hasText: label }).first().waitFor()
  stage('Jumping to an expansion, checking both adjacent commits and restoring the earlier view')
  await page.goto(url + '#story')
  await wait('.show-title h2', '从 6 栋到 35 栋')
  assert.equal(await page.locator('.story-stop').count(), 8)
  await wait('.show-sha', '4248247')
  await wait('.totals', '35 建筑')
  await button('提交前').click()
  await wait('.show-sha', '98a995d')
  await wait('.totals', '6 建筑')
  await page.reload()
  await wait('.show-title h2', '改动前有 6 栋')
  assert.equal(await button('提交前').getAttribute('aria-pressed'), 'true')
  await button('提交后').click()
  await wait('.totals', '35 建筑')
  await page.keyboard.press('ArrowRight')
  await wait('.show-title h2', '53 栋到 46 栋')
  await button('播放建设史').click()
  await wait('.show-title h2', '引入 TypeScript')
  await button('暂停').click()
  await page.locator('.story-stop').nth(6).click()
  await wait('.show-title h2', 'TypeScript 过半')
  await wait('.show-title p', '45 栋增至 46 栋')
  await wait('.area-pin', 'core.animation.ts')
  await button('提交前').click()
  await wait('.area-pin', 'core.animation.js')
  await button('切换到白天').click()
  await button('切换到夜晚').click()
  await page.locator('.story-stop').nth(5).click()
  await wait('.show-title h2', '版本 4.4.0')
  await button('最近改动').click()
  await page.getByLabel('筛选变更').waitFor()
  await button('退出对比').click()
  await wait('.show-sha', '7ccd4a2')
  stage('Selecting a method with the keyboard, opening both ends and returning to the original stop')
  await button('调用路线').click()
  await wait('.show-title h2', 'Chart.getDatasetMeta')
  await wait('.road-end code', 'chart.getDatasetMeta')
  await page.waitForFunction(() => document.querySelector('.street-line')?.getAttribute('d')?.includes('L'))
  assert.equal(await page.locator('.roof-pin:visible').count(), 2)
  await button('选择路线').click()
  const query = page.getByLabel('搜索调用路线')
  await query.fill('no-known-call-like-this')
  await wait('.route-dialog', '没有匹配')
  await query.fill('src/core')
  await query.press('ArrowDown')
  assert.equal(await query.getAttribute('aria-activedescendant'), 'road-option-1')
  await query.fill('plugin.colors.ts getDatasetMeta')
  await query.press('Enter')
  await page.locator('.route-dialog').waitFor({ state: 'hidden' })
  await page.locator('.road-end').last().click()
  await wait('.marked-row', 'getDatasetMeta(datasetIndex)')
  await button('打开定义文件').click()
  await page.locator('.source-line.marked[data-line="852"]').waitFor()
  await button('离开建筑').click()
  await page.locator('.roof-pin').first().click()
  await button('打开调用文件').click()
  await page.locator('.source-line.marked[data-line="58"]').waitFor()
  await button('离开建筑').click()
  await page.reload()
  await wait('.road-end code', 'chart.getDatasetMeta')
  await button('返回建设史').click()
  await wait('.show-title h2', '版本 4.4.0')
  await button('城市地图').click()
  await button('版本对比').click()
  await button('查看最近一次源码变化').click()
  await page.getByLabel('筛选变更').waitFor()
  await button('退出对比').click()
  await checkPage(page)
})

test(
  'portrait building drawer, landscape route and pedestrian navigation survive a reload',
  touch,
  async (t) => {
    const { browser, url, stage, monitor, checkPage } = await start(t)
    const page = await browser.newPage({
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      isMobile: true,
      locale: 'zh-CN',
      reducedMotion: 'reduce',
    })
    monitor(page)
    const tap = (name: string) => page.getByRole('button', { name, exact: true }).tap()
    const wait = (selector: string, text: string) =>
      page.locator(selector).filter({ hasText: text }).first().waitFor()
    await page.goto(url + '#routes')
    await wait('.road-end', 'L852')
    await page.locator('.road-end').last().tap()
    await wait('.call-samples', 'getDatasetMeta(datasetIndex)')
    await tap('关闭')
    for (const [width, height] of [
      [320, 568],
      [568, 320],
      [844, 390],
      [360, 740],
      [768, 1024],
      [390, 844],
    ]) {
      await page.setViewportSize({ width, height })
      await page.waitForFunction(() => {
        const rect = (selector: string) => document.querySelector(selector)!.getBoundingClientRect()
        const boxes = [...document.querySelectorAll('.roof-pin:not([hidden])')].map((b) =>
          b.getBoundingClientRect(),
        )
        const overlap = (a: DOMRect, b: DOMRect) =>
          a.right > b.left && a.left < b.right && a.bottom > b.top && a.top < b.bottom
        return (
          document.documentElement.scrollWidth <= innerWidth &&
          boxes.length === 2 &&
          !overlap(boxes[0], boxes[1]) &&
          boxes.every(
            (box) =>
              box.width &&
              box.left >= 0 &&
              box.right <= innerWidth &&
              box.top >= rect('.toolbar').bottom &&
              box.bottom <= rect('.road-dock').top &&
              !overlap(box, rect('.map-zoom')) &&
              !overlap(box, rect('.show-title')),
          )
        )
      })
    }
    stage('A touch selection keeps the original building when returning from a single route')
    await tap('城市地图')
    await tap('搜索文件')
    const field = page.getByPlaceholder('输入文件名或目录路径')
    await field.fill('core.controller.js')
    await field.press('Enter')
    await wait('.building-card h2', 'core.controller.js')
    const box = await page.locator('.building-card').boundingBox()
    assert.ok(box && box.height < 180)
    assert.ok(await page.getByRole('button', { name: '下一次提交', exact: true }).isVisible())
    await tap('展开建筑详情')
    await page.locator('.edge-row').first().locator('button').first().tap()
    await page.locator('.road-end').first().waitFor()
    await tap('返回建筑')
    await wait('.building-card h2', 'core.controller.js')
    await tap('漫游')
    await wait('.walk-hint', 'core.controller.js')
    await tap('选择步行目的地')
    const target = page.getByPlaceholder('输入地标、文件名或目录路径')
    await target.fill('plugin.colors.ts')
    await target.press('Enter')
    await wait('.street-goal', 'plugin.colors.ts')
    await wait('.street-hint', '街区')
    await page.reload()
    await wait('.street-goal', 'plugin.colors.ts')
    await page.locator('.walk-hint button').tap()
    await wait('.reader h1', 'core.controller.js')
    await tap('离开建筑')
    await wait('.street-goal', 'plugin.colors.ts')
    await tap('结束导航')
    await tap('退出漫游')
    await page.getByRole('slider').waitFor()
    await checkPage(page)
  },
)
test('call sites, configuration diffs, and source navigation across a rename', desktop, async (t) => {
  const { browser, url, monitor, checkPage } = await start(t)
  const page = await browser.newPage({
    viewport: { width: 1360, height: 830 },
    reducedMotion: 'reduce',
    locale: 'zh-CN',
  })
  monitor(page)
  const btn = (name: string) => page.getByRole('button', { name, exact: true })
  const match = (sel: string, txt: string) => page.locator(sel).filter({ hasText: txt }).first().waitFor()
  await page.goto(url + '#routes')
  await btn('选择路线').click()
  await page.getByLabel('搜索调用路线').fill('controller.bar.js resolveObjectKey helpers.core')
  await match('#road-list [role=option]', 'L335')
  assert.equal(await page.locator('#road-list [role=option]').count(), 2)
  await page.locator('#road-list [role=option]').last().click()
  await match('.road-end', 'L335')
  await btn('城市地图').click()
  // The timeline label updates before a cold historical frame finishes.
  // Opening compare must wait for the selected endpoint.
  let release!: () => void
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  await page.route(
    '**/api/frame',
    async (route) => {
      await gate
      await route.continue()
    },
    { times: 1 },
  )
  await page.locator('.commit .sha').click()
  await page.getByLabel('搜索提交记录').fill('185bb97')
  await page.locator('.log-dialog .options button').filter({ hasText: '185bb97' }).click()
  await match('.commit', '185bb97')
  try {
    assert.ok(await btn('版本对比').isDisabled())
  } finally {
    release()
  }
  await btn('版本对比').click()
  await match('.review-bar', '185bb97')
  await btn('影响').click()
  await match('.impact-tabs', '上游 7')
  await btn('退出对比').click()
  const { dir, git, write } = repository(t)
  write('src/old.ts', 'export function bill(){return 1}\n')
  write('src/alt.ts', 'export function bill(){return 2}\n')
  write('src/order.ts', "import {bill} from '@rate'\nexport function run(){return bill()}\n")
  const config = (key: string) =>
    write('tsconfig.json', JSON.stringify({ compilerOptions: { paths: { '@rate': ['./src/' + key] } } }))
  config('old')
  git('add', '-A')
  git('commit', '-qm', 'first bill')
  git('mv', 'src/old.ts', 'src/new.ts')
  config('new')
  git('add', '-A')
  git('commit', '-qm', 'move bill')
  config('alt')
  git('add', '-A')
  git('commit', '-qm', 'update alias')
  await btn('打开仓库').click()
  await page.locator('#git-path').fill(dir)
  await btn('生成城市').click()
  await match('.subject', 'update alias')
  await btn('版本对比').click()
  await page.locator('.delta-row button').filter({ hasText: 'tsconfig.json' }).click()
  await match('.diff-line.add', 'src/alt')
  await page.keyboard.press('Escape')
  await btn('退出对比').click()
  await btn('搜索文件').click()
  await page.getByPlaceholder('输入文件名或目录路径').fill('new.ts')
  await page.keyboard.press('Enter')
  await btn('进入建筑').click()
  await btn('历史').click()
  await match('.move-path', 'src/old.ts')
  await page.locator('.file-event button').filter({ hasText: 'first bill' }).click()
  await match('.reader h1', 'old.ts')
  await match('.source-line', 'function bill')
  await checkPage(page)
})

test('function graph, repeated calls, touch navigation and A-side impact evidence', desktop, async (t) => {
  const { browser, url, stage, monitor, checkPage } = await start(t)
  const { dir, write, git } = repository(t)
  write('src/fees.ts', 'export function bill(){return 2}\nexport function invoice(){return 5}\n')
  const source = (method: string) =>
    "import {bill,invoice} from './fees'\nexport function order(){return helper()}\nfunction helper(){\n  return " +
    method +
    '()+' +
    method +
    '()\n}\n'
  write('src/cart.ts', source('bill'))
  write('src/index.ts', "import {order} from './cart'\nexport function main(){return order()}\n")
  write('src/index.test.ts', "import {main} from './index'\nmain()\n")
  git('add', '-A')
  git('commit', '-qm', 'bill twice')
  write('src/cart.ts', source('invoice'))
  git('add', '-A')
  git('commit', '-qm', 'use invoice')
  const page = await browser.newPage({
    viewport: { width: 1320, height: 840 },
    reducedMotion: 'reduce',
    locale: 'zh-CN',
  })
  const btn = (name: string) => page.getByRole('button', { name, exact: true })
  const wait = (s: string, label: string) => page.locator(s).filter({ hasText: label }).first().waitFor()
  monitor(page)
  await page.goto(url)
  await btn('打开仓库').click()
  await page.locator('#git-path').fill(dir)
  await btn('生成城市').click()
  await wait('.subject', 'use invoice')
  stage('Walking from a definition to a same-file helper and back')
  await btn('城市分析').click()
  await btn('函数关系').click()
  await page.getByLabel('搜索函数').fill('invoice fees.ts')
  await page.locator('.fn-option').click()
  await wait('.fn-center', 'invoice')
  assert.equal(await page.locator('.fn-sites button').count(), 2)
  await page.locator('.fn-sites button').last().click()
  await wait('.source-line.marked[data-line="4"]', 'invoice()+invoice()')
  await page.keyboard.press('Escape')
  await btn('追踪 helper · src/cart.ts').click()
  await wait('.fn-in', 'order')
  await page.reload()
  await wait('.fn-center', 'helper')
  await btn('上一站').click()
  await wait('.fn-center', 'invoice')
  await btn('查看上游影响').click()
  await page.getByLabel('上游层数').selectOption('3')
  await btn('关联测试 1').click()
  await page.locator('.fn-option').click()
  await wait('.arc-proof', 'order')
  assert.equal(await page.locator('.proof-hop').count(), 4)
  await btn('关闭城市分析').click()
  stage('Comparing methods on an unchanged file pair, retaining a deletion across reload')
  await btn('版本对比').click()
  await wait('.edge-count', '调用文件对 +0 −0')
  await wait('.impact-summary', '函数连线 +2 −2')
  await btn('影响').click()
  await btn('测试 1').click()
  await page.locator('.impact-row').click()
  await wait('.arc-proof', 'main')
  await page.getByLabel('上游层数').selectOption('1')
  await wait('.impact-rows', '未找到关联测试')
  await btn('连线 4').click()
  await page.getByLabel('筛选影响范围').fill('bill')
  await page.locator('.impact-row').first().click()
  await wait('.arc-proof', 'A 版')
  await page.reload()
  await wait('.arc-proof', 'A 版')
  await page.setViewportSize({ width: 375, height: 812 })
  await page.locator('.proof-hop button').first().click()
  await wait('.source-line.marked[data-line="4"]', 'bill()+bill()')
  await page.keyboard.press('Escape')
  await wait('.arc-proof', 'A 版')
  await page.locator('.proof-hop button').last().click()
  await wait('.source-line.marked[data-line="1"]', 'function bill')
  await page.keyboard.press('Escape')
  await btn('退出对比').click()
  await btn('搜索文件').click()
  await page.getByPlaceholder('输入文件名或目录路径').fill('fees.ts')
  await page.keyboard.press('Enter')
  await btn('函数关系').click()
  await wait('.fn-option', 'bill')
  await page.locator('.fn-option').filter({ hasText: 'bill' }).click()
  await wait('.fn-center', 'bill')
  for (const [width, height] of [
    [320, 620],
    [390, 844],
    [740, 360],
    [1360, 840],
  ]) {
    await page.setViewportSize({ width, height })
    assert.equal(
      await page
        .locator('.study header,.fn-center')
        .evaluateAll((nodes) => nodes.every((n) => n.scrollWidth <= n.clientWidth + 1)),
      true,
    )
  }
  await checkPage(page)
})

test(
  'a local city refreshes saved files, preserves a reading session and closes the preview',
  desktop,
  async (t) => {
    const { browser, url, stage, monitor, checkPage } = await start(t)
    const { dir, write, git } = repository(t)
    const cost = (n: number) => write('price.ts', 'export function price(){return ' + n + '}\n')
    cost(1)
    write('cart.ts', "import {price} from './price'\nexport function cart(){return price()}\n")
    write('.gitignore', 'ignored.ts')
    git('add', '-A')
    git('commit', '-qm', 'first prices')
    git('branch', 'previous')
    cost(2)
    git('add', 'price.ts')
    cost(3)
    write('ignored.ts', 'const skipped=5')
    write('code.gen.ts', 'const auto=5')
    const page = await browser.newPage({
      viewport: { width: 1310, height: 820 },
      reducedMotion: 'reduce',
      locale: 'zh-CN',
    })
    monitor(page)
    const btn = (name: string) => page.getByRole('button', { name, exact: true })
    const wait = (s: string, label: string) => page.locator(s).filter({ hasText: label }).first().waitFor()
    await page.goto(url)
    await btn('打开仓库').click()
    assert.equal(await btn('工作区预览').count(), 0)
    await page.locator('#git-path').fill(dir)
    await btn('生成城市').click()
    await wait('.subject', 'first prices')
    await btn('工作区预览').click()
    await btn('开启工作区预览').click()
    await wait('.workspace-trigger', '实时预览')
    await wait('.totals', '2 建筑')
    await btn('版本对比').click()
    await page.locator('.delta-row button').filter({ hasText: 'price.ts' }).click()
    await wait('.diff-line.add', 'return 3')
    await wait('.diff-line.remove', 'return 2')
    await page.keyboard.press('Escape')
    stage('Opening the opposite branch of a workspace diff and coming back')
    await btn('选择版本 A').click()
    await page.getByLabel('对比分支').selectOption('previous')
    await page.locator('.revision-picker .options button').filter({ hasText: 'first prices' }).click()
    await page.locator('.delta-row button').filter({ hasText: 'price.ts' }).click()
    await wait('.diff-line.remove', 'return 1')
    await btn('打开 A 版第 1 行').click()
    await wait('.source-line.marked', 'return 1')
    await btn('离开建筑').click()
    await wait('.diff-line.add', 'return 3')
    await btn('打开 A 版第 1 行').click()
    await wait('.source-line.marked', 'return 1')
    await page.reload()
    await wait('.source-line.marked', 'return 1')
    await btn('离开建筑').click()
    await wait('.diff-line.add', 'return 3')
    await page.keyboard.press('Escape')
    await btn('退出对比').click()
    stage('Creating and deleting files in an open city')
    write('news.ts', 'export const local = 5')
    await wait('.totals', '3 建筑')
    await btn('工作区预览').click()
    await btn('暂停自动刷新').click()
    await wait('.workspace-trigger', '已暂停')
    rmSync(join(dir, 'news.ts'))
    await page.reload()
    await wait('.workspace-trigger', '已暂停')
    await wait('.totals', '2 建筑')
    write('fresh.ts', 'export const local = 5')
    await btn('工作区预览').click()
    await btn('立即刷新').click()
    await wait('.totals', '3 建筑')
    await btn('工作区预览').click()
    await btn('恢复自动刷新').click()
    await btn('工作区预览').click()
    await btn('查看 HEAD 到工作区的影响').click()
    await wait('.impact-rows', 'cart.ts')
    await wait('.impact-rows', 'fresh.ts')
    await page.locator('.impact-row').filter({ hasText: 'price.ts' }).click()
    await btn('只看这栋楼的影响').click()
    await btn('分析全部改动').waitFor()
    assert.equal(await page.locator('.impact-row').filter({ hasText: 'fresh.ts' }).count(), 0)
    await wait('.impact-rows', 'cart.ts')
    await btn('分析全部改动').click()
    await wait('.impact-rows', 'fresh.ts')
    await page.locator('.impact-row').filter({ hasText: 'cart.ts' }).click()
    await page.locator('.proof-hop button').last().click()
    await wait('.source-line.marked', 'return 3')
    cost(4)
    await page.keyboard.press('Escape')
    await wait('.arc-proof', 'price.ts')
    await btn('退出对比').click()
    await page.waitForResponse((r) => r.url().endsWith('/api/workspace') && r.ok())
    await btn('工作区预览').click()
    await page.locator('.workspace-dialog nav button').filter({ hasText: '暂存区' }).click()
    await wait('.commit .sha', '暂存区')
    await btn('版本对比').click()
    await page.locator('.delta-row button').filter({ hasText: 'price.ts' }).click()
    await wait('.diff-line.add', 'return 2')
    await wait('.diff-line.remove', 'return 1')
    await page.keyboard.press('Escape')
    await btn('退出对比').click()
    stage('Following a new HEAD, then switching back to committed history')
    git('add', '-A')
    git('commit', '-qm', 'latest prices')
    await page.setViewportSize({ width: 375, height: 812 })
    await page.waitForFunction(() => document.querySelector('.track input')?.getAttribute('max') === '3')
    await btn('工作区预览').click()
    await btn('关闭预览').click()
    await wait('.subject', 'latest prices')
    assert.equal(await page.locator('.track input').getAttribute('max'), '1')
    assert.equal(git('status', '--porcelain').toString(), '')
    await checkPage(page)
  },
)
