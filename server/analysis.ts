import ts from 'typescript'
import { posix } from 'node:path'
import type { BusinessLink, Connection, DocumentContent, OutlineItem, SourceFile } from '../shared/model.ts'
import { base, folder, lineCount } from '../shared/model.ts'
import { language } from './languages.ts'
import { connectGo, parseGo } from './go.ts'
import type { GoSource } from './go.ts'
import type { PathResolver } from './paths.ts'
import { parseContract, connectContracts, type Contract } from './contracts.ts'

interface Usage {
  line?: number
  spec: string
  bindings: [string, string][]
  reexport?: boolean
}
type Call = { receiver: string; name: string; line: number }

export interface Parsed {
  lines: number
  outline: OutlineItem[]
  imports: Usage[]
  calls: Call[]
  exports: Map<string, string>
  go?: GoSource
  contract?: Contract
}

const scriptLang = new Set(['JavaScript', 'TypeScript', 'Vue', 'Svelte', 'Astro'])

export function parseFile(path: string, source: string): Parsed {
  const result: Parsed = { lines: lineCount(source), outline: [], imports: [], calls: [], exports: new Map() }
  const lang = language(path)!
  if (scriptLang.has(lang)) {
    try {
      parseScript(path, source, result)
    } catch {
      /* Malformed or deeply nested code still gets a building and a reader. */
    }
  } else if (lang === 'Go') parseGo(source, result)
  else if (lang === 'Thrift' || lang === 'Protobuf') parseContract(source, result)
  else if (lang === 'Python') parsePython(source, result)
  else parseCommon(source, result)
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
    if (name && name.length < 160) out.outline.push({ name, line: line(node), kind })
  }
  const addImport = (spec: string, bindings: Usage['bindings'] = [], reexport = false) =>
    out.imports.push({ spec, bindings, reexport })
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
  const declare = (scope: ts.Node, id: ts.BindingName) => {
    if (ts.isIdentifier(id)) {
      if (!locals.has(scope)) locals.set(scope, new Set())
      locals.get(scope)!.add(id.text)
    } else for (const el of id.elements) if (ts.isBindingElement(el)) declare(scope, el.name)
  }
  const scan = (node: ts.Node) => {
    if (ts.isParameter(node)) declare(node.parent, node.name)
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
      if (node.name && !ts.isSourceFile(scope)) declare(scope, node.name)
    }
    ts.forEachChild(node, scan)
  }
  scan(tree)
  const shadowed = (node: ts.Node, key: string) => {
    for (let current: ts.Node | undefined = node; current; current = current.parent)
      if (locals.get(current)?.has(key)) return true
    return false
  }
  const exported = (value: ts.Expression, key: string) => {
    if (ts.isIdentifier(value)) out.exports.set(key, value.text)
    if (ts.isObjectLiteralExpression(value) && key === 'default') {
      for (const prop of value.properties) {
        if (ts.isPropertyAssignment(prop) && ts.isIdentifier(prop.initializer)) {
          out.exports.set('default.' + name(prop.name), prop.initializer.text)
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
    if (ts.isImportDeclaration(node) && ts.isStringLiteralLike(node.moduleSpecifier)) {
      const clause = node.importClause
      const bindings: Usage['bindings'] = []
      if (clause?.name) bindings.push([clause.name.text, 'default'])
      const group = clause?.namedBindings
      if (group && ts.isNamespaceImport(group)) bindings.push([group.name.text, '*'])
      else group?.elements.forEach((e) => bindings.push([e.name.text, (e.propertyName ?? e.name).text]))
      addImport(node.moduleSpecifier.text, bindings)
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
    if (ts.isClassDeclaration(node)) add(name(node.name) || 'default', node, 'class')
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
      if (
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
        out.calls.push({ name: 'default', receiver: binding, line: line(node) })
      } else if (ts.isIdentifier(callee) && !shadowed(node, callee.text))
        out.calls.push({ name: callee.text, receiver: '', line: line(node) })
      else if (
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
            ? { name: callee.expression.text, receiver: '', line: line(node) }
            : { name: fn, receiver: callee.expression.text, line: line(node) },
        )
      }
    }
    ts.forEachChild(node, walk)
  }
  walk(tree)
}

function collectCalls(code: string, line: number, out: Parsed, skip?: string) {
  for (const m of code.matchAll(/(?:\b([a-zA-Z_$][\w$]*)\s*(?:\.|::)\s*)?\b([A-Za-z_$][\w$]*)\s*\(/g)) {
    if (m[2] !== skip && !/^(if|while|for|return|catch|switch)$/.test(m[2]))
      out.calls.push({ receiver: m[1] || '', name: m[2], line })
  }
}

function parsePython(source: string, out: Parsed) {
  const lines = source
    .replace(/("""|''')[\s\S]*?\1/g, (m) => m.replace(/[^\n]/g, ' '))
    .replace(/"(?:\\.|[^"\n])*"|'(?:\\.|[^'\n])*'|#[^\n]*/g, ' ')
    .split('\n')
  for (let i = 0; i < lines.length; i++) {
    let code = lines[i].trim()
    const def = /^(?:async\s+)?(def|class)\s+(\w+)/.exec(code)
    if (def) out.outline.push({ name: def[2], line: i + 1, kind: def[1] === 'class' ? 'class' : 'function' })
    if (/^(?:from|import)\s/.test(code)) {
      while ((code.endsWith('\\') || (code.includes('(') && !code.includes(')'))) && i + 1 < lines.length)
        code = code.replace(/\\$/, '') + ' ' + lines[++i].trim()
      const from = /^(?:from\s+([\w.]+)\s+)?import\s+(.+)/.exec(code)
      if (!from) continue
      for (const part of from[2].replace(/[()]/g, '').split(',')) {
        const [original, alias] = part.trim().split(/\s+as\s+/)
        if (!original) continue
        const mod = from[1]
        out.imports.push({
          spec: mod || original,
          bindings: [[alias || original.split('.').at(-1)!, mod ? original : '*']],
        })
      }
    } else collectCalls(code, i + 1, out, def?.[2])
  }
}

// Conservative file-level hints for additional languages. No code in the source tree is executed.
function parseCommon(source: string, out: Parsed) {
  const stripped = source.replace(/\/\*[\s\S]*?\*\//g, (s) => s.replace(/[^\n]/g, ' '))
  const lines = stripped.split('\n')
  for (let i = 0; i < lines.length; i++) {
    const code = lines[i].trim().replace(/\/\/.*$/, '')
    const inc =
      /^(?:#\s*include|@(?:import|use|forward)|require(?:_relative)?|import|source)\s*[(]?\s*["'<]([^"'>]+)["'>]/.exec(
        code,
      )
    const java = /^(?:import|using)\s+([\w.]+)\b/.exec(code)
    const rust = /^(?:pub\s+)?(?:mod|use)\s+([\w:]+)/.exec(code)
    if (inc) out.imports.push({ spec: inc[1], bindings: [] })
    else if (java)
      out.imports.push({ spec: java[1].replaceAll('.', '/'), bindings: [[java[1].split('.').at(-1)!, '*']] })
    else if (rust) {
      const parts = rust[1]
        .replace(/^(?:crate|self)::/, '')
        .split('::')
        .filter(Boolean)
      const fn = parts.length > 1 ? parts.pop()! : '*'
      out.imports.push({ spec: parts.join('/'), bindings: [[fn === '*' ? parts.at(-1)! : fn, fn]] })
    } else {
      const match =
        /\b(?:func(?:\s+\([^)]*\))?|def|fn|fun|function|sub|class|struct|interface|proc)\s+([A-Za-z_$][\w$]*)/.exec(
          code,
        ) ?? /^(?:[A-Za-z_$][\w$<>*:&]*\s+)+([\w$]+)\s*\([^;]*\)\s*(?:const\s*)?\{/.exec(code)
      if (match)
        out.outline.push({
          name: match[1],
          line: i + 1,
          kind: /\b(class|struct|interface)\b/.test(code) ? 'class' : 'function',
        })
      collectCalls(code.replace(/"[^"]*"|'[^']*'/g, ''), i + 1, out, match?.[1])
    }
  }
}

type Resolved = Usage & { targets: string[] }

export function connect(
  files: SourceFile[],
  parsed: Map<string, Parsed>,
  modules = new Map<string, string>(),
  alias?: PathResolver,
) {
  const goLinks: Connection[] = []
  const business: BusinessLink[] = []
  const occurrences = new Map<string, DocumentContent['occurrences']>()
  const goFiles = files.filter((f) => f.language === 'Go')
  if (goFiles.length) {
    connectGo(goFiles, parsed, modules, goLinks, occurrences, business)
    connectContracts(files, parsed, business)
    files = files.filter((f) => f.language !== 'Go')
  }
  const paths = new Set(files.map((f) => f.path))
  const stems = new Map<string, string>()
  const family = (lang: string) => (scriptLang.has(lang) ? 'script' : lang === 'Python' ? 'python' : 'other')
  const suffixes = new Map<string, string | null>()
  const imports = new Map<string, Resolved[]>()
  const links = new Map<string, Connection>()
  for (const file of files) {
    const stem = file.path.replace(/\.[^/.]+$/, '')
    const index = family(file.language) + '\0' + stem
    if (!stems.has(index) || /\.[jt]sx?$/.test(file.path)) stems.set(index, file.path)
    const parts = stem.split('/')
    for (let i = Math.max(0, parts.length - 6); i < parts.length; i++) {
      const key = parts.slice(i).join('/')
      suffixes.set(key, suffixes.has(key) ? null : file.path)
    }
  }
  const lookupFor = (lang: string, key: string) => {
    const clean = posix.normalize(key)
    const group = family(lang)
    if (
      paths.has(clean) &&
      (family(language(clean)!) === group ||
        group === 'other' ||
        (group === 'script' && ['CSS', 'Less', 'SCSS'].includes(language(clean)!)))
    )
      return clean
    const root = group + '\0' + clean
    if (group === 'script')
      return (
        stems.get(root) ?? stems.get(root.replace(/\.(?:mjs|cjs|jsx|js)$/, '')) ?? stems.get(root + '/index')
      )
    if (group === 'python') return stems.get(root) ?? stems.get(root + '/__init__')
    return stems.get(root) ?? stems.get(root + '/mod')
  }
  function resolve(file: SourceFile, usage: Usage): string[] {
    const lookup = (key: string) => lookupFor(file.language, key)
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
    } else if (file.language === 'Python') {
      const dots = spec.match(/^\.+/)?.[0].length ?? 0
      const key = spec.slice(dots).replaceAll('.', '/')
      const root = dots ? posix.join(dir, '../'.repeat(dots - 1), key) : key
      const child = usage.bindings[0]?.[1]
      if (child && child !== '*') target = lookup(posix.join(root, child))
      target ??= lookup(root) ?? lookup('src/' + root) ?? lookup(posix.join(dir, key))
    } else if (file.language === 'Thrift' || file.language === 'Protobuf') {
      const rel = posix.join(dir, spec)
      target = paths.has(rel) ? rel : paths.has(spec) ? spec : undefined
      if (target && language(target) !== file.language) return []
    } else {
      target =
        lookup(posix.join(dir, spec)) ??
        lookup(spec) ??
        lookup('src/' + spec) ??
        suffixes.get(spec) ??
        suffixes.get(base(spec).replace(/\.[^.]+$/, '')) ??
        undefined
    }
    return target && target !== file.path ? [target] : []
  }

  const link = (from: string, to: string, kind: Connection['kind'], name: string) => {
    if (from === to) return
    const key = from + '\0' + to + '\0' + kind
    if (!links.has(key)) {
      const hint = kind === 'call' && !scriptLang.has(language(from)!)
      links.set(key, { from, to, kind, names: [], ...(hint ? { inferred: true } : {}) })
    }
    const names = links.get(key)!.names
    if (name && !names.includes(name)) names.push(name)
    return links.get(key)
  }
  for (const f of files) {
    const list = parsed.get(f.path)!.imports.map((u) => ({ ...u, targets: resolve(f, u) }))
    imports.set(f.path, list)
    for (const item of list) for (const target of item.targets) link(f.path, target, 'import', item.spec)
  }
  const symbols = new Map(files.map((f) => [f.path, new Set(parsed.get(f.path)!.outline.map((o) => o.name))]))
  const hasName = (path: string, name: string) => symbols.get(path)?.has(name)
  function forwarded(
    path: string,
    member: string,
    visited = new Set<string>(),
  ): { path: string; symbol: string } | undefined {
    const marker = path + '\0' + member
    if (visited.size > 24 || visited.has(marker)) return
    visited.add(marker)
    const symbol = parsed.get(path)?.exports.get(member) ?? member
    if (hasName(path, symbol)) return { path, symbol }
    for (const item of imports.get(path) ?? []) {
      if (!item.reexport) continue
      const exported = item.bindings.find(([name]) => name === member)
      if (!exported && (item.bindings.length || member === 'default')) continue
      for (const target of item.targets) {
        const actual = forwarded(target, exported?.[1] ?? member, visited)
        if (actual) return actual
      }
    }
  }

  for (const f of files) {
    const calls = parsed.get(f.path)!.calls
    const entries: DocumentContent['occurrences'] = []
    occurrences.set(f.path, entries)
    const bound = new Map<string, { targets: string[]; imported: string }>()
    const wildcard = new Set<string>()
    for (const item of imports.get(f.path)!) {
      if (item.reexport) continue
      for (const [key, imported] of item.bindings) bound.set(key, { targets: item.targets, imported })
      if (!scriptLang.has(f.language) && (!item.bindings.length || item.bindings[0]?.[0] === '*'))
        item.targets.forEach((t) => wildcard.add(t))
    }
    for (const { name, receiver, line } of calls) {
      const binding = bound.get(receiver || name)
      const imported =
        !receiver && binding && !['default', '*'].includes(binding.imported) ? binding.imported : name
      let member = imported
      let target: string | undefined
      if (binding) {
        for (const candidate of binding.targets) {
          const direct = !receiver && ['default', '*'].includes(binding.imported)
          const property =
            receiver &&
            binding.imported === 'default' &&
            parsed.get(candidate)?.exports.get('default.' + name)
          const definition =
            (direct && forwarded(candidate, 'default')) || forwarded(candidate, property || imported)
          if (definition) {
            target = definition.path
            member = definition.symbol
            break
          }
        }
        if (!target && binding.targets.length === 1 && !scriptLang.has(f.language))
          target = binding.targets[0]
      } else if (!receiver && !hasName(f.path, name) && wildcard.size) {
        const from = [...wildcard].filter((p) => hasName(p, name))
        if (from.length === 1) target = from[0]
      }
      if (target && target !== f.path) {
        const road = link(f.path, target, 'call', member)
        const declarations = parsed.get(target)?.outline.filter((o) => o.name === member) ?? []
        const targetLine =
          declarations.length === 1 && scriptLang.has(f.language) ? declarations[0].line : undefined
        if (road && targetLine) {
          road.declarations ??= []
          if (!road.declarations.some((d) => d.name === member))
            road.declarations.push({ name: member, line: targetLine })
        }
        entries.push({ target, name: member, line, ...(targetLine ? { targetLine } : {}) })
      }
    }
  }
  return { links: [...goLinks, ...links.values()], occurrences, business }
}
