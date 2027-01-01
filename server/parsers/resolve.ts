import type { Trace } from '../routines.ts'
import { posix } from 'node:path'
import type { Call, Parsed, Usage } from '../analysis.ts'
import type { Packages } from '../manifests.ts'
import { folder, type Connection, type DocumentContent, type SourceFile } from '../../shared/model.ts'
import {
  Symbols,
  dotnet,
  jvm,
  fold,
  header,
  native,
  swiftModule,
  type Definition,
  type Import,
} from './index.ts'
import { resolveImport, rustModule } from './modules.ts'

const permits = (use: Usage, key: string) => (!use.only || use.only.includes(key)) && !use.hide?.includes(key)
const direct = (lang: string) =>
  jvm.has(lang) ||
  dotnet.has(lang) ||
  [
    'PHP',
    'Swift',
    'Elixir',
    'SQL',
    'Erlang',
    'Fortran',
    'VBA',
    'OCaml',
    'Haskell',
    'Julia',
    'Delphi',
    'GDScript',
    'COBOL',
    'Ada',
  ].includes(lang)
// A module-qualified call cannot reach an instance method with the same name.
const requireReceiver = new Set([
  'Python',
  'Rust',
  'Dart',
  'Zig',
  'Solidity',
  'C',
  'C++',
  'Objective-C',
  'Ruby',
])
type Bound = { ref?: Import; member: string; scope?: Usage['scope'] }
function visibleBindings(list: Bound[] | undefined, line: number) {
  if (!list?.some((b) => b.scope)) return list
  const active = list.filter((b) => !b.scope || (line >= b.scope[0] && line <= b.scope[1]))
  if (!active.length) return
  const inner = active.reduce((m, b) => Math.max(m, b.scope?.[0] ?? 0), 0)
  return active.filter((b) => (b.scope?.[0] ?? 0) === inner)
}
function scopeFor(info: Parsed, resolved: Map<Usage, Import>) {
  const aliases = new Map<string, Bound[]>()
  const namespaces: Usage[] = []
  const opened: Import[] = []
  for (const usage of info.imports) {
    const ref = resolved.get(usage)
    if (usage.mode === 'namespace') namespaces.push(usage)
    if (
      ref &&
      (ref.mode === 'open' || ref.mode === 'relative') &&
      !(ref.reexport && info.language === 'Dart')
    )
      opened.push(ref)
    for (const [local, member] of (ref ?? usage).bindings) {
      const name = fold(info.language, local)
      if (!aliases.has(name)) aliases.set(name, [])
      aliases.get(name)!.push({ ref, member, scope: usage.scope })
    }
  }
  return {
    aliases,
    namespaces,
    opened,
    refs: [...resolved.values()],
    scoped: info.imports.some((u) => u.scope),
  }
}

const leaf = (id: string) => id.split('.').at(-1)!
const concat = (...parts: string[]) => parts.filter(Boolean).join('.')
const single = (matches: Definition[]) => {
  const found = matches[0]
  if (found && matches.every((d) => d.path === found.path && d.item === found.item)) return found
}

/** Edges always end at a real definition. An unresolved import can have a
 * subway stop, but is never by itself evidence of a callable symbol. */
