import type { Trace } from './routines.ts'
import { parser } from '@lezer/go'
import type { SyntaxNode } from '@lezer/common'
import { base, folder } from '../shared/model.ts'
import type { Connection, DocumentContent, SourceFile, BusinessLink } from '../shared/model.ts'
import type { Parsed } from './analysis.ts'

type Node = SyntaxNode | null | undefined
type Ref = { type?: string; parts?: string[]; index?: number; fields?: Map<string, string>; element?: string }
interface Binding {
  from: number
  ref: Ref
}
interface GoFunction {
  name: string
  receiver?: string
  line: number
  end: number
  results: string[]
}
interface Selection {
  offset: number
  ref: Ref
  name: string
  line: number
}
export interface GoSource {
  pkg: string
  functions: Set<string>
  toolOnly: boolean
  defs: GoFunction[]
  fields: Map<string, Map<string, string>>
  aliases: Map<string, string>
  locals: Map<string, Binding>
  methods: Selection[]
  callbacks: { alias: string; name: string; line: number }[]
}

/** Top-level Go definitions are encountered in source order. */
export function ownerAt(go: GoSource, line: number) {
  let lo = 0,
    hi = go.defs.length
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (go.defs[mid].line <= line) lo = mid + 1
    else hi = mid
  }
  const def = go.defs[lo - 1]
  return def && def.end >= line ? def.line : undefined
}

const lexicalScopes = new Set([
  'SourceFile',
  'FunctionDecl',
  'MethodDecl',
  'FunctionLiteral',
  'Block',
  'IfStatement',
  'SwitchStatement',
  'ForStatement',
  'SelectStatement',
  'CaseClause',
])
const declarationScopes = new Set(['FunctionDecl', 'MethodDecl', 'FunctionLiteral'])
const variableParents = new Set(['VarSpec', 'VarDecl', 'RangeClause', 'ConstSpec', 'TypeSpec'])

// Lezer sometimes places the operator inside a callee (e.g. !Ready() or a && b.Check()).
// Peel only operators outside parentheses. A parenthesized expression may itself be a function.
function operand(input: Node) {
  let node = input
  while (node) {
    if (node.name === 'UnaryExp' || node.name === 'BinaryExp') node = node.lastChild
    else if (node.name === 'ParameterizedExpr') node = node.firstChild
    else if (node.name === 'ParenthesizedExpr') node = node.firstChild?.nextSibling
    else break
  }
  return node
}

