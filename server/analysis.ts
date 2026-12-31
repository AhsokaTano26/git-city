import ts from 'typescript'
import { posix } from 'node:path'
import type { Connection, DocumentContent, OutlineItem, SourceFile } from '../shared/model.ts'
import { base, folder, lineCount } from '../shared/model.ts'
import { language } from './languages.ts'

interface Usage {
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
  goToolOnly?: boolean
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
  } else if (lang === 'Python') parsePython(source, result)
  else parseCommon(lang, source, result)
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
  const tree = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, false, kind)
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
  const exported = (value: ts.Expression, key: string) => {
    if (ts.isIdentifier(value)) out.exports.set(key, value.text)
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
      } else if (ts.isIdentifier(callee))
        out.calls.push({ name: callee.text, receiver: '', line: line(node) })
      else if (ts.isPropertyAccessExpression(callee) && ts.isIdentifier(callee.expression)) {
        out.calls.push({ name: callee.name.text, receiver: callee.expression.text, line: line(node) })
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
function parseCommon(lang: string, source: string, out: Parsed) {
  let goBlock = false
  const stripped = source.replace(/\/\*[\s\S]*?\*\//g, (s) => s.replace(/[^\n]/g, ' '))
  // A go:generate directive is a source input worth reading, but is not the
  // package implementation. Never redirect imports to it once output is gone.
  if (lang === 'Go') {
    out.goToolOnly =
      /^\/\/go:build\s+ignore\s*$/m.test(stripped) ||
      /^\s*package\s+\w+\s*;?\s*$/.test(stripped.replace(/\/\/.*$/gm, ''))
  }
  const lines = stripped.split('\n')
  for (let i = 0; i < lines.length; i++) {
    const code = lines[i].trim().replace(/\/\/.*$/, '')
    if (lang === 'Go' && /^import\s*\(/.test(code)) {
      goBlock = true
      continue
    }
    if (goBlock && code.startsWith(')')) {
      goBlock = false
      continue
    }
    const inc =
      /^(?:#\s*include|@(?:import|use|forward)|require(?:_relative)?|import|source)\s*[(]?\s*["'<]([^"'>]+)["'>]/.exec(
        code,
      )
    const go = lang === 'Go' && /^(?:import\s+)?(?:(\w+)\s+)?"([^"]+)"/.exec(code)
    const java = /^(?:import|using)\s+([\w.]+)\b/.exec(code)
    const rust = /^(?:pub\s+)?(?:mod|use)\s+([\w:]+)/.exec(code)
    if (go && (goBlock || code.startsWith('import'))) {
      out.imports.push({ spec: go[2], bindings: [[go[1] || base(go[2]), '*']] })
    } else if (inc) out.imports.push({ spec: inc[1], bindings: [] })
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

export function connect(files: SourceFile[], parsed: Map<string, Parsed>) {
  const paths = new Set(files.map((f) => f.path))
  const stems = new Map<string, string>()
  const dirs = new Map<string, string[]>()
  const suffixes = new Map<string, string | null>()
  const imports = new Map<string, Resolved[]>()
  const links = new Map<string, Connection>()
  const occurrences = new Map<string, DocumentContent['occurrences']>()
  for (const file of files) {
    const stem = file.path.replace(/\.[^/.]+$/, '')
    if (!stems.has(stem) || /\.[jt]sx?$/.test(file.path)) stems.set(stem, file.path)
    const dir = folder(file.path)
    if (!dirs.has(dir)) dirs.set(dir, [])
    dirs.get(dir)!.push(file.path)
    const parts = stem.split('/')
    for (let i = Math.max(0, parts.length - 6); i < parts.length; i++) {
      const key = parts.slice(i).join('/')
      suffixes.set(key, suffixes.has(key) ? null : file.path)
    }
  }
  const lookup = (key: string) => {
    const clean = posix.normalize(key)
    if (paths.has(clean)) return clean
    return (
      stems.get(clean) ??
      stems.get(clean.replace(/\.(?:mjs|cjs|jsx|js)$/, '')) ??
      stems.get(clean + '/index') ??
      stems.get(clean + '/__init__') ??
      stems.get(clean + '/mod')
    )
  }
  function resolve(file: SourceFile, usage: Usage): string[] {
    const spec = usage.spec,
      dir = folder(file.path)
    let target: string | undefined
    if (scriptLang.has(file.language)) {
      if (spec.startsWith('.')) target = lookup(posix.join(dir, spec))
      else if (spec.startsWith('@/') || spec.startsWith('~/'))
        target = lookup('src/' + spec.slice(2)) ?? lookup(spec.slice(2))
      else if (spec.startsWith('src/') || spec.startsWith('/')) target = lookup(spec.replace(/^\//, ''))
    } else if (file.language === 'Python') {
      const dots = spec.match(/^\.+/)?.[0].length ?? 0
      const key = spec.slice(dots).replaceAll('.', '/')
      const root = dots ? posix.join(dir, '../'.repeat(dots - 1), key) : key
      const child = usage.bindings[0]?.[1]
      if (child && child !== '*') target = lookup(posix.join(root, child))
      target ??= lookup(root) ?? lookup('src/' + root) ?? lookup(posix.join(dir, key))
    } else if (file.language === 'Go') {
      const matches = [...dirs.keys()].filter((d) => d !== '.' && (spec.endsWith('/' + d) || spec === d))
      const best = matches.sort((a, b) => b.length - a.length)[0]
      return best
        ? dirs
            .get(best)!
            .filter((p) => p.endsWith('.go') && !p.endsWith('_test.go') && !parsed.get(p)?.goToolOnly)
        : []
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
    if (!links.has(key)) links.set(key, { from, to, kind, names: [] })
    const names = links.get(key)!.names
    if (name && !names.includes(name)) names.push(name)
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
      if (!item.bindings.length || item.bindings[0]?.[0] === '*') item.targets.forEach((t) => wildcard.add(t))
    }
    if (f.language === 'Go') dirs.get(folder(f.path))?.forEach((t) => wildcard.add(t))
    for (const { name, receiver, line } of calls) {
      const binding = bound.get(receiver || name)
      const imported =
        !receiver && binding && !['default', '*'].includes(binding.imported) ? binding.imported : name
      let member = imported
      let target: string | undefined
      if (binding) {
        for (const candidate of binding.targets) {
          const direct = !receiver && ['default', '*'].includes(binding.imported)
          const definition = (direct && forwarded(candidate, 'default')) || forwarded(candidate, imported)
          if (definition) {
            target = definition.path
            member = definition.symbol
            break
          }
        }
        // Go imports refer to packages. The last visible file may not define
        // the member at all, e.g. middleware.go next to generated routes.
        if (!target && binding.targets.length === 1 && f.language !== 'Go') target = binding.targets[0]
      } else if (!receiver && !hasName(f.path, name) && wildcard.size) {
        const from = [...wildcard].filter((p) => hasName(p, name))
        if (from.length === 1) target = from[0]
      }
      if (target && target !== f.path) {
        link(f.path, target, 'call', member)
        entries.push({ target, name: member, line })
      }
    }
  }
  return { links: [...links.values()], occurrences }
}
