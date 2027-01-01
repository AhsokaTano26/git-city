import { posix } from 'node:path'
import { base, folder, type SourceFile } from '../../shared/model.ts'
import type { Usage } from '../analysis.ts'
import { Symbols, canUse, parents, stem, styles, native, jvm, dotnet, type Import } from './index.ts'

const join = posix.join
const namespaced = new Set([
  'Elixir',
  'PHP',
  'Swift',
  'Haskell',
  'Julia',
  'F#',
  'Fortran',
  'Perl',
  'Erlang',
  'Clojure',
  'Ada',
  'Gleam',
  'Elm',
  'Delphi',
  'OCaml',
])
const pySuffix = ['.py', '.pyw', '/__init__.py', '.pyi', '/__init__.pyi', '.pyx']

function python(index: Symbols, file: SourceFile, use: Usage): Import | undefined {
  const { spec, bindings } = use,
    dir = folder(file.path),
    root = index.root(file)
  const dots = spec.match(/^\.+/)?.[0].length ?? 0
  const suffix = spec.slice(dots).replaceAll('.', '/')
  const local = bindings[0]
  const bases = dots ? [join(dir, '../'.repeat(dots - 1))] : []
  if (!dots) {
    // A nested monorepo may have src/app or app directly beneath a service.
    // Search only ancestors of this source up to the selected package root.
    for (const parent of parents(file.path)) {
      bases.push(parent)
      if (parent === root) break
    }
    bases.push(join(root, 'src'))
  }
  for (const parent of new Set(bases)) {
    const key = join(parent, suffix)
    if (use.mode === 'symbol' && local) {
      const child = index.path(file, join(key, local[1]), pySuffix)
      if (child) return { ...use, path: child, mode: 'module', bindings: [[local[0], '*']] }
    }
    const path = index.path(file, key, pySuffix)
    if (path) return { ...use, path }
  }
}

function rustRoot(index: Symbols, file: SourceFile) {
  const dir = index.root(file)
  const src = join(dir, 'src')
  if (file.path.startsWith(src + '/bin/')) {
    const parts = file.path.slice(src.length + 5).split('/')
    if (parts.length === 1) return join(src, 'bin')
    const binary = join(src, 'bin', parts[0])
    if (index.files.has(join(binary, 'main.rs'))) return binary
  }
  if (file.path.startsWith(src + '/')) return src
  for (const folder of parents(file.path)) {
    if (index.files.has(join(folder, 'lib.rs')) || index.files.has(join(folder, 'main.rs'))) return folder
  }
  return dir
}

export function rustModule(index: Symbols, file: SourceFile, spec: string, mode?: Usage['mode']) {
  const root = rustRoot(index, file)
  const here =
    (root === folder(file.path) && /^(?:main|lib)\.rs$/.test(base(file.path))) ||
    base(file.path) === 'mod.rs' ||
    /\/bin\/[^/]+\.rs$/.test(file.path)
      ? folder(file.path)
      : stem(file.path)
  const parts = spec.split('::').filter(Boolean)
  let dir = mode === 'module' ? here : root
  if (parts[0] === 'crate') parts.shift()
  else if (parts[0] === 'self') {
    parts.shift()
    dir = here
  } else if (parts[0] === 'super') {
    dir = here
    while (parts[0] === 'super') {
      if (dir === root || dir === '.') return
      dir = folder(dir)
      parts.shift()
    }
  } else if (parts.length > 1) {
    const crates = [...(index.packages.get('Rust') ?? [])].filter(([, name]) => name === parts[0])
    if (crates.length === 1) {
      dir = join(crates[0][0], 'src')
      parts.shift()
    }
  }
  const path = join(dir, ...parts)
  if (!parts.length || path === root)
    return index.path(file, join(dir, 'lib.rs')) ?? index.path(file, join(dir, 'main.rs'))
  return index.path(file, path, ['.rs', '/mod.rs'])
}

function rust(index: Symbols, file: SourceFile, use: Usage): Import | undefined {
  const { spec, mode } = use
  const target = rustModule(index, file, spec, mode)
  if (target) return { ...use, path: target, bindings: use.bindings.map(([alias]) => [alias, '*']) }
  if (mode !== 'symbol') return
  const i = spec.lastIndexOf('::')
  if (i < 0) return
  const path = rustModule(index, file, spec.slice(0, i))
  if (path) return { ...use, path }
}

function include(index: Symbols, file: SourceFile, use: Usage) {
  const { spec } = use
  const dir = folder(file.path)
  if (use.mode !== 'system') {
    const local = index.path(file, join(dir, spec))
    if (local || spec.startsWith('.')) return local
  }
  for (const parent of parents(file.path)) {
    const found = index.path(file, join(parent, 'include', spec))
    if (found) return found
    if ((use.mode !== 'system' || spec.includes('/')) && index.path(file, join(parent, spec)))
      return index.path(file, join(parent, spec))
  }
}