/** Keeps declaration and type hints from syntax nodes only. No module download or build. */
export function parseGo(text: string, out: Parsed) {
  const source = (node: Node) => (node ? text.slice(node.from, node.to) : '')
  const scopes: Map<string, Binding>[] = []
  const data: GoSource = {
    pkg: '',
    functions: new Set(),
    toolOnly: true,
    defs: [],
    fields: new Map(),
    aliases: new Map(),
    locals: new Map(),
    methods: [],
    callbacks: [],
  }
  out.go = data
  const starts = [0]
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10) starts.push(i + 1)
  const lineAt = (pos: number) => {
    let l = 0,
      h = starts.length
    while (l < h) {
      const m = (l + h) >>> 1
      if (starts[m] <= pos) l = m + 1
      else h = m
    }
    return l
  }
  // Keep a brace index for incomplete syntax trees. Only a binding in a
  // physically enclosing block may be recovered after a parser error.
  const closing = new Map<number, number>(),
    braces: number[] = []
  for (const m of text.matchAll(
    /\/\/[^\n]*|\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`[^`]*`|[{}]/g,
  )) {
    if (m[0] === '{') braces.push(m.index)
    else if (m[0] === '}' && braces.length) closing.set(braces.pop()!, m.index)
  }
  const recovered = new Map<string, { ref: Ref; from: number; end: number }>()
  // When a damaged syntax tree closes a method prematurely, the receiver
  // remains in scope up to the next top-level declaration.
  let recoveredReceiver: { id: string; type: string } | undefined
  function bound(id: string, pos: number) {
    for (let i = scopes.length - 1; i >= 0; i--) {
      const b = scopes[i].get(id)
      if (b && b.from <= pos) return b.ref
    }
    const old = recovered.get(id)
    if (old && pos >= old.from && pos < old.end) return old.ref
    if (recoveredReceiver?.id === id) return { type: recoveredReceiver.type }
  }
  function named(n: Node): string {
    if (!n) return ''
    if (['TypeName', 'QualifiedType'].includes(n.name)) return source(n).replace(/\s/g, '')
    if (['PointerType', 'ParameterizedType', 'ParenthesizedType'].includes(n.name)) {
      for (let child = n.firstChild; child; child = child.nextSibling) {
        const v = named(child)
        if (v) return v
      }
    }
    return ''
  }
  function expr(input: Node, depth = 0): Ref {
    if (depth > 10) return {}
    const n = operand(input)
    if (!n) return {}
    if (n.name === 'Conversion' && n.firstChild) {
      const parts = named(n.firstChild).split('.')
      parts[parts.length - 1] += '()'
      return { parts }
    }
    if (n.name === 'TypedLiteral') {
      const element = n.firstChild?.name === 'SliceType' ? n.firstChild.lastChild : null
      if (element) {
        const fields = new Map<string, string>()
        for (const field of element.getChild('StructBody')?.getChildren('FieldDecl') ?? [])
          for (const label of field.getChildren('FieldName'))
            fields.set(source(label), named(field.lastChild))
        return { fields, element: named(element) }
      }
      return { type: named(n.firstChild) }
    }
    if (n.name === 'VariableName') {
      const name = source(n).match(/[\p{L}_][\p{L}_0-9]*$/u)?.[0] ?? ''
      return bound(name, n.from) ?? { parts: [name] }
    }
    if (n.name === 'SelectorExpr') {
      const r = expr(n.firstChild, depth + 1)
      const field = source(n.getChild('FieldName'))
      if (r.fields?.has(field)) return { type: r.fields.get(field) }
      if ((!r.type && !r.parts) || (r.parts?.length ?? 0) > 10) return {}
      return { ...r, parts: [...(r.parts ?? []), source(n.getChild('FieldName'))] }
    }
    if (n.name === 'CallExpr') {
      if (source(n.firstChild) === 'new')
        return { type: source(n.getChild('Arguments')?.firstChild?.nextSibling) }
      const callee = expr(n.firstChild, depth + 1)
      if (!callee.parts?.length) return {}
      const parts = [...callee.parts]
      parts[parts.length - 1] += '()'
      return { ...callee, parts }
    }
    return {}
  }
  function binding(n: SyntaxNode) {
    const p = n.parent
    if (!p) return
    const key = source(n)
    if (p.name === 'Parameter' && declarationScopes.has(p.parent?.parent?.name ?? '')) {
      scopes.at(-1)!.set(key, { from: n.to, ref: { type: named(p.lastChild) } })
    } else if (variableParents.has(p.name)) {
      const names = p.getChildren('DefName')
      const i = names.findIndex((x) => x.from === n.from)
      const children: SyntaxNode[] = []
      let ref: Ref = {}
      let explicit = ''
      for (let cur = p.firstChild; cur; cur = cur.nextSibling) {
        if (cur.name === '=' || cur.name === ':=') {
          for (let c = cur.nextSibling; c; c = c.nextSibling) if (c.name !== ',') children.push(c)
          break
        }
        explicit = explicit || named(cur)
      }
      if (p.name === 'RangeClause' && i === 1) {
        const values = expr(p.lastChild)
        ref = { type: values.element, fields: values.fields }
      } else if (explicit) ref = { type: explicit }
      else if (children.length === 1) ref = { ...expr(children[0]), index: i }
      else if (i >= 0 && children[i]) ref = expr(children[i])
      // Do not turn a shadowing local into an imported package later.
      scopes.at(-1)!.set(key, { from: p.to, ref })
      if (p.parent?.name === 'Block' && key !== '_') {
        const end = closing.get(p.parent.from)
        if (end) recovered.set(key, { ref, from: p.to, end })
      }
    }
  }
  parser.parse(text).iterate({
    enter(ref) {
      const type = ref.name,
        n = ref.node
      if (n.parent?.name === 'SourceFile' && type.endsWith('Decl')) recoveredReceiver = undefined
      if (lexicalScopes.has(type)) scopes.push(type === 'SourceFile' ? data.locals : new Map())
      if (type === 'PackageClause') data.pkg = source(n.getChild('DefName'))
      if (type === 'ImportSpec') {
        const spec = source(n.getChild('String')).slice(1, -1)
        const alias = source(n.getChild('DefName') ?? n.getChild('.'))
        if (spec) out.imports.push({ spec, bindings: [[alias, '*']], line: lineAt(n.from) })
      }
      if (type === 'FunctionDecl' || type === 'MethodDecl' || type === 'TypeSpec') {
        const id = n.getChild(type === 'MethodDecl' ? 'FieldName' : 'DefName')
        const name = source(id)
        if (name && id) {
          const line = lineAt(id.from)
          const receiver =
            type === 'MethodDecl' ? named(n.getChild('Parameters')?.getChild('Parameter')?.lastChild) : ''
          const receiverId = source(n.getChild('Parameters')?.getChild('Parameter')?.getChild('DefName'))
          if (receiver && receiverId) recoveredReceiver = { type: receiver, id: receiverId }
          if (type !== 'TypeSpec')
            (out.spans ??= new Map()).set(out.outline.length, {
              start: n.from,
              stop: n.to,
              last: lineAt(n.to),
            })
          out.outline.push({
            name,
            kind: type === 'TypeSpec' ? 'type' : 'function',
            line,
            ...(receiver ? { receiver } : {}),
          })
          if (type === 'TypeSpec') {
            if (n.getChild('=') && named(n.lastChild)) data.aliases.set(name, named(n.lastChild))
            const fields = new Map<string, string>()
            for (const field of n.getChild('StructType')?.getChild('StructBody')?.getChildren('FieldDecl') ??
              []) {
              const declared = named(field.lastChild)
              if (declared)
                for (const label of field.getChildren('FieldName')) fields.set(source(label), declared)
            }
            data.fields.set(name, fields)
          } else {
            if (type === 'FunctionDecl') data.functions.add(name)
            const args = n.getChildren('Parameters')[type === 'MethodDecl' ? 1 : 0]
            const result = args?.nextSibling
            const results =
              result?.name === 'Parameters'
                ? result
                    .getChildren('Parameter')
                    .flatMap((p) =>
                      Array<string>(Math.max(1, p.getChildren('DefName').length)).fill(named(p.lastChild)),
                    )
                : [named(result)]
            if (type === 'FunctionDecl' || receiver)
              data.defs.push({ name, line, end: lineAt(n.to), receiver: receiver || undefined, results })
          }
        }
      }
      if (['FunctionDecl', 'MethodDecl', 'TypeDecl', 'ConstDecl', 'VarDecl'].includes(type))
        data.toolOnly = false
      if (type === 'DefName') binding(n)
      if (
        type === 'SelectorExpr' &&
        n.parent?.name === 'Arguments' &&
        n.firstChild?.name === 'VariableName'
      ) {
        const alias = source(n.firstChild),
          member = n.getChild('FieldName')
        if (member && !bound(alias, n.from))
          data.callbacks.push({ alias, name: source(member), line: lineAt(member.from) })
      }
      // A qualified name in a conversion has the same spelling as a package
      // call. connectGo will accept it only when the target is a function.
      if (type === 'Conversion') {
        const id = n.getChild('QualifiedType')
        if (id && id.firstChild && id.lastChild && !bound(source(id.firstChild), n.from))
          out.calls.push({
            receiver: source(id.firstChild),
            name: source(id.lastChild),
            line: lineAt(id.lastChild.from),
            offset: id.lastChild.from,
          })
      }
      if (type !== 'CallExpr') return
      const args = n.getChild('Arguments')
      if (args && args.prevSibling?.type.isError) {
        const name = source(args.prevSibling)
        if (/^[\p{L}_][\p{L}_0-9]*$/u.test(name) && !bound(name, n.from)) {
          out.calls.push({
            name,
            receiver: '',
            line: lineAt(args.prevSibling.from),
            offset: args.prevSibling.from,
          })
          return
        }
      }
      const fn = operand(n.firstChild)
      if (!fn || !['SelectorExpr', 'VariableName'].includes(fn.name)) return
      const sel = fn.name === 'SelectorExpr'
      const nameNode = sel ? fn.getChild('FieldName') : fn
      if (!nameNode) return
      const token = (v: Node) => source(v).match(/[\p{L}_][\p{L}_0-9]*$/u)?.[0] ?? ''
      const name = token(nameNode),
        line = lineAt(nameNode.to - name.length)
      if (!name) return
      const obj = sel ? operand(fn.firstChild) : null
      const tail =
        sel && fn.getChild('⚠')
          ? source(fn).match(/(?:=|:=)\s*([\p{L}_][\p{L}_0-9]*)\s*\.\s*[\p{L}_][\p{L}_0-9]*$/u)?.[1]
          : undefined
      const receiver = tail ?? token(obj)
      if (sel && obj) {
        const recoveredId =
          obj.name === 'VariableName' && source(obj) !== receiver ? bound(receiver, n.from) : undefined
        const hint = recoveredId ?? expr(obj)
        data.methods.push({ ref: hint, name, line, offset: nameNode.from })
        if (obj.name !== 'VariableName' || bound(receiver, n.from)) return
      } else if (bound(name, n.from)) return
      out.calls.push({ receiver, name, line, offset: nameNode.from })
    },
    leave(ref) {
      if (lexicalScopes.has(ref.name)) scopes.pop()
    },
  })
  if (/^\/\/go:build\s+ignore\s*$/m.test(text)) data.toolOnly = true
}
function importPath(dir: string, modules: Map<string, string>) {
  let root = dir
  for (;;) {
    const mod = modules.get(root)
    if (mod) return dir === root ? mod : mod + '/' + dir.slice(root === '.' ? 0 : root.length + 1)
    if (root === '.') return
    root = folder(root)
  }
}

type SymbolSite = { path: string; def: GoFunction }
interface Package {
  name: string
  paths: string[]
  defs: Map<string, SymbolSite | null>
  types: Map<string, { path: string; fields: Map<string, string> } | null>
  globals: Map<string, { path: string; ref: Ref } | null>
}
function unique<T>(map: Map<string, T | null>, id: string, value: T) {
  map.set(id, map.has(id) ? null : value)
}
const exported = (name: string) => /^\p{Lu}/u.test(name)
type Named = { pkg: Package; name: string }
function station(pkg: Package) {
  const score = (path: string) => (base(path) === 'server.go' ? 0 : base(path) === pkg.name + '.go' ? 1 : 2)
  return pkg.paths.reduce((a, b) => (score(b) < score(a) || (score(b) === score(a) && b < a) ? b : a))
}

export function connectGo(
  files: SourceFile[],
  parsed: Map<string, Parsed>,
  modules: Map<string, string>,
  links: Connection[],
  occurrences: Map<string, DocumentContent['occurrences']>,
  business: BusinessLink[],
  trace?: Trace,
) {
  const prod = new Map<string, Package>(),
    tests = new Map<string, Package>()
  const imports = new Map<string, Package | null>(),
    withoutModule = new Map<string, Package | null>()
  const key = (path: string, pkg: string) => folder(path) + '\0' + pkg
  const owners = new Map<string, Package>()
  for (const { path } of files) {
    const go = parsed.get(path)?.go
    if (!go || !go.pkg || go.toolOnly) continue
    const table = path.endsWith('_test.go') ? tests : prod
    const id = key(path, go.pkg)
    if (!table.has(id))
      table.set(id, { name: go.pkg, paths: [], defs: new Map(), types: new Map(), globals: new Map() })
    const pkg = table.get(id)!
    owners.set(path, pkg)
    pkg.paths.push(path)
    for (const def of go.defs)
      unique(pkg.defs, (def.receiver ? def.receiver + '.' : '') + def.name, { path, def })
    for (const [name, fields] of go.fields) unique(pkg.types, name, { path, fields })
    for (const [name, b] of go.locals) unique(pkg.globals, name, { path, ref: b.ref })
  }
  const destinations = new Map<Package, string>()
  for (const pkg of prod.values()) {
    const dir = folder(pkg.paths[0]),
      spec = importPath(dir, modules)
    unique(spec ? imports : withoutModule, spec || dir, pkg)
    destinations.set(pkg, station(pkg))
  }
  const contexts = new Map<
    string,
    { aliases: Map<string, Package>; local: Package[]; guessed: Set<Package> }
  >()
  for (const [path, owner] of owners) {
    const aliases = new Map<string, Package>(),
      guessed = new Set<Package>()
    const local: Package[] = []
    const id = key(path, owner.name)
    if (prod.has(id)) local.push(prod.get(id)!)
    if (path.endsWith('_test.go') && tests.has(id)) local.push(tests.get(id)!)
    contexts.set(path, { aliases, local, guessed })
    const seen = new Set<Package>()
    for (const { spec, bindings } of parsed.get(path)!.imports) {
      let pkg = imports.get(spec)
      if (
        pkg === undefined &&
        withoutModule.size &&
        spec.includes('/') &&
        !/^(?:archive|compress|container|crypto|database|debug|encoding|go|hash|html|image|index|internal|io|log|math|mime|net|os|path|reflect|regexp|runtime|sync|testing|text|time|unicode|vendor)\//.test(
          spec,
        )
      ) {
        const parts = spec.split('/')
        for (let j = 0; j < parts.length; j++) {
          const suffix = parts.slice(j).join('/')
          if (!withoutModule.has(suffix)) continue
          pkg = withoutModule.get(suffix)
          if (pkg) guessed.add(pkg)
          break
        }
      }
      if (!pkg) continue
      const alias = bindings[0][0] || pkg.name
      if (alias === '.') {
        if (!local.includes(pkg)) local.push(pkg)
      } else if (alias !== '_') aliases.set(alias, pkg)
      if (seen.has(pkg)) continue
      seen.add(pkg)
      const to = destinations.get(pkg)!
      if (to !== path)
        links.push({
          kind: 'import',
          from: path,
          to,
          names: [spec],
          module: spec,
          ...(guessed.has(pkg) ? { inferred: true } : {}),
        })
    }
  }
  function typeAt(path: string, type: string, depth = 0): Named | undefined {
    const ctx = contexts.get(path)
    if (!type || !ctx || depth > 8) return
    const bits = type.split('.'),
      name = bits.at(-1)!
    const pkg = bits.length > 1 ? ctx.aliases.get(bits[0]) : ctx.local.find((x) => x.types.has(name))
    const owner = pkg?.types.get(name)
    if (pkg && owner) {
      const alias = parsed.get(owner.path)?.go?.aliases.get(name)
      return alias ? typeAt(owner.path, alias, depth + 1) : { pkg, name }
    }
  }
  function result(d: SymbolSite | null | undefined, i = 0) {
    return (d && typeAt(d.path, d.def.results[i])) || undefined
  }
  function value(path: string, ref: Ref, depth = 0): Named | undefined {
    if (depth > 8) return
    const ctx = contexts.get(path)!
    const parts = [...(ref.parts ?? [])]
    let type: Named | undefined
    if (ref.type) type = typeAt(path, ref.type)
    else if (parts.length) {
      const first = parts.shift()!
      const alias = ctx.aliases.get(first)
      const part = alias ? parts.shift() : first
      if (!part) return
      const name = part.replace(/\(\)$/, '')
      const pkg = alias ?? ctx.local.find((p) => p.defs.has(name) || p.types.has(name) || p.globals.has(name))
      if (!pkg) return
      if (part.endsWith('()')) type = result(pkg.defs.get(name), ref.index)
      if (!type && pkg.types.get(name)) type = { pkg, name }
      if (!type && !part.endsWith('()')) {
        const global = pkg.globals.get(name)
        if (global) type = value(global.path, global.ref, depth + 1)
      }
    }
    for (const part of parts) {
      if (!type) return
      const decl = type.pkg.types.get(type.name)
      if (!decl) return
      if (part.endsWith('()'))
        type = result(type.pkg.defs.get(type.name + '.' + part.slice(0, -2)), ref.index)
      else type = typeAt(decl.path, decl.fields.get(part) ?? '')
    }
    return type
  }
  for (const [path, owner] of owners) {
    const info = parsed.get(path)!,
      go = info.go!
    const { aliases, guessed, local } = contexts.get(path)!
    const called = new Map<string, Connection>()
    const entries: DocumentContent['occurrences'] = []
    occurrences.set(path, entries)
    function record(site: SymbolSite, line: number, guess: boolean, offset?: number) {
      const { path: target, def } = site
      trace?.(path, target, def.name, def.line, line, offset, def.receiver)
      if (path === target) return
      if (!called.has(target))
        called.set(target, {
          from: path,
          to: target,
          kind: 'call',
          names: [],
          declarations: [],
          ...(guess ? { inferred: true } : {}),
        })
      const link = called.get(target)!
      const { name, receiver } = def
      if (!link.names.includes(name)) link.names.push(name)
      if (!link.declarations!.some((x) => x.name === name && x.line === def.line))
        link.declarations!.push({ name, line: def.line, ...(receiver ? { receiver } : {}) })
      entries.push({ name, line, target, targetLine: def.line, ...(receiver ? { receiver } : {}) })
    }
    const accessible = (p: Package, name: string) =>
      p === owner || (folder(p.paths[0]) === folder(path) && p.name === owner.name) || exported(name)
    for (const { receiver, name, line, offset } of info.calls) {
      const imported = aliases.get(receiver)
      if (receiver && !imported) continue
      const matches = (imported ? [imported] : local).filter((p) => accessible(p, name) && p.defs.get(name))
      if (matches.length === 1) record(matches[0].defs.get(name)!, line, guessed.has(matches[0]), offset)
    }
    for (const { ref, name, line, offset } of go.methods) {
      const t = value(path, ref)
      if (!t || !accessible(t.pkg, name)) continue
      const site = t.pkg.defs.get(t.name + '.' + name)
      if (site) record(site, line, guessed.has(t.pkg), offset)
    }
    // Passing a selector as an argument does not invoke it. Mark only
    // service start conventions, and keep direct calls as ordinary roads.
    const startup = /^(?:Run|Start|Serve|Boot|Launch)(?:Server|App|Service|HTTP|RPC)?$/
    const starts = new Set<string>()
    const start = (alias: string, name: string, line: number, callback: boolean) => {
      if (go.pkg !== 'main' || !alias || !startup.test(name) || path.endsWith('_test.go')) return
      const pkg = aliases.get(alias),
        target = pkg?.defs.get(name)
      if (!target || !exported(name) || target.path === path) return
      const key = target.path + '\0' + name + '\0' + line
      if (starts.has(key)) return
      starts.add(key)
      business.push({
        from: path,
        to: target.path,
        kind: 'startup',
        name: alias + '.' + name,
        line,
        targetLine: target.def.line,
        inferred: callback || guessed.has(pkg!),
      })
    }
    for (const { alias, name, line } of go.callbacks) start(alias, name, line, true)
    for (const { receiver, name, line } of info.calls) start(receiver, name, line, false)
    entries.sort((a, b) => a.line - b.line)
    links.push(...called.values())
  }
}
