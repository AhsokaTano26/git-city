import { posix } from 'node:path'
import { folder } from '../shared/model.ts'
import { boundedSet } from '../shared/cache.ts'
import { pathResolver, type PathResolver } from './paths.ts'
import type { git as runGit, readBlobs as fetchBlobs } from './git.ts'

export interface Manifests {
  modules: Map<string, string>
  entries: Set<string>
  resolve?: PathResolver
}

export function manifestFor(path: string) {
  return path.endsWith('.go')
    ? 'go.mod'
    : /\.(?:[cm]?[jt]sx?|vue|svelte|astro)$/.test(path)
      ? 'package.json'
      : null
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

/** Only metadata in the selected commit counts, including when a scope starts
 * below a module root. Limit lookups to directories with actual source files. */
export function manifestReader(root: string, git: typeof runGit, readBlobs: typeof fetchBlobs) {
  const cache = new Map<string, string>()
  return async (commit: string, paths: string[]): Promise<Manifests> => {
    const modules = new Map<string, string>(),
      entries = new Set<string>()
    const wanted = new Set<string>()
    for (const path of paths) {
      const type = manifestFor(path)
      if (!type || /[\r\n]/.test(path)) continue
      for (let dir = folder(path); ; dir = folder(dir)) {
        const name = posix.join(dir, type)
        if (wanted.has(name)) break
        wanted.add(name)
        if (type === 'package.json') {
          wanted.add(posix.join(dir, 'tsconfig.json'))
          wanted.add(posix.join(dir, 'jsconfig.json'))
          wanted.add(posix.join(dir, 'tsconfig.base.json'))
        }
        if (dir === '.') break
      }
    }
    if (!wanted.size) return { modules, entries }
    const list = [...wanted]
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
    const configs = new Map<string, string>()
    for (const [name, id] of ids) {
      const raw = data.get(id) ?? cache.get(id)
      if (!raw) continue
      const dir = folder(name)
      if (name.endsWith('go.mod')) {
        const mod = /^\s*module\s+"?([^"\s]+)"?/m.exec(raw)?.[1]
        if (mod) modules.set(dir, mod)
      } else if (!name.endsWith('package.json')) {
        configs.set(name, raw)
      } else {
        for (const rel of packageEntries(raw)) {
          const clean = posix.normalize(rel)
          if (!clean.startsWith('../') && !posix.isAbsolute(clean)) entries.add(posix.join(dir, clean))
        }
      }
    }
    for (const [id, raw] of data) boundedSet(cache, id, raw, 128)
    return { modules, entries, resolve: configs.size ? pathResolver(configs) : undefined }
  }
}
