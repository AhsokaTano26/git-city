import type { IncomingMessage, ServerResponse } from 'node:http'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { gzipSync } from 'node:zlib'
import { City } from './city.ts'
import { demoProject, demoStart } from './demo.ts'
import { localProject, UserError } from './git.ts'
import type { OpenOptions } from '../shared/model.ts'
import { Review } from './review.ts'
import { Workspace } from './workspace.ts'
import type { Endpoint, Period } from '../shared/review.ts'

interface Input extends OpenOptions {
  index?: number
  line?: number
  left?: Endpoint
  right?: Endpoint
  oldPath?: string
  query?: string
  offset?: number
  period?: Period
  includeMerged?: boolean
}

async function readRequest(req: IncomingMessage): Promise<Input> {
  let body = ''
  req.setEncoding('utf8')
  for await (const chunk of req) {
    if (body.length + chunk.length > 16384) throw new UserError('请求太长。')
    body += chunk
  }
  let data
  try {
    data = JSON.parse(body)
  } catch {
    throw new UserError('请求格式不正确。')
  }
  if (!data || Array.isArray(data) || typeof data !== 'object') throw new UserError('请求格式不正确。')
  for (const key of ['path', 'scope', 'branch', 'session', 'anchor', 'commit', 'oldPath', 'query']) {
    if (data[key] !== undefined && typeof data[key] !== 'string') throw new UserError('参数格式不正确。')
  }
  for (const key of ['index', 'offset', 'line'])
    if (data[key] !== undefined && (!Number.isSafeInteger(data[key]) || data[key] < 0))
      throw new UserError('索引无效。')
  if (data.live !== undefined && typeof data.live !== 'boolean') throw new UserError('参数格式不正确。')
  if (data.includeMerged !== undefined && typeof data.includeMerged !== 'boolean')
    throw new UserError('参数格式不正确。')
  if (data.period !== undefined && ![0, 30, 90].includes(data.period)) throw new UserError('统计范围无效。')
  if (data.theme !== undefined && !['auto', 'general', 'harbor'].includes(data.theme))
    throw new UserError('未识别的城市主题。')
  return data
}

