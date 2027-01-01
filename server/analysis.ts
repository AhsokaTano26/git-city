import type { Trace } from './routines.ts'
import { hash } from 'node:crypto'
import ts from 'typescript'
import { posix } from 'node:path'
import type { BusinessLink, Connection, DocumentContent, OutlineItem, SourceFile } from '../shared/model.ts'
import { folder, lineCount } from '../shared/model.ts'
import { document } from './notebooks.ts'
import { scriptFactories } from './parsers/factories.ts'
import { parseTree, grammars } from './parsers/trees.ts'
import { parseRules } from './parsers/rules.ts'
import { connectModules } from './parsers/resolve.ts'
import type { Packages } from './manifests.ts'
import { connectGo, parseGo } from './go.ts'
import type { GoSource } from './go.ts'
import type { PathResolver } from './paths.ts'
import { parseContract, connectContracts, type Contract } from './contracts.ts'

export interface Usage {
  // An empty binding list imports a file for side effects only unless marked open.
  mode?: 'open' | 'namespace' | 'relative' | 'system' | 'module' | 'symbol'
  only?: string[]
  hide?: string[]
  line?: number
  spec: string
  bindings: [string, string][]
  reexport?: boolean
  scope?: [startLine: number, endLine: number]
}
export type Call = {
  receiver: string
  name: string
  line: number
  owner?: number
  instance?: boolean
  offset?: number
}

export interface Parsed {
  language: string
  analysis: NonNullable<SourceFile['analysis']>
  entry?: boolean
  spans?: Map<number, { start: number; stop: number; last: number; digest?: string }>
  namespace?: string
  bases?: Map<string, string[]>
  // Nested declarations stay in the reader outline, never in the public symbol index.
  nested?: Set<number>
  // Forward declarations without a body, keyed by outline index.
  prototypes?: Set<number>
  lines: number
  outline: OutlineItem[]
  imports: Usage[]
  calls: Call[]
  localBindings?: { targetStart: number; offset: number; line: number }[]
  exports: Map<string, string>
  wildcard?: Set<string>
  // Dart named constructors and static methods that return the declaring class.
  dartFactories?: Set<string>
  esModule?: boolean
  // Module bindings backed by a function returned from a local factory.
  returned?: Map<string, number>
  go?: GoSource
  contract?: Contract
}

const scriptLang = new Set(['JavaScript', 'TypeScript', 'Vue', 'Svelte', 'Astro'])

export async function parseFile(path: string, raw: string): Promise<Parsed> {
  const { lang, text: source } = document(path, raw)
  const result: Parsed = {
    language: lang,
    analysis: 'syntax',
    lines: lineCount(source),
    outline: [],
    imports: [],
    calls: [],
    exports: new Map(),
  }
  try {
    if (scriptLang.has(lang)) parseScript(path, source, result)
    else if (lang === 'Go') parseGo(source, result)
    else if (lang === 'Thrift' || lang === 'Protobuf') {
      result.analysis = 'rules'
      parseContract(source, result)
    } else if (grammars.has(lang)) await parseTree(source, result)
    else parseRules(source, result)
  } catch {
    // Incomplete or pathological input must not make its revision unreadable.
    return {
      language: lang,
      analysis: 'text',
      lines: result.lines,
      outline: [],
      imports: [],
      calls: [],
      exports: new Map(),
    }
  }
  // Count nested declarations against a separate budget. A deeply nested
  // input must not turn comparison metadata into quadratic parsing work.
  let budget = Math.max(65536, source.length * 6)
  for (const span of result.spans?.values() ?? []) {
    const size = span.stop - span.start
    if (size <= 0 || size > budget) continue
    budget -= size
    span.digest = hash('sha256', source.slice(span.start, span.stop), 'base64').slice(0, 16)
  }
  return result
}

