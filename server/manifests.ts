import { posix } from 'node:path'
import { parse as toml } from 'smol-toml'
import { base, folder } from '../shared/model.ts'
import { boundedSet } from '../shared/cache.ts'
import { pathResolver, type PathResolver } from './paths.ts'
import type { git as runGit, readBlobs as fetchBlobs } from './git.ts'

export type Packages = Map<string, Map<string, string>>
export interface Manifests {
  packages?: Packages
  modules: Map<string, string>
  entries: Set<string>
  resolve?: PathResolver
}

const manifestTypes = [
  ['go.mod', /\.go$/i],
  ['package.json', /\.(?:[cm]?[jt]sx?|vue|svelte|astro|es6?)$/i],
  ['pyproject.toml', /\.py[wi]?$/i],
  ['Cargo.toml', /\.rs$/i],
  ['pubspec.yaml', /\.dart$/i],
] as const
const scriptConfigs = ['tsconfig.json', 'tsconfig.base.json', 'jsconfig.json']
export const manifestNames = [...manifestTypes.map(([name]) => name), ...scriptConfigs]

export function manifestFor(path: string) {
  return manifestTypes.find(([, pattern]) => pattern.test(path))?.[0]
}

export function manifestGroup(path: string) {
  const name = base(path)
  return scriptConfigs.includes(name) ? 'package.json' : name
}

function fields(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
}

function readPackage(
  name: string,
  raw: string,
  packages: Packages,
  entries: Set<string>,
  paths: Set<string>,
) {
  const dir = folder(name)
  function remember(lang: string, id: string) {
    if (!packages.has(lang)) packages.set(lang, new Map())
    packages.get(lang)!.set(dir, id)
  }
  function entry(rel: unknown) {
    if (typeof rel !== 'string' || posix.isAbsolute(rel) || posix.normalize(rel).startsWith('../')) return
    const path = posix.join(dir, rel)
    if (paths.has(path)) entries.add(path)
  }
  if (base(name) === 'pubspec.yaml') {
    const pkg = /^name:[ \t]*['"]?([a-zA-Z_]\w*)['"]?[ \t]*(?:#.*)?$/m.exec(raw)?.[1]
    if (pkg) remember('Dart', pkg)
    return
  }
  try {
    const cfg = toml(raw)
    if (base(name) === 'Cargo.toml') {
      const pkg = fields(cfg.package).name
      const id = fields(cfg.lib).name ?? pkg
      if (typeof id === 'string') remember('Rust', id.replaceAll('-', '_'))
      if (Array.isArray(cfg.bin)) for (const bin of cfg.bin) entry(fields(bin).path)
    } else {
      remember('Python', '')
      const project = fields(cfg.project)
      const poetry = fields(fields(cfg.tool).poetry)
      for (const group of [project.scripts, project['gui-scripts'], poetry.scripts]) {
        for (const ref of Object.values(fields(group))) {
          if (typeof ref !== 'string' || !/^[\w.]+:/.test(ref)) continue
          const stem = ref.split(':')[0].replaceAll('.', '/')
          for (const prefix of ['', 'src/']) {
            entry(prefix + stem + '.py')
            entry(prefix + stem + '/__init__.py')
          }
        }
      }
    }
  } catch {
    // A partial manifest is common while scrubbing history.
  }
}

function packageEntries(raw: string) {
  const names: string[] = []
  try {
    const pkg = JSON.parse(raw)
    const add = (value: unknown) => {
      if (typeof value === 'string') names.push(value)
    }
    if (pkg?.bin && typeof pkg.bin === 'object') Object.values(pkg.bin).forEach(add)
    else add(pkg?.bin)
    add(pkg?.main)
    add(pkg?.module)
    add(pkg?.exports?.['.'] ?? pkg?.exports)
  } catch {
    // A malformed manifest in an unfinished commit doesn't prevent reading its files.
  }
  return names
}

/** Resolve committed and virtual snapshots with exactly the same list of ancestor manifests. */
export async function manifestSet(
  paths: string[],
  lookup: (list: string[]) => Promise<Map<string, string>>,
): Promise<Manifests> {
  const modules = new Map<string, string>(),
    entries = new Set<string>()
  const packages: Packages = new Map(),
    sources = new Set(paths)
  const wanted = new Set<string>()
  for (const path of paths) {
    const type = manifestFor(path)
    if (!type || /[\r\n]/.test(path)) continue
    for (let dir = folder(path); ; dir = folder(dir)) {
      const name = posix.join(dir, type)
      if (wanted.has(name)) break
      wanted.add(name)
      if (type === 'package.json') for (const file of scriptConfigs) wanted.add(posix.join(dir, file))
      if (dir === '.') break
    }
  }
  if (!wanted.size) return { modules, entries }

  const bodies = await lookup([...wanted])
  const configs = new Map<string, string>()
  for (const [name, raw] of bodies) {
    if (!raw) continue
    const dir = folder(name)
    if (name.endsWith('go.mod')) {
      const mod = /^\s*module\s+"?([^"\s]+)"?/m.exec(raw)?.[1]
      if (mod) modules.set(dir, mod)
    } else if (['Cargo.toml', 'pubspec.yaml', 'pyproject.toml'].includes(base(name))) {
      readPackage(name, raw, packages, entries, sources)
    } else if (!name.endsWith('package.json')) {
      configs.set(name, raw)
    } else {
      for (const rel of packageEntries(raw)) {
        const clean = posix.normalize(rel)
        if (!clean.startsWith('../') && !posix.isAbsolute(clean)) entries.add(posix.join(dir, clean))
      }
    }
  }

  return { modules, entries, packages, resolve: configs.size ? pathResolver(configs) : undefined }
}

/** Only metadata in the selected commit counts, including when a scope starts
 * below a module root. Limit lookups to directories with actual source files. */
export function manifestReader(root: string, git: typeof runGit, readBlobs: typeof fetchBlobs) {
  const cache = new Map<string, string>()
  return async (commit: string, paths: string[]): Promise<Manifests> => {
    return manifestSet(paths, async (list) => {
      const query = list.map((name) => commit + ':' + name).join('\n') + '\n'
      const results = (
        await git(root, ['cat-file', '--batch-check=%(objectname) %(objecttype) %(objectsize)'], query)
      )
        .toString()
        .split('\n')
      const ids = new Map<string, string>()
      for (const [i, name] of list.entries()) {
        const match = /^([a-f0-9]{40}(?:[a-f0-9]{24})?) blob (\d+)$/.exec(results[i])
        if (match && Number(match[2]) <= 256 * 1024) ids.set(name, match[1])
      }
      const missing = [...new Set([...ids.values()].filter((id) => !cache.has(id)))]
      const data = await readBlobs(root, missing)

      const bodies = new Map<string, string>()
      for (const [name, id] of ids) {
        const body = data.get(id) ?? cache.get(id)
        if (body !== undefined) bodies.set(name, body)
      }
      for (const [id, raw] of data) boundedSet(cache, id, raw, 128)
      return bodies
    })
  }
}
