import { createServer } from 'node:http'
import { execFile } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { readdirSync, statSync } from 'node:fs'
import { extname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { api } from './api.ts'

const args = process.argv.slice(2)
const dev = args.includes('--dev')
const port = Number(process.env.PORT || (dev ? 5178 : 4178))
if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('请提供有效的 PORT 端口号。')
const openBrowser = process.platform === 'darwin' && args.includes('--open')
const arg = args.find((p) => !p.startsWith('--'))
const root = fileURLToPath(new URL('..', import.meta.url))
const dist = join(root, 'dist', 'client')
const services = api(arg && resolve(arg))
const mime: Record<string, string> = {
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.html': 'text/html; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
}
function needsClientBuild() {
  const built = statSync(join(dist, 'index.html'), { throwIfNoEntry: false })?.mtimeMs
  if (!built) return true
  // Reuse the client across launches, including offline use. An upgrade must
  // not serve a stale reader against the new server's language metadata.
  const newer = (path: string) =>
    (statSync(join(root, path), { throwIfNoEntry: false })?.mtimeMs ?? 0) > built
  return (
    ['package-lock.json', 'index.html', 'vite.config.ts'].some(newer) ||
    ['src', 'shared', 'public'].some((directory) =>
      readdirSync(join(root, directory), { recursive: true, encoding: 'utf8' }).some((path) =>
        newer(join(directory, path)),
      ),
    )
  )
}
if (!dev && needsClientBuild()) await (await import('vite')).build({ root })
const server = createServer(async (req, res) => {
  const bound = req.socket.localPort
  if (![`127.0.0.1:${bound}`, `localhost:${bound}`].includes(req.headers.host ?? '')) {
    res.writeHead(403).end()
    return
  }
  res.setHeader('X-Git-City', '1')
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('X-Frame-Options', 'DENY')
  res.setHeader('Referrer-Policy', 'no-referrer')
  if (req.url?.startsWith('/api/')) return services(req, res)
  if (vite) return vite.middlewares(req, res)
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'",
  )
  const path = req.url?.split('?')[0] || '/'
  const file = path === '/' ? '/index.html' : path
  if (
    !/^\/(?:assets\/)?[\w.-]+\.[a-z0-9]+$/i.test(file) ||
    !mime[extname(file)] ||
    !['GET', 'HEAD'].includes(req.method ?? '')
  ) {
    res.writeHead(404).end()
    return
  }
  try {
    const data = await readFile(join(dist, file))
    res.setHeader('Content-Type', mime[extname(file)])
    res.setHeader(
      'Cache-Control',
      file.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
    )
    res.end(data)
  } catch {
    res.writeHead(404).end()
  }
})

const vite = dev
  ? await (
      await import('vite')
    ).createServer({
      root,
      server: { middlewareMode: true, hmr: { server }, cors: false },
    })
  : null

function launch(port: number) {
  const url = `http://127.0.0.1:${port}/`
  console.log('Git 城市  ' + url)
  if (openBrowser)
    execFile('/usr/bin/open', [url], (err) => {
      if (err) console.warn('请在浏览器中打开上面的本机地址。')
    })
}

server.on('error', async (err: NodeJS.ErrnoException) => {
  if (err.code === 'EADDRINUSE' && openBrowser && !arg) {
    // Double-clicking the launcher again can use an existing local preview.
    const response = await fetch(`http://127.0.0.1:${port}/`, {
      method: 'HEAD',
      redirect: 'error',
      signal: AbortSignal.timeout(1200),
    }).catch(() => null)
    if (response?.ok && response.headers.get('X-Git-City') === '1') return launch(port)
  }
  console.error(`无法启动本地服务（${err.message}）。可指定其他端口，例如 PORT=4190 npm start`)
  process.exitCode = 1
})
server.listen(port, '127.0.0.1', () => {
  const address = server.address()
  if (address && typeof address === 'object') launch(address.port)
})