function dart(index: Symbols, file: SourceFile, spec: string) {
  const match = /^package:([^/]+)\/(.+)$/.exec(spec)
  if (!match) return !spec.includes(':') ? index.path(file, join(folder(file.path), spec)) : undefined
  const packages = index.packages.get('Dart')
  const local = [...(packages ?? [])].filter(([, name]) => name === match[1])
  if (local.length === 1) return index.path(file, join(local[0][0], 'lib', match[2]))
  if (!packages?.size) {
    for (const parent of parents(file.path))
      if (base(parent) === match[1]) return index.path(file, join(parent, 'lib', match[2]))
  }
}

function pathTarget(index: Symbols, file: SourceFile, use: Usage) {
  const { language: lang, path } = file
  const { spec, mode } = use
  const dir = folder(path),
    root = index.root(file)
  if (native.has(lang)) return include(index, file, use)
  if (lang === 'Dart') return dart(index, file, spec)
  if (lang === 'HTML') {
    const key = spec.startsWith('/') ? posix.normalize(spec.slice(1)) : join(dir, spec)
    const target = index.files.get(key)
    if (
      target &&
      (styles.has(target.language) || ['JavaScript', 'TypeScript'].includes(target.language)) &&
      canUse(path, key)
    )
      return key
    return
  }
  if (styles.has(lang)) {
    if (/^(?:[a-z]+:|\/\/)/i.test(spec)) return
    const key = spec.startsWith('/') ? posix.normalize(spec.slice(1)) : join(dir, spec)
    const ext = ['', '.css', '.scss', '.sass', '.less', '/_index.scss']
    return index.path(file, key, ext) ?? index.path(file, join(folder(key), '_' + base(key)), ext)
  }
  if (lang === 'SQL') return index.symbol(file, spec)
  if (
    (namespaced.has(lang) || jvm.has(lang) || dotnet.has(lang)) &&
    (!['relative', 'open', 'system'].includes(mode ?? '') || lang === 'Haskell' || lang === 'Clojure')
  ) {
    const known = index.symbol(file, spec)
    if (known) return known
    if (lang === 'Perl') return index.path(file, join(root, 'lib', spec.replaceAll('.', '/')), ['.pm'])
    return
  }
  if (lang === 'Ruby') {
    const exts = ['', '.rb']
    if (mode === 'relative') return index.path(file, join(dir, spec), exts)
    return (
      index.path(file, join(root, 'lib', spec), exts) ??
      index.path(file, join(root, spec), exts) ??
      index.path(file, join(dir, spec), exts)
    )
  }
  if (lang === 'Lua') {
    const key = spec.replaceAll('.', '/')
    for (const prefix of [dir, root, join(root, 'lua'), join(root, 'src')]) {
      const target = index.path(file, join(prefix, key), ['.lua', '/init.lua', '.luau', '/init.luau'])
      if (target) return target
    }
    return
  }
  if (lang === 'GDScript' && spec.startsWith('res://')) {
    for (const parent of parents(file.path)) {
      const target = index.path(file, join(parent, spec.slice(6)))
      if (target) return target
    }
    return
  }
  if (lang === 'PowerShell') return index.path(file, join(dir, spec), ['', '.psm1', '.ps1'])
  if (lang === 'COBOL')
    return (
      index.path(file, join(dir, spec), ['', '.cpy', '.CPY']) ??
      index.path(file, join(dir, spec.toLowerCase()), ['.cpy'])
    )
  if (lang === 'Nix') return index.path(file, join(dir, spec), ['', '/default.nix'])
  if (lang === 'Nim') return index.path(file, join(dir, spec), ['', '.nim'])
  if (lang === 'Haxe') return index.path(file, join(root, 'src', spec.replaceAll('.', '/')), ['.hx'])
  if (lang === 'CMake') return index.path(file, join(dir, spec), ['', '.cmake', '/CMakeLists.txt'])
  if (lang === 'Solidity' && !spec.startsWith('.')) return index.path(file, spec)
  return (
    index.path(file, join(dir, spec)) ??
    (spec.startsWith('.') ? undefined : index.path(file, join(root, spec)))
  )
}

export function resolveImport(index: Symbols, file: SourceFile, use: Usage): Import | undefined {
  if (!use.spec || use.spec.length > 1024 || /[\0\r\n]/.test(use.spec)) return
  if (file.language === 'Python') return python(index, file, use)
  if (file.language === 'Rust') return rust(index, file, use)
  const path = pathTarget(index, file, use)
  if (path) return { ...use, path }
}