function parseScript(path: string, source: string, out: Parsed) {
  const mixed = /\.(?:vue|svelte|astro)$/.test(path)
  if (mixed) {
    const script = [...source.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>|^---\s*\n([\s\S]*?)\n---/gi)]
    if (!script.length) return
    let previous = 0,
      code = ''
    for (const m of script) {
      const body = m[1] ?? m[2]
      const offset = m.index + m[0].indexOf(body)
      code += source.slice(previous, offset).replace(/[^\n]/g, ' ') + body
      previous = offset + body.length
    }
    source = code
  }
  const kind = /\.(?:js|jsx|cjs|mjs)$/.test(path)
    ? ts.ScriptKind.JSX
    : path.endsWith('tsx') || mixed
      ? ts.ScriptKind.TSX
      : ts.ScriptKind.TS
  const tree = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true, kind)
  out.esModule = ts.isExternalModule(tree)
  const { aliases, direct } = scriptFactories(tree)
  // Namespace exports may themselves be named call, apply or bind. Look at
  // all import declarations first, since they can also follow their uses.
  const namespaces = new Set<string>()
  for (const statement of tree.statements) {
    if (!ts.isImportDeclaration(statement)) continue
    const group = statement.importClause?.namedBindings
    if (group && ts.isNamespaceImport(group)) namespaces.add(group.name.text)
  }
  const line = (n: ts.Node) => tree.getLineAndCharacterOfPosition(n.getStart(tree)).line + 1
  const add = (name: string, node: ts.Node, kind: OutlineItem['kind'] = 'function') => {
    if (!name || name.length >= 160) return
    const receiver =
      (ts.isMethodDeclaration(node) ||
        ts.isGetAccessor(node) ||
        ts.isSetAccessor(node) ||
        ts.isPropertyDeclaration(node)) &&
      ts.isClassLike(node.parent)
        ? (node.parent.name?.text ?? 'default')
        : undefined
    for (const alias of aliases.get(node) ?? []) (out.returned ??= new Map()).set(alias, out.outline.length)
    if (ts.findAncestor(node.parent, ts.isFunctionLike)) (out.nested ??= new Set()).add(out.outline.length)
    if ((ts.isFunctionDeclaration(node) || ts.isMethodDeclaration(node)) && !node.body)
      (out.prototypes ??= new Set()).add(out.outline.length)
    if (kind === 'function')
      (out.spans ??= new Map()).set(out.outline.length, {
        start: node.getStart(tree),
        stop: node.end,
        last: tree.getLineAndCharacterOfPosition(Math.max(0, node.end - 1)).line + 1,
      })
    out.outline.push({ name, line: line(node), kind, ...(receiver ? { receiver } : {}) })
  }
  const addImport = (spec: string, bindings: Usage['bindings'] = [], reexport = false, at?: number) =>
    out.imports.push({ spec, bindings, reexport, line: at })
  const name = (n: ts.Node | undefined) => n?.getText(tree) ?? ''
  const commonJs = (node: ts.Node) =>
    ts.isCallExpression(node) &&
    ts.isIdentifier(node.expression) &&
    node.expression.text === 'require' &&
    node.arguments[0] &&
    ts.isStringLiteralLike(node.arguments[0])
      ? node.arguments[0].text
      : undefined
  // Keep local bindings out of the import graph, including declarations
  // below a reference and destructured function arguments.
  const locals = new WeakMap<ts.Node, Set<string>>()
  // A local declaration may hide both an import and an identically named
  // helper in another function. Retain the actual lexical binding by offset.
  const closures = new WeakMap<ts.Node, Map<string, number | null>>()
  function closure(node: ts.Node, key: string) {
    for (let scope: ts.Node | undefined = node; scope; scope = scope.parent) {
      if (locals.get(scope)?.has(key)) return closures.get(scope)?.get(key)
    }
  }
  // Keep the type on the declaring scope, so a parameter can hide an outer
  // instance with the same spelling. No user code or compiler host is invoked.
  const types = new WeakMap<ts.Node, Map<string, string>>()
  function rememberType(
    scope: ts.Node,
    node: ts.ParameterDeclaration | ts.VariableDeclaration | ts.PropertyDeclaration,
    property = false,
  ) {
    if (!ts.isIdentifier(node.name)) return
    const init = node.initializer
    const type =
      init && ts.isNewExpression(init)
        ? name(init.expression)
        : node.type && ts.isTypeReferenceNode(node.type)
          ? name(node.type.typeName)
          : ''
    if (!type || !/^[\p{L}_$][\p{L}\p{N}_$]*(?:\.[\p{L}_$][\p{L}\p{N}_$]*)?$/u.test(type)) return
    if (!types.has(scope)) types.set(scope, new Map())
    types.get(scope)!.set((property ? 'this.' : '') + node.name.text, type)
  }
  function instanceType(node: ts.PropertyAccessExpression) {
    const object = node.expression
    if (ts.isNewExpression(object)) return name(object.expression)
    if (
      !ts.isIdentifier(object) &&
      !(ts.isPropertyAccessExpression(object) && object.expression.kind === ts.SyntaxKind.ThisKeyword)
    )
      return
    const key = name(object)
    for (let current: ts.Node | undefined = node.parent; current; current = current.parent) {
      const type = types.get(current)?.get(key)
      if (type) return type
      if (locals.get(current)?.has(key) || (ts.isClassLike(current) && key.startsWith('this.'))) return
    }
  }
  const declare = (scope: ts.Node, id: ts.BindingName) => {
    if (ts.isIdentifier(id)) {
      if (!locals.has(scope)) locals.set(scope, new Set())
      locals.get(scope)!.add(id.text)
    } else for (const el of id.elements) if (ts.isBindingElement(el)) declare(scope, el.name)
  }
  const scan = (node: ts.Node) => {
    if (ts.isParameter(node)) {
      declare(node.parent, node.name)
      rememberType(node.parent, node)
      if (ts.isConstructorDeclaration(node.parent) && ts.isParameterPropertyDeclaration(node, node.parent))
        rememberType(node.parent.parent, node, true)
    }
    if (ts.isPropertyDeclaration(node)) rememberType(node.parent, node, true)
    if (
      (ts.isVariableDeclaration(node) && !(node.initializer && commonJs(node.initializer))) ||
      ts.isFunctionDeclaration(node) ||
      ts.isClassDeclaration(node)
    ) {
      let scope = node.parent
      const functionScoped =
        ts.isVariableDeclaration(node) &&
        ts.isVariableDeclarationList(scope) &&
        !(scope.flags & ts.NodeFlags.BlockScoped)
      while (
        !ts.isSourceFile(scope) &&
        !ts.isFunctionLike(scope) &&
        !ts.isCatchClause(scope) &&
        (functionScoped ||
          !(
            ts.isBlock(scope) ||
            ts.isForStatement(scope) ||
            ts.isForOfStatement(scope) ||
            ts.isForInStatement(scope)
          ))
      )
        scope = scope.parent
      if (node.name && !ts.isSourceFile(scope)) {
        declare(scope, node.name)
        if (
          ts.isIdentifier(node.name) &&
          ((ts.isFunctionDeclaration(node) && node.body) ||
            (ts.isVariableDeclaration(node) &&
              node.initializer &&
              (ts.isArrowFunction(node.initializer) || ts.isFunctionExpression(node.initializer))))
        ) {
          if (!closures.has(scope)) closures.set(scope, new Map())
          const names = closures.get(scope)!
          names.set(node.name.text, names.has(node.name.text) ? null : node.getStart(tree))
        }
      }
      if (ts.isVariableDeclaration(node)) rememberType(scope, node)
    }
    ts.forEachChild(node, scan)
  }
  scan(tree)
  const shadowed = (node: ts.Node, key: string) => {
    for (let current: ts.Node | undefined = node; current; current = current.parent)
      if (locals.get(current)?.has(key)) return true
    return false
  }
  const localName = (key: string) => (direct.has(key) ? key : (types.get(tree)?.get(key) ?? key))
  const exported = (value: ts.Expression, key: string) => {
    if (ts.isIdentifier(value)) out.exports.set(key, localName(value.text))
    if (ts.isCallExpression(value) && direct.has(key)) out.exports.set(key, key)
    // A default singleton has the methods of its class. It need not have a
    // local variable name (export default new Registry()).
    if (ts.isNewExpression(value) && ts.isIdentifier(value.expression))
      out.exports.set(key, value.expression.text)
    if (ts.isObjectLiteralExpression(value) && key === 'default') {
      for (const prop of value.properties) {
        if (ts.isPropertyAssignment(prop) && ts.isIdentifier(prop.initializer)) {
          out.exports.set('default.' + name(prop.name), prop.initializer.text)
        } else if (
          ts.isMethodDeclaration(prop) ||
          ts.isShorthandPropertyAssignment(prop) ||
          (ts.isPropertyAssignment(prop) &&
            (ts.isArrowFunction(prop.initializer) || ts.isFunctionExpression(prop.initializer)))
        ) {
          out.exports.set('default.' + name(prop.name), name(prop.name))
        }
      }
    }
    if (ts.isFunctionExpression(value) || ts.isArrowFunction(value) || ts.isClassExpression(value)) {
      const symbol = name(value.name) || key
      add(symbol, value, ts.isClassExpression(value) ? 'class' : 'function')
      out.exports.set(key, symbol)
    }
  }
  const walk = (node: ts.Node) => {
    if ((ts.isFunctionExpression(node) || ts.isArrowFunction(node)) && aliases.has(node))
      add(aliases.get(node)![0], node)
    if (node.parent && ts.isSourceFile(node.parent) && ts.canHaveModifiers(node)) {
      const mods = ts.getModifiers(node) ?? []
      if (
        mods.some((m) => m.kind === ts.SyntaxKind.ExportKeyword) &&
        !mods.some((m) => m.kind === ts.SyntaxKind.DefaultKeyword)
      ) {
        if (ts.isVariableStatement(node)) {
          for (const decl of node.declarationList.declarations)
            if (ts.isIdentifier(decl.name)) out.exports.set(decl.name.text, localName(decl.name.text))
        } else if ((ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node)) && node.name)
          out.exports.set(node.name.text, node.name.text)
      }
    }
    if (ts.isImportDeclaration(node) && ts.isStringLiteralLike(node.moduleSpecifier)) {
      const clause = node.importClause
      const bindings: Usage['bindings'] = []
      if (clause?.name) bindings.push([clause.name.text, 'default'])
      const group = clause?.namedBindings
      if (group && ts.isNamespaceImport(group)) bindings.push([group.name.text, '*'])
      else group?.elements.forEach((e) => bindings.push([e.name.text, (e.propertyName ?? e.name).text]))
      addImport(node.moduleSpecifier.text, bindings, false, line(node.moduleSpecifier))
    }
    if (
      ts.isExportDeclaration(node) &&
      node.moduleSpecifier &&
      ts.isStringLiteralLike(node.moduleSpecifier)
    ) {
      const bindings: Usage['bindings'] = []
      if (node.exportClause && ts.isNamedExports(node.exportClause))
        node.exportClause.elements.forEach((e) =>
          bindings.push([e.name.text, (e.propertyName ?? e.name).text]),
        )
      addImport(node.moduleSpecifier.text, bindings, true)
    }
    if (
      ts.isExportDeclaration(node) &&
      !node.moduleSpecifier &&
      node.exportClause &&
      ts.isNamedExports(node.exportClause)
    ) {
      for (const item of node.exportClause.elements)
        out.exports.set(item.name.text, (item.propertyName ?? item.name).text)
    }
    if (
      (ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node)) &&
      node.modifiers?.some((m) => m.kind === ts.SyntaxKind.DefaultKeyword)
    )
      out.exports.set('default', name(node.name) || 'default')
    if (ts.isExportAssignment(node)) exported(node.expression, 'default')
    if (
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
      ts.isPropertyAccessExpression(node.left)
    ) {
      const lhs = node.left
      if (ts.isIdentifier(lhs.expression) && lhs.expression.text === 'module' && lhs.name.text === 'exports')
        exported(node.right, 'default')
      else if (name(lhs.expression) === 'exports' || name(lhs.expression) === 'module.exports')
        exported(node.right, lhs.name.text)
    }
    if (
      ts.isFunctionDeclaration(node) ||
      ts.isMethodDeclaration(node) ||
      ts.isGetAccessor(node) ||
      ts.isSetAccessor(node)
    )
      add(name(node.name) || 'default', node)
    if (ts.isConstructorDeclaration(node)) add('constructor', node)
    if (ts.isClassDeclaration(node)) {
      add(name(node.name) || 'default', node, 'class')
      const bases = node.heritageClauses?.flatMap((c) => c.types.map((t) => name(t.expression)))
      if (node.name && bases?.length) (out.bases ??= new Map()).set(node.name.text, bases)
    }
    if (ts.isTypeAliasDeclaration(node) || ts.isInterfaceDeclaration(node) || ts.isEnumDeclaration(node))
      add(name(node.name), node, 'type')
    if (ts.isVariableDeclaration(node) || ts.isPropertyAssignment(node) || ts.isPropertyDeclaration(node)) {
      const init = node.initializer
      if (init && (ts.isArrowFunction(init) || ts.isFunctionExpression(init))) add(name(node.name), node)
      if (
        init &&
        ts.isVariableDeclaration(node) &&
        ts.isVariableStatement(node.parent.parent) &&
        node.parent.parent.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)
      ) {
        const unwrap = (value: ts.Expression) => {
          while (ts.isParenthesizedExpression(value)) value = value.expression
          return value
        }
        const initializer = unwrap(init)
        const factory = ts.isCallExpression(initializer) ? unwrap(initializer.expression) : null
        if (
          (ts.isPropertyAccessExpression(init) &&
            ts.isIdentifier(init.expression) &&
            init.expression.text === 'Math') ||
          (factory && (ts.isFunctionExpression(factory) || ts.isArrowFunction(factory)))
        )
          add(name(node.name), node)
      }
      if (
        init &&
        ts.isCallExpression(init) &&
        ts.isIdentifier(init.expression) &&
        init.expression.text === 'require' &&
        init.arguments[0] &&
        ts.isStringLiteralLike(init.arguments[0])
      ) {
        const bindings: Usage['bindings'] = []
        if (ts.isIdentifier(node.name)) bindings.push([node.name.text, '*'])
        else if (ts.isObjectBindingPattern(node.name)) {
          node.name.elements.forEach((e) => bindings.push([name(e.name), name(e.propertyName ?? e.name)]))
        }
        addImport(init.arguments[0].text, bindings)
      }
    }
    if (ts.isCallExpression(node) || ts.isNewExpression(node)) {
      const callee = node.expression
      const arg = node.arguments?.[0]
      const type = ts.isPropertyAccessExpression(callee) ? instanceType(callee) : undefined
      const owner = ts.findAncestor(node, ts.isFunctionLike)
      const at = { offset: callee.getStart(tree), ...(owner ? { owner: line(owner) } : {}) }
      if (type && ts.isPropertyAccessExpression(callee)) {
        out.calls.push({
          name: callee.name.text,
          receiver: type,
          line: line(callee.name),
          instance: true,
          ...at,
        })
      } else if (
        (callee.kind === ts.SyntaxKind.ImportKeyword ||
          (ts.isIdentifier(callee) && callee.text === 'require')) &&
        arg &&
        ts.isStringLiteralLike(arg)
      )
        addImport(arg.text)
      else if (commonJs(callee)) {
        // A factory pattern used in early releases of many JavaScript libraries.
        const binding = '\0factory' + node.pos
        addImport(commonJs(callee)!, [[binding, 'default']])
        out.calls.push({ name: 'default', receiver: binding, line: line(node), ...at })
      } else if (
        ts.isPropertyAccessExpression(callee) &&
        callee.expression.kind === ts.SyntaxKind.ThisKeyword
      ) {
        out.calls.push({ name: callee.name.text, receiver: 'this', line: line(callee.name), ...at })
      } else if (ts.isIdentifier(callee)) {
        const targetStart = closure(node, callee.text)
        if (targetStart != null)
          (out.localBindings ??= []).push({ targetStart, offset: at.offset, line: line(callee) })
        else if (!shadowed(node, callee.text))
          out.calls.push({ name: callee.text, receiver: '', line: line(callee), ...at })
      } else if (
        ts.isPropertyAccessExpression(callee) &&
        ts.isIdentifier(callee.expression) &&
        !shadowed(node, callee.expression.text)
      ) {
        const fn = callee.name.text
        const invoked =
          !namespaces.has(callee.expression.text) &&
          (fn === 'call' ||
            fn === 'apply' ||
            (fn === 'bind' && ts.isCallExpression(node.parent) && node.parent.expression === node))
        out.calls.push(
          invoked
            ? { name: callee.expression.text, receiver: '', line: line(node), ...at }
            : { name: fn, receiver: callee.expression.text, line: line(callee.name), ...at },
        )
      } else if (
        ts.isPropertyAccessExpression(callee) &&
        ts.isPropertyAccessExpression(callee.expression) &&
        ts.isIdentifier(callee.expression.expression) &&
        namespaces.has(callee.expression.expression.text) &&
        !shadowed(node, callee.expression.expression.text)
      ) {
        out.calls.push({
          name: callee.name.text,
          receiver: name(callee.expression),
          line: line(callee.name),
          ...at,
        })
      }
    }
    ts.forEachChild(node, walk)
  }
  walk(tree)
}