export function connectModules(
  files: SourceFile[],
  parsed: Map<string, Parsed>,
  occurrences: Map<string, DocumentContent['occurrences']>,
  packages?: Packages,
  trace?: Trace,
) {
  const sources = files.filter(
    (file) =>
      !['JavaScript', 'TypeScript', 'Vue', 'Svelte', 'Astro', 'Thrift', 'Protobuf', 'Go'].includes(
        file.language,
      ),
  )
  if (!sources.length) return []
  const index = new Symbols(files, parsed, packages)
  const links = new Map<string, Connection>()
  const imports = new Map<string, ReturnType<typeof scopeFor>>()
  function link(from: string, to: string, kind: Connection['kind'], name: string, inferred = false) {
    const key = kind + '\0' + from + '\0' + to
    if (!links.has(key))
      links.set(key, { from, to, kind, names: [], ...(inferred ? { inferred: true } : {}) })
    const edge = links.get(key)!
    if (!edge.names.includes(name)) edge.names.push(name)
    return edge
  }
  for (const file of sources) {
    const info = parsed.get(file.path)!
    const list = new Map<Usage, Import>()
    for (const usage of info.imports) {
      const ref = resolveImport(index, file, usage)
      if (!ref) continue
      list.set(usage, ref)
      index.implement(file, ref.path)
      link(file.path, ref.path, 'import', ref.spec, info.analysis === 'rules')
    }
    imports.set(file.path, scopeFor(info, list))
  }

  function exposed(ref: Import, key: string) {
    const target = parsed.get(ref.path)!
    if (target.language === 'Python' && ref.mode === 'open')
      return target.wildcard?.has(key) ?? !key.startsWith('_')
    return permits(ref, target.language === 'Dart' ? key.split('.')[0] : key)
  }

  function definitions(path: string, name: string, receiver = '', visited?: Set<string>): Definition[] {
    const lang = index.files.get(path)!.language
    const results = index.find(path, name).filter((d) => lang !== 'SQL' || d.item.kind === 'function')
    const owner =
      lang === 'Dart' && receiver.includes('.')
        ? parsed.get(path)?.dartFactories?.has(receiver)
          ? receiver.split('.')[0]
          : ''
        : leaf(receiver)
    const matches = receiver
      ? results.filter((d) => d.item.receiver && fold(lang, leaf(d.item.receiver)) === fold(lang, owner))
      : requireReceiver.has(lang)
        ? results.filter((d) => !d.item.receiver)
        : results
    const actual = matches.filter((d) => !d.prototype)
    if (actual.length) return actual
    if (matches.length) return matches
    if (!imports.get(path)?.refs.length || visited?.has(path) || (visited?.size ?? 0) >= 24) return []
    const checked = visited ?? new Set<string>()
    checked.add(path)
    // Follow only public facades. Never follow a wildcard through an arbitrary
    // imported file. Limit both cycles and the total number of candidate paths.
    const forwarded: Definition[] = []
    for (const ref of imports.get(path)?.refs ?? []) {
      if (ref.scope || (!ref.reexport && !/(?:^|\/)__init__\.pyi?$/.test(path))) continue
      const binding = ref.bindings.find(([alias]) => alias === (receiver || name))
      if ((!binding && ref.bindings.length) || !exposed(ref, receiver || name)) continue
      if (ref.path === path) continue
      const member = binding?.[1]
      if (receiver)
        forwarded.push(...definitions(ref.path, name, member === '*' ? '' : (member ?? receiver), checked))
      else if (member !== '*') forwarded.push(...definitions(ref.path, member ?? name, '', checked))
      if (forwarded.length > 1) break
    }
    return forwarded
  }

  function candidates(file: SourceFile, call: Call, scope: ReturnType<typeof scopeFor>, info: Parsed) {
    const { aliases, namespaces, opened, refs } = scope
    const { name, receiver } = call,
      lang = file.language
    const key = receiver || name
    const choices: Definition[] = []
    const local = index.find(file.path, name)
    if (!receiver && local.some((d) => !d.prototype && !d.item.receiver)) return []
    // A bound name shadows wildcard imports even when its module is external.
    // Prefer the longest explicit prefix (import pkg.sub vs import pkg).
    let alias = fold(lang, key)
    while (alias) {
      const matches = visibleBindings(aliases.get(alias), call.line)
      if (matches) {
        for (const { ref, member } of matches) {
          const suffix = receiver.slice(alias.length + 1)
          const key = lang === 'Dart' && suffix ? suffix.split('.')[0] : name
          if (!ref || !permits(ref, member === '*' ? key : member)) continue
          if (!receiver) {
            if (member !== '*') choices.push(...definitions(ref.path, member))
          } else {
            const type = member === '*' ? suffix : concat(member, suffix)
            choices.push(...definitions(ref.path, name, type))
          }
        }
        return choices
      }
      if (!receiver || !alias.includes('.')) break
      alias = alias.slice(0, alias.lastIndexOf('.'))
    }

    if (native.has(lang)) {
      const implementations: Definition[] = []
      const scopes = receiver ? [receiver] : ['', ...namespaces.map((u) => u.spec)]
      for (const ref of refs) {
        if (!header.test(ref.path) && ref.mode !== 'open') continue
        for (const qualifier of scopes) {
          const declarations = definitions(ref.path, name, qualifier)
          if (!declarations.length) continue
          choices.push(...declarations)
          if (declarations.some((d) => d.prototype)) {
            for (const source of index.sources(file, ref.path))
              implementations.push(...definitions(source, name, qualifier).filter((d) => !d.prototype))
          }
        }
      }
      return implementations.length ? implementations : choices
    }

    for (const ref of opened) {
      if (!exposed(ref, key)) continue
      if (receiver || !['Java', 'C#'].includes(lang)) {
        const possible = definitions(ref.path, name, receiver)
        choices.push(
          ...possible.filter(
            (d) => receiver || !d.item.receiver || ['Elixir', 'VBA', 'Delphi'].includes(lang),
          ),
        )
      }
    }
    if (choices.length) return choices

    if (lang === 'Rust' && receiver) {
      const target = rustModule(index, file, receiver.replaceAll('.', '::'))
      if (target) choices.push(...definitions(target, name))
    } else if (lang === 'MATLAB' && !receiver) {
      const target = index.path(file, posix.join(folder(file.path), name + '.m'))
      if (target) choices.push(...definitions(target, name))
    } else if (direct(lang)) {
      const prefix = lang === 'Swift' ? swiftModule(file.path) : (info.namespace ?? '')
      const id = concat(receiver, name)
      const lookup = (path: string) => {
        const target = index.symbol(file, path)
        if (!target) return []
        const possible = definitions(target, name, receiver)
        if (possible.length) return possible
        if (
          ['SQL', 'Erlang', 'Elixir', 'Swift', 'VBA', 'OCaml', 'Haskell', 'Fortran', 'GDScript'].includes(
            lang,
          )
        )
          return definitions(target, name)
        return []
      }
      for (const usage of namespaces) {
        const sent = lookup(concat(usage.spec, id))
        if (sent.length) {
          choices.push(...sent)
          if (sent.length === 1)
            link(file.path, sent[0].path, 'import', usage.spec, info.analysis === 'rules')
        }
      }
      if (!choices.length) choices.push(...lookup(concat(prefix, id)))
      if (!choices.length && (receiver || lang === 'SQL' || lang === 'COBOL' || lang === 'VBA'))
        choices.push(...lookup(id))
    }
    return choices
  }

  for (const file of sources) {
    const from = file.path
    const info = parsed.get(from)!
    const scope = imports.get(from)!
    const sites: DocumentContent['occurrences'] = []
    occurrences.set(from, sites)
    // Resolve a repeated call only once. Each site's line and enclosing
    // function remain distinct for reverse jumps and route planning.
    const memo = new Map<string, Definition | undefined>()
    for (const call of info.calls) {
      const key = call.receiver + '\0' + call.name + (scope.scoped ? '\0' + call.line : '')
      if (!memo.has(key)) memo.set(key, single(candidates(file, call, scope, info)))
      const target = memo.get(key)
      if (!target || target.path === from) continue
      const { name, line, receiver } = target.item
      const road = link(from, target.path, 'call', name, true)
      road.declarations ??= []
      if (!road.declarations.some((d) => d.line === line && d.name === name))
        road.declarations.push({ name, line, ...(receiver ? { receiver } : {}) })
      trace?.(from, target.path, name, line, call.line, call.offset, receiver, call.owner)
      sites.push({
        target: target.path,
        name,
        line: call.line,
        targetLine: line,
        ...(call.owner ? { owner: call.owner } : {}),
      })
    }
  }
  return [...links.values()]
}
