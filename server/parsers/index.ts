import { posix } from 'node:path'
import type { Parsed, Usage } from '../analysis.ts'
import type { Packages } from '../manifests.ts'
import { base, folder, type SourceFile, type OutlineItem } from '../../shared/model.ts'
import { isTest } from '../../shared/zoning.ts'

export const native = new Set(['C', 'C++', 'Objective-C'])
export const jvm = new Set(['Java', 'Kotlin', 'Scala', 'Groovy'])
export const dotnet = new Set(['C#', 'F#', 'Visual Basic .NET'])
export const styles = new Set(['CSS', 'SCSS', 'Less'])
export const header = /\.(?:h|hh|hpp|hxx|h\+\+|cuh|inl|ipp|tpp)$/i
const lowered = new Set([
  'SQL',
  'PowerShell',
  'VBA',
  'Visual Basic .NET',
  'Fortran',
  'Delphi',
  'Ada',
  'COBOL',
  'Batch',
  'Lisp',
  'VBScript',
  'PHP',
])
export const fold = (lang: string, id: string) => (lowered.has(lang) ? id.toLowerCase() : id)
export const family = (lang: string) =>
  native.has(lang)
    ? 'native'
    : jvm.has(lang)
      ? 'jvm'
      : dotnet.has(lang)
        ? 'dotnet'
        : styles.has(lang)
          ? 'styles'
          : lang
export const stem = (path: string) => path.replace(/\.[^./]+$/, '')
export function* parents(path: string) {
  for (let dir = folder(path); ; dir = folder(dir)) {
    yield dir
    if (dir === '.') break
  }
}
export function swiftModule(path: string) {
  return /(?:^|\/)Sources\/([^/]+)\//.exec(path)?.[1] ?? folder(path)
}

export interface Definition {
  path: string
  item: OutlineItem
  prototype: boolean
}
export interface Import extends Usage {
  path: string
}

function add<T>(map: Map<string, T[]>, key: string, value: T) {
  if (!map.has(key)) map.set(key, [])
  map.get(key)!.push(value)
}
export const canUse = (from: string, to: string) => from !== to && (!isTest(to) || isTest(from))

/** Every index is specific to a single frame. A key has a language family as
 * well as a name: a Java import must never land on a Python or C# file. */
export class Symbols {
  files = new Map<string, SourceFile>()
  packages: Packages
  private names = new Map<string, Set<string>>()
  private definitions = new Map<string, Definition[]>()
  private roots = new Map<string, string>()
  private implementations = new Map<string, string[]>()
  constructor(files: SourceFile[], parsed: Map<string, Parsed>, packages: Packages = new Map()) {
    this.packages = packages
    for (const file of files) {
      this.files.set(file.path, file)
      const { language: lang, path } = file
      if (['JavaScript', 'TypeScript', 'Vue', 'Svelte', 'Astro', 'Thrift', 'Protobuf'].includes(lang))
        continue
      const info = parsed.get(path)!
      const namespace = info.namespace ?? ''
      const mod = stem(base(path))
      const prefix =
        lang === 'Swift'
          ? swiftModule(path)
          : lang === 'OCaml'
            ? mod.charAt(0).toUpperCase() + mod.slice(1)
            : namespace
      const expose = (id: string) => {
        if (!id) return
        const key = this.key(lang, id)
        if (!this.names.has(key)) this.names.set(key, new Set())
        this.names.get(key)!.add(path)
      }
      if (prefix) expose(prefix)
      if (lang === 'Gleam')
        expose(
          stem(path)
            .replace(/^.*?src\//, '')
            .replaceAll('/', '.'),
        )
      const aware =
        jvm.has(lang) ||
        dotnet.has(lang) ||
        [
          'PHP',
          'Swift',
          'SQL',
          'Elixir',
          'Erlang',
          'Julia',
          'Haskell',
          'Fortran',
          'Ada',
          'Delphi',
          'GDScript',
          'Clojure',
          'Elm',
          'Gleam',
          'Perl',
          'COBOL',
          'VBA',
          'OCaml',
        ].includes(lang)
      info.outline.forEach((item, i) => {
        if (info.nested?.has(i)) return
        add(this.definitions, path + '\0' + fold(lang, item.name), {
          path,
          item,
          prototype: info.prototypes?.has(i) ?? false,
        })
        if (!aware) return
        const id = [prefix, item.receiver === prefix ? undefined : item.receiver, item.name]
          .filter(Boolean)
          .join('.')
        expose(id)
        if (lang === 'SQL' && !item.receiver) expose('public.' + item.name)
      })
    }
  }
  private key(lang: string, name: string) {
    return family(lang) + '\0' + fold(lang, name)
  }
  find(path: string, name: string) {
    const file = this.files.get(path)
    return file ? (this.definitions.get(path + '\0' + fold(file.language, name)) ?? []) : []
  }
  symbol(file: SourceFile, name: string) {
    const matches = this.names.get(this.key(file.language, name))
    if (!matches || matches.size > 128) return
    const viable = [...matches].filter((path) => canUse(file.path, path))
    // Ada package declarations and bodies share a unit name. Prefer the
    // body only if both candidates are siblings with the same base name.
    if (file.language === 'Ada' && viable.length === 2 && stem(viable[0]) === stem(viable[1])) {
      const body = viable.find((p) => /\.adb$/i.test(p))
      if (body) return body
    }
    if (viable.length === 1) return viable[0]
    // Prefer a unique local implementation inside a monorepo, never the
    // first lexicographic match among independent projects.
    if (viable.length > 1) {
      const root = moduleRoot(file.path)
      const own = viable.filter((path) => moduleRoot(path) === root)
      if (own.length === 1) return own[0]
    }
  }
  root(file: SourceFile) {
    if (this.roots.has(file.path)) return this.roots.get(file.path)!
    const known = this.packages.get(file.language)
    for (const dir of parents(file.path))
      if (known?.has(dir)) {
        this.roots.set(file.path, dir)
        return dir
      }
    const root = moduleRoot(file.path)
    this.roots.set(file.path, root)
    return root
  }
  path(file: SourceFile, key: string, exts: string[] = ['']) {
    const clean = posix.normalize(key)
    if (posix.isAbsolute(clean) || clean === '..' || clean.startsWith('../')) return
    for (const ext of exts) {
      const path = clean + ext
      const to = this.files.get(path)
      if (!to) continue
      if (family(to.language) === family(file.language) && canUse(file.path, path)) return path
    }
  }
  implement(file: SourceFile, path: string) {
    if (native.has(file.language) && !header.test(file.path) && header.test(path))
      add(this.implementations, path, file.path)
  }
  sources(file: SourceFile, path: string) {
    const matches = new Set(this.implementations.get(path)?.filter((p) => canUse(file.path, p)))
    const impl = this.path(file, stem(path), ['.c', '.cc', '.cpp', '.cxx', '.C', '.m', '.mm', '.cu'])
    if (impl) matches.add(impl)
    matches.delete(file.path)
    return matches
  }
}

function moduleRoot(path: string) {
  return /^(.*)\/(?:src|lib|Sources)\//.exec(path)?.[1] ?? '.'
}