export function api(initialPath?: string) {
  const sessions = new Map<string, City>()
  const reviews = new WeakMap<City, Review>()
  const previews = new WeakMap<City, Workspace>()
  function register(city: City, workspace?: Workspace) {
    if (sessions.has(city.revision.session)) return
    if (workspace) {
      previews.set(city, workspace)
      // A busy editor must not evict all the other tabs' sessions.
      const previous = [...sessions].filter(([, other]) => previews.get(other) === workspace)
      if (previous.length >= 2) sessions.delete(previous[0][0])
    }
    reviews.set(city, new Review(city))
    if (sessions.size >= 6) sessions.delete(sessions.keys().next().value!)
    sessions.set(city.revision.session, city)
  }
  function getSession(id?: string) {
    const city = id && sessions.get(id)
    if (!city) throw new UserError('仓库会话已过期，请重新打开仓库。')
    sessions.delete(city.revision.session)
    sessions.set(city.revision.session, city)
    return city
  }

  async function handle(url: string, data: Input) {
    if (url === '/api/pick') {
      if (process.platform !== 'darwin') throw new UserError('请手动输入仓库路径。')
      const result = await promisify(execFile)(
        '/usr/bin/osascript',
        ['-e', 'POSIX path of (choose folder with prompt "选择本地 Git 仓库")'],
        { timeout: 120000 },
      ).catch(() => null)
      return { path: result?.stdout.trim() || '' }
    }
    if (url === '/api/open') {
      const path = data.path ?? initialPath
      const source = data.session ? getSession(data.session) : undefined
      const previous = source && (previews.get(source)?.base ?? source)
      const project = previous
        ? previous.project
        : data.demo || path === undefined
          ? await demoProject()
          : await localProject(path, data.scope)
      const branch = data.branch ?? project.current
      const theme = data.theme ?? previous?.revision.theme
      const reuse =
        previous &&
        !data.anchor &&
        !previous.revision.anchor &&
        branch === previous.revision.branch &&
        theme === previous.revision.theme
      const base = reuse ? previous : await City.open(project, branch, theme, data.anchor)
      const workspace = data.live ? new Workspace(base) : undefined
      const city = workspace ? await workspace.refresh() : base
      const revision = city.revision
      // Open the built-in tour at the 4.4.0 release, with room to explore in both directions.
      const tour = revision.demo && !data.branch ? revision.commits.findIndex((c) => c.id === demoStart) : -1
      const requested = data.commit
        ? revision.commits.findIndex(
            (c) => c.id === data.commit || (c.preview && data.commit!.startsWith(c.preview + '-')),
          )
        : -1
      const frame = await city.frame(
        requested >= 0 ? requested : tour >= 0 ? tour : revision.commits.length - 1,
      )
      register(city, workspace)
      return {
        revision,
        frame,
        initialPath: !revision.demo && !previous && !data.path ? initialPath : undefined,
      }
    }
    const city = getSession(data.session)
    if (url === '/api/workspace') {
      const workspace = previews.get(city)
      const role = city.revision.commits[data.index ?? -1]?.preview
      if (!workspace || !role) throw new UserError('请先进入暂存区或工作区。')
      const next = await workspace.refresh()
      if (next === city) return { unchanged: true }
      const revision = next.revision
      const frame = await next.frame(revision.commits.length - (role === 'index' ? 2 : 1))
      register(next, workspace)
      return { revision, frame }
    }
    const review = reviews.get(city)!
    if (url === '/api/versions')
      return (await review.branch(data.branch ?? city.revision.branch, data.anchor)).revision.commits
    if (url === '/api/merge') return review.merged(data.index ?? -1)
    if (url === '/api/compare') return review.compare(data.left!, data.right!)
    if (url === '/api/diff') return review.diff(data.left!, data.right!, data.path ?? '', data.oldPath)
    if (url === '/api/catalog') return city.catalog(data.index ?? -1, data.query ?? '', data.offset ?? 0)
    if (url === '/api/activity')
      return review.insights(data.index ?? -1, data.period ?? 0, !!data.includeMerged)
    if (url === '/api/frame') return city.frame(data.index ?? -1)
    if (url === '/api/file-history') return city.fileHistory(data.path ?? '', data.index)
    if (url === '/api/excerpt') return city.excerpt(data.index ?? -1, data.path ?? '', data.line ?? 0)
    if (url === '/api/source') return city.source(data.index ?? -1, data.path ?? '')
    throw new UserError('接口不存在。')
  }

  return async function serve(req: IncomingMessage, res: ServerResponse) {
    res.setHeader('Content-Type', 'application/json; charset=utf-8')
    res.setHeader('Cache-Control', 'no-store')
    const origin = 'http://' + req.headers.host
    if (
      req.method !== 'POST' ||
      req.headers.origin !== origin ||
      req.headers['content-type']?.split(';')[0] !== 'application/json'
    ) {
      res.writeHead(403).end(JSON.stringify({ error: '请从本机 Git 城市页面访问。' }))
      return
    }
    try {
      const output = JSON.stringify(await handle(req.url!, await readRequest(req)))
      if (output.length > 8192 && /\bgzip\b/.test(req.headers['accept-encoding'] ?? '')) {
        res.setHeader('Content-Encoding', 'gzip')
        res.end(gzipSync(output, { level: 3 }))
      } else res.end(output)
    } catch (e) {
      if (!(e instanceof UserError)) console.error(e)
      res.writeHead(e instanceof UserError ? 400 : 500)
      res.end(JSON.stringify({ error: e instanceof UserError ? e.message : '处理失败，请检查服务日志。' }))
    }
  }
}