type Resolved = Usage & { targets: string[] }

export function connect(
  files: SourceFile[],
  parsed: Map<string, Parsed>,
  modules = new Map<string, string>(),
  alias?: PathResolver,
  packages?: Packages,
  trace?: Trace,
) {
  const goLinks: Connection[] = []
  const business: BusinessLink[] = []
  const occurrences = new Map<string, DocumentContent['occurrences']>()
  connectContracts(files, parsed, business)
  const goFiles = files.filter((f) => f.language === 'Go')
  if (goFiles.length) {
    connectGo(goFiles, parsed, modules, goLinks, occurrences, business, trace)
    files = files.filter((f) => f.language !== 'Go')
  }
  const polyglot = connectModules(files, parsed, occurrences, packages, trace)
  const paths = new Map(files.map((file) => [file.path, file.language]))
  files = files.filter(
    (file) => scriptLang.has(file.language) || ['Thrift', 'Protobuf'].includes(file.language),
  )
  const stems = new Map<string, string>()
  const imports = new Map<string, Resolved[]>()
  const links = new Map<string, Connection>()
  for (const file of files) {
    if (!scriptLang.has(file.language)) continue
    const stem = file.path.replace(/\.[^/.]+$/, '')
    if (!stems.has(stem) || /\.[jt]sx?$/.test(file.path)) stems.set(stem, file.path)
  }
  const lookup = (key: string) => {
    const clean = posix.normalize(key)
    const lang = paths.get(clean)
    if (lang && (scriptLang.has(lang) || ['CSS', 'Less', 'SCSS'].includes(lang))) return clean
    return (
      stems.get(clean) ?? stems.get(clean.replace(/\.(?:mjs|cjs|jsx|js)$/, '')) ?? stems.get(clean + '/index')
    )
  }
  function resolve(file: SourceFile, usage: Usage): string[] {
    const spec = usage.spec,
      dir = folder(file.path)
    let target: string | undefined
    if (scriptLang.has(file.language)) {
      if (!spec.startsWith('.') && !spec.startsWith('/')) {
        const mapped = alias?.(file.path, spec, lookup)
        if (mapped !== undefined) return mapped && mapped !== file.path ? [mapped] : []
      }
      if (spec.startsWith('.')) target = lookup(posix.join(dir, spec))
      else if (spec.startsWith('@/') || spec.startsWith('~/')) {
        const root = dir.match(/^(.*?)(?:^|\/)src(?:\/|$)/)?.[1]
        target =
          lookup(posix.join(root || '.', 'src', spec.slice(2))) ??
          lookup(posix.join(root || '.', spec.slice(2)))
      } else if (spec.startsWith('src/') || spec.startsWith('/')) target = lookup(spec.replace(/^\//, ''))
    } else if (file.language === 'Thrift' || file.language === 'Protobuf') {
      const rel = posix.join(dir, spec)
      target = paths.has(rel) ? rel : paths.has(spec) ? spec : undefined
      if (target && paths.get(target) !== file.language) return []
    }
    return target && target !== file.path ? [target] : []
  }

  const link = (from: string, to: string, kind: Connection['kind'], name: string) => {
    if (from === to) return
    const key = from + '\0' + to + '\0' + kind
    if (!links.has(key)) links.set(key, { from, to, kind, names: [] })
    const names = links.get(key)!.names
    if (name && !names.includes(name)) names.push(name)
    return links.get(key)
  }
  for (const f of files) {
    const list = parsed.get(f.path)!.imports.map((u) => ({ ...u, targets: resolve(f, u) }))
    imports.set(f.path, list)
    for (const item of list) for (const target of item.targets) link(f.path, target, 'import', item.spec)
  }
  // A class method never makes a same-named top-level export ambiguous.
  // For overloads, prefer the declaration with a body to its signatures.
  const symbols = new Map<string, OutlineItem[]>()
  const symbolKey = (path: string, name: string, receiver = '') => path + '\0' + receiver + '\0' + name
  const bodies = new Set<string>()
  for (const file of files) {
    const info = parsed.get(file.path)!
    info.outline.forEach((item, i) => {
      if (info.nested?.has(i)) return
      const key = symbolKey(file.path, item.name, item.receiver)
      const prototype = info.prototypes?.has(i)
      if (prototype && bodies.has(key)) return
      if (!prototype && !bodies.has(key)) {
        bodies.add(key)
        symbols.set(key, [])
      }
      if (!symbols.has(key)) symbols.set(key, [])
      symbols.get(key)!.push(item)
    })
    for (const [binding, index] of info.returned ?? [])
      symbols.set(symbolKey(file.path, binding), [info.outline[index]])
  }
  const find = (path: string, member: string, receiver = '') =>
    symbols.get(symbolKey(path, member, receiver)) ?? []
  function forwarded(
    path: string,
    member: string,
    visited = new Set<string>(),
  ): { path: string; symbol: string } | undefined {
    const marker = path + '\0' + member
    if (visited.size > 24 || visited.has(marker)) return
    visited.add(marker)
    const info = parsed.get(path)!
    const local = info.exports.get(member)
    const symbol = local ?? member
    if ((!info.esModule || local) && find(path, symbol).length) return { path, symbol }
    // An explicit re-export wins over stars. Two different providers of a
    // wildcard name are ambiguous, independent of the order in the source.
    const refs = imports.get(path) ?? []
    const named = refs.filter(
      (item) =>
        item.reexport &&
        (item.targets.length || !item.spec.startsWith('.')) &&
        item.bindings.some(([key]) => key === member),
    )
    const candidates = named.length
      ? named
      : refs.filter((item) => item.reexport && !item.bindings.length && member !== 'default')
    let match: { path: string; symbol: string } | undefined
    for (const item of candidates) {
      const exported = item.bindings.find(([key]) => key === member)
      for (const target of item.targets) {
        const actual = forwarded(target, exported?.[1] ?? member, visited)
        if (!actual) continue
        if (match && (actual.path !== match.path || actual.symbol !== match.symbol)) return
        match = actual
      }
    }
    return match
  }

  for (const f of files) {
    const calls = parsed.get(f.path)!.calls
    const entries: DocumentContent['occurrences'] = []
    occurrences.set(f.path, entries)
    const bound = new Map<string, { targets: string[]; imported: string }>()
    for (const item of imports.get(f.path)!) {
      if (item.reexport) continue
      for (const [key, imported] of item.bindings) bound.set(key, { targets: item.targets, imported })
    }
    for (const { name, receiver, line, owner, instance, offset } of calls) {
      const [alias, qualifiedClass] = receiver.split('.')
      const binding = bound.get(alias || name)
      if (!binding) continue
      const imported = !receiver && !['default', '*'].includes(binding.imported) ? binding.imported : name
      let member = imported
      let target: string | undefined
      let type: string | undefined
      for (const candidate of binding.targets) {
        const objectName = binding.imported === '*' ? qualifiedClass : binding.imported
        if (receiver && objectName) {
          const object = forwarded(candidate, objectName)
          if (object && find(object.path, object.symbol).some((item) => item.kind === 'class')) {
            if (find(object.path, name, object.symbol).length) {
              target = object.path
              type = object.symbol
              member = name
              break
            }
            continue
          }
        }
        // A statically typed instance must not fall back to some unrelated
        // exported function if its method was not found.
        if (instance || qualifiedClass) continue
        const direct = !receiver && ['default', '*'].includes(binding.imported)
        const property =
          receiver && binding.imported === 'default' && parsed.get(candidate)?.exports.has('default.' + name)
            ? 'default.' + name
            : undefined
        const definition =
          (direct && forwarded(candidate, 'default')) || forwarded(candidate, property || imported)
        if (definition) {
          target = definition.path
          member = definition.symbol
          break
        }
      }
      if (target && target !== f.path) {
        const road = link(f.path, target, 'call', member)
        const declarations = find(target, member, type)
        const targetLine = declarations.length === 1 ? declarations[0].line : undefined
        const typed = type ? { receiver: type } : {}
        if (road && targetLine) {
          road.declarations ??= []
          if (
            !road.declarations.some((d) => d.name === member && d.line === targetLine && d.receiver === type)
          )
            road.declarations.push({ name: member, line: targetLine, ...typed })
        }
        if (targetLine) trace?.(f.path, target, member, targetLine, line, offset, type, owner)
        entries.push({
          target,
          name: member,
          line,
          ...typed,
          ...(targetLine ? { targetLine } : {}),
          ...(owner ? { owner } : {}),
        })
      }
    }
  }
  return { links: [...goLinks, ...links.values(), ...polyglot], occurrences, business }
}
