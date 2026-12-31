import ts from 'typescript'
import { posix } from 'node:path'
import { folder } from '../shared/model.ts'

interface Pattern {
  prefix: string
  suffix: string
  star: boolean
  targets: string[]
}
interface Config {
  base?: string
  paths?: Pattern[]
}
const inRepo = (p: string) => p !== '..' && !p.startsWith('../') && !posix.isAbsolute(p)
const join = (dir: string, p: string) => (posix.isAbsolute(p) ? p : posix.join(dir, p))

/** Read JSONC as data. A config can only extend a file present at the same Git revision. */
export function pathResolver(sources: Map<string, string>) {
  const memo = new Map<string, Config>()
  function compile(name: string, depth = 0): Config {
    const raw = sources.get(name)
    if (!raw || depth >= 12) return {}
    if (memo.has(name)) return memo.get(name)!
    memo.set(name, {})
    const dir = folder(name)
    const parsed = ts.parseConfigFileTextToJson(name, raw)
    if (parsed.error || !parsed.config) return {}
    const { extends: parent, compilerOptions: o } = parsed.config
    const config: Config = {}
    for (const base of Array.isArray(parent) ? parent : [parent]) {
      if (typeof base !== 'string' || !base.startsWith('.')) continue
      const path = join(dir, base)
      if (!inRepo(path)) continue
      const src = [path, path + '.json', posix.join(path, 'tsconfig.json')].find((k) => sources.has(k))
      if (src) Object.assign(config, compile(src, depth + 1))
    }
    if (typeof o?.baseUrl === 'string') config.base = join(dir, o.baseUrl)
    if (o?.paths && typeof o.paths === 'object') {
      const patterns: Pattern[] = []
      for (const [key, paths] of Object.entries(o.paths)) {
        if (!Array.isArray(paths) || key.split('*').length > 2) continue
        const [prefix, suffix = ''] = key.split('*')
        const targets = paths
          .filter((p): p is string => typeof p === 'string')
          .map((p) => join(config.base ?? dir, p))
        patterns.push({ prefix, suffix, star: key.includes('*'), targets })
      }
      config.paths = patterns.sort(
        (a, b) => Number(a.star) - Number(b.star) || b.prefix.length - a.prefix.length,
      )
    }
    memo.set(name, config)
    return config
  }
  return (file: string, spec: string, lookup: (key: string) => string | undefined) => {
    for (let dir = folder(file); ; dir = folder(dir)) {
      const key = ['tsconfig.json', 'jsconfig.json']
        .map((n) => posix.join(dir, n))
        .find((n) => sources.has(n))
      if (key) {
        const cfg = compile(key)
        const pattern = cfg.paths?.find((p) =>
          p.star
            ? spec.length >= p.prefix.length + p.suffix.length &&
              spec.startsWith(p.prefix) &&
              spec.endsWith(p.suffix)
            : spec === p.prefix,
        )
        if (pattern) {
          const part = spec.slice(pattern.prefix.length, spec.length - pattern.suffix.length)
          for (const target of pattern.targets) {
            const resolved = posix.normalize(target.replace('*', () => part))
            const found = inRepo(resolved) && lookup(resolved)
            if (found) return found
          }
          // A configured mapping is authoritative, even outside the selected scope.
          return null
        }
        if (cfg.base) {
          const absolute = join(cfg.base, spec)
          if (inRepo(absolute) && lookup(absolute)) return lookup(absolute)
        }
        break
      }
      if (dir === '.') break
    }
    return undefined
  }
}
export type PathResolver = ReturnType<typeof pathResolver>
