import { parser } from '@lezer/go'
import type { SyntaxNode } from '@lezer/common'
import { base, folder } from '../shared/model.ts'
import type { Connection, DocumentContent, SourceFile } from '../shared/model.ts'
import type { Parsed } from './analysis.ts'

export interface GoSource {
  pkg: string
  functions: Set<string>
  toolOnly: boolean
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
])

/** Only read the tree. This never builds a target package or follows an external import. */
export function parseGo(text: string, out: Parsed) {
  const tree = parser.parse(text)
  const source = (node?: SyntaxNode | null) => (node ? text.slice(node.from, node.to) : '')
  const data: GoSource = { pkg: '', functions: new Set(), toolOnly: true }
  out.go = data
  const scopes: Map<string, number>[] = []
  let offset = 0,
    line = 1
  function lineAt(position: number) {
    for (; offset < position; offset++) if (text.charCodeAt(offset) === 10) line++
    return line
  }
  tree.iterate({
    enter(ref) {
      const type = ref.name
      if (lexicalScopes.has(type)) scopes.push(new Map())
      if (type === 'PackageClause') data.pkg = source(ref.node.getChild('DefName'))
      if (type === 'ImportSpec') {
        const node = ref.node
        const spec = source(node.getChild('String')).slice(1, -1)
        const alias = source(node.getChild('DefName') ?? node.getChild('.'))
        if (spec) out.imports.push({ spec, bindings: [[alias, '*']] })
      }
      if (type === 'FunctionDecl' || type === 'MethodDecl' || type === 'TypeSpec') {
        const node = ref.node
        const id = node.getChild(type === 'MethodDecl' ? 'FieldName' : 'DefName')
        const name = source(id)
        if (name && id) {
          out.outline.push({ name, kind: type === 'TypeSpec' ? 'type' : 'function', line: lineAt(id.from) })
          if (type === 'FunctionDecl') data.functions.add(name)
        }
      }
      if (
        type === 'FunctionDecl' ||
        type === 'MethodDecl' ||
        type === 'TypeDecl' ||
        type === 'ConstDecl' ||
        type === 'VarDecl'
      )
        data.toolOnly = false
      if (type === 'DefName' && scopes.length > 1) {
        const parent = ref.node.parent
        if (parent && ['VarSpec', 'VarDecl', 'RangeClause', 'ConstSpec'].includes(parent.name)) {
          // Scope starts after the initializer, so x := x() still calls the outer function.
          scopes.at(-1)!.set(source(ref.node), parent.to)
        } else if (
          parent?.name === 'Parameter' &&
          ['FunctionDecl', 'MethodDecl', 'FunctionLiteral'].includes(parent.parent?.parent?.name ?? '')
        ) {
          scopes.at(-1)!.set(source(ref.node), ref.to)
        }
      }
      if (type !== 'CallExpr') return
      let fn = ref.node.firstChild
      while (fn?.name === 'ParameterizedExpr' || fn?.name === 'ParenthesizedExpr') {
        fn = fn.name === 'ParenthesizedExpr' ? (fn.firstChild?.nextSibling ?? null) : fn.firstChild
      }
      const sel = fn?.name === 'SelectorExpr'
      if (!fn || (sel ? fn.firstChild?.name !== 'VariableName' : fn.name !== 'VariableName')) return
      const nameNode = sel ? fn.getChild('FieldName') : fn
      const name = source(nameNode)
      const receiver = sel ? source(fn.firstChild) : ''
      if (!nameNode || !name || scopes.some((scope) => (scope.get(receiver || name) ?? Infinity) <= ref.from))
        return
      out.calls.push({ receiver, name, line: lineAt(nameNode.from) })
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

type Package = { name: string; paths: string[]; functions: Map<string, string | null> }

function station(pkg: Package) {
  const score = (path: string) => (base(path) === 'server.go' ? 0 : base(path) === pkg.name + '.go' ? 1 : 2)
  return pkg.paths.reduce((a, b) => (score(b) < score(a) || (score(b) === score(a) && b < a) ? b : a))
}

/** A metro line terminates at one representative of a package. Calls go to
 * the exact declaring file. Methods and ambiguous names have no such link. */
export function connectGo(
  files: SourceFile[],
  parsed: Map<string, Parsed>,
  modules: Map<string, string>,
  links: Connection[],
  occurrences: Map<string, DocumentContent['occurrences']>,
) {
  const prod = new Map<string, Package>()
  const tests = new Map<string, Package>()
  const imports = new Map<string, Package | null>()
  const withoutModule = new Map<string, Package | null>()
  const key = (path: string, pkg: string) => folder(path) + '\0' + pkg
  for (const { path } of files) {
    const go = parsed.get(path)?.go
    if (!go || !go.pkg || go.toolOnly) continue
    const index = path.endsWith('_test.go') ? tests : prod
    const id = key(path, go.pkg)
    if (!index.has(id)) index.set(id, { name: go.pkg, paths: [], functions: new Map() })
    const pkg = index.get(id)!
    pkg.paths.push(path)
    for (const name of go.functions) pkg.functions.set(name, pkg.functions.has(name) ? null : path)
  }
  for (const pkg of prod.values()) {
    const dir = folder(pkg.paths[0])
    const spec = importPath(dir, modules)
    const index = spec ? imports : withoutModule
    const id = spec || dir
    index.set(id, index.has(id) ? null : pkg)
  }
  const destinations = new Map<Package, string>()
  for (const pkg of prod.values()) destinations.set(pkg, station(pkg))
  for (const { path } of files) {
    const info = parsed.get(path)!
    const go = info.go
    if (!go || go.toolOnly) continue
    const aliases = new Map<string, Package>()
    const guessed = new Set<Package>()
    const local: Package[] = []
    const id = key(path, go.pkg)
    if (prod.has(id)) local.push(prod.get(id)!)
    if (path.endsWith('_test.go') && tests.has(id)) local.push(tests.get(id)!)
    for (const { spec, bindings } of info.imports) {
      let pkg = imports.get(spec)
      // GOPATH-style repositories without go.mod can only provide a directory hint.
      // Never map a bare import (such as "fmt") to a same-named subdirectory.
      if (pkg === undefined && withoutModule.size && spec.includes('/')) {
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
      if (alias === '.') local.push(pkg)
      else if (alias !== '_') aliases.set(alias, pkg)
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
    const called = new Map<string, Connection>()
    const entries: DocumentContent['occurrences'] = []
    occurrences.set(path, entries)
    for (const { name, receiver, line } of info.calls) {
      const dest = receiver ? aliases.get(receiver) : null
      if (receiver && !dest) continue
      const candidates = dest ? [dest] : local
      const matched = candidates.filter(
        (p) =>
          p.functions.has(name) &&
          ((p.name === go.pkg && folder(p.paths[0]) === folder(path)) || /^\p{Lu}/u.test(name)),
      )
      if (matched.length !== 1) continue
      const target = matched[0].functions.get(name)
      if (!target || target === path) continue
      if (!called.has(target))
        called.set(target, {
          from: path,
          to: target,
          kind: 'call',
          names: [],
          ...(guessed.has(matched[0]) ? { inferred: true } : {}),
        })
      const names = called.get(target)!.names
      if (!names.includes(name)) names.push(name)
      entries.push({ target, name, line })
    }
    links.push(...called.values())
  }
}
