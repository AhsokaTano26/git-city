import { ownerAt } from './go.ts'
import { connectTypedRpc } from './parsers/rpc.ts'
import type { Parsed } from './analysis.ts'
import type { BusinessLink, SourceFile } from '../shared/model.ts'
import { base, folder } from '../shared/model.ts'
import { isTest, neighborhood } from '../shared/zoning.ts'

interface Operation {
  name: string
  line: number
  service: string
}
export interface Contract {
  namespace: string
  module?: string
  operations: Operation[]
  first: number
  services: string[]
}

/** Keep a two-token window across newlines. Comments and quoted annotation
 * values must never invent a declaration or change the nesting depth. */
export function parseContract(source: string, out: Parsed) {
  const contract: Contract = { namespace: '', operations: [], services: [], first: 1 }
  out.contract = contract
  const declarations = new Set(['service', 'struct', 'enum', 'union', 'exception', 'message'])
  const ident = /^[A-Za-z_]\w*$/
  const tokens =
    /\s+|\/\*[\s\S]*?(?:\*\/|$)|\/\/[^\n]*|#[^\n]*|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|[A-Za-z_][\w.]*|./g
  let prev = '',
    prior = '',
    service = ''
  let depth = 0,
    parens = 0,
    line = 1,
    prevLine = 1
  for (const [word] of source.matchAll(tokens)) {
    if (/^(?:\s|\/\*|\/\/|#)/.test(word)) {
      for (let i = 0; i < word.length; i++) if (word[i] === '\n') line++
      continue
    }
    const literal = word[0] === '"' || word[0] === "'"
    if (!depth && !parens) {
      if (prev === 'package' || (prior === 'namespace' && prev === 'go')) contract.namespace = word
      if (literal) {
        const text = word.slice(1, -1)
        if (prior === 'go_package' && prev === '=') contract.module = text.split(';')[0]
        else if (
          prev === 'include' ||
          prev === 'import' ||
          (prior === 'import' && ['weak', 'public'].includes(prev))
        )
          out.imports.push({ spec: text, bindings: [], line })
      }
    }
    if (!parens && declarations.has(prev) && ident.test(word)) {
      if (prev === 'service' && !depth) {
        service = word
        if (!contract.services.length) contract.first = line
        contract.services.push(word)
      }
      out.outline.push({ name: word, line, kind: prev === 'service' ? 'class' : 'type' })
    }
    if (word === '(') {
      if (
        service &&
        depth === 1 &&
        parens === 0 &&
        ident.test(prev) &&
        !['returns', 'throws', 'option'].includes(prev) &&
        (prior === '>' || /^[A-Za-z_][\w.]*$/.test(prior))
      ) {
        contract.operations.push({ name: prev, line: prevLine, service })
        out.outline.push({ name: prev, line: prevLine, receiver: service, kind: 'function' })
      }
      parens++
    }
    if (word === ')') parens = Math.max(0, parens - 1)
    if (word === '{') depth++
    if (word === '}') {
      depth = Math.max(0, depth - 1)
      if (!depth) service = ''
    }
    prior = prev
    prev = word
    prevLine = line
  }
}

interface Definition {
  path: string
  contract: Contract
  names: Set<string>
  api: boolean
}
const lower = (name: string) =>
  name.toLowerCase().replace(/[_-]?(?:api|service|client|handler|server|impl|svc|pb)$/i, '')
const outside = (path: string) => /(^|\/)(api|http|rest)(\/|$)/i.test(path)
function definition(file: SourceFile, c: Contract): Definition {
  const stem = base(file.path).replace(/\.(?:proto|thrift)$/, '')
  const names = new Set(
    [stem, c.namespace.split('.').at(-1) ?? '', base(c.module ?? ''), ...c.services]
      .map(lower)
      .filter(Boolean),
  )
  return {
    path: file.path,
    contract: c,
    names,
    api: file.language === 'Thrift' && (outside(file.path) || /_api$/i.test(stem)),
  }
}

/** IDL remains addressable even when all generated clients were eliminated.
 * Ambiguous name-only matches are discarded. All such static hints are marked. */
export function connectContracts(files: SourceFile[], parsed: Map<string, Parsed>, links: BusinessLink[]) {
  const contracts: Definition[] = []
  const ops = new Map<string, { def: Definition; op: Operation }[]>()
  for (const f of files) {
    const info = parsed.get(f.path)?.contract
    if (!info) continue
    const def = definition(f, info)
    contracts.push(def)
    for (const op of info.operations) {
      if (!ops.has(op.name)) ops.set(op.name, [])
      ops.get(op.name)!.push({ op, def })
    }
  }
  if (!contracts.length) return
  const seen = new Set<string>()
  const add = (link: BusinessLink) => {
    const key = [link.kind, link.from, link.to, link.line, link.targetLine, link.name].join('\0')
    if (seen.has(key)) return
    seen.add(key)
    links.push({ ...link, inferred: true })
  }
  connectTypedRpc(files, parsed, add)
  for (const file of files) {
    if (file.language !== 'Go' || isTest(file.path)) continue
    const path = file.path,
      info = parsed.get(path)!,
      go = info.go
    if (!go || go.toolOnly) continue
    const area = lower(base(neighborhood(path, file.relative).area))
    const folderName = lower(base(folder(path)))
    const related = new Set<Definition>()
    for (const item of info.imports) {
      const spec = item.spec
      const kitex = /(?:^|\/)kitex_gen\/([^/]+)/.exec(spec)?.[1]
      const other = /(?:^|\/)(?:pb|gen|proto|generated)\/([^/]+)/.exec(spec)?.[1]
      const exact = contracts.filter((d) => d.contract.module === spec)
      const candidates = exact.length
        ? exact
        : contracts.filter(
            (d) =>
              !d.api && ((!!kitex && d.names.has(lower(kitex))) || (!!other && d.names.has(lower(other)))),
          )
      if (candidates.length !== 1) continue
      const d = candidates[0]
      if (related.has(d)) continue
      related.add(d)
      add({
        from: path,
        to: d.path,
        kind: 'schema',
        line: item.line ?? 1,
        targetLine: d.contract.first,
        name: d.contract.services.join(' · ') || base(d.path),
      })
    }
    for (const fn of go.defs) {
      const possible = ops.get(fn.name)
      if (!possible) continue
      const handler = /handler|controller|_?api\b/i.test(path)
      const receiver = fn.receiver ?? ''
      const candidates = possible.filter(({ def }) => {
        const locality = def.names.has(area) || def.names.has(folderName) || def.names.has(lower(receiver))
        if (def.api)
          return handler && locality && (!receiver || /gateway|controller|\/api\/|hertz_handler/i.test(path))
        return (
          (locality || related.has(def)) &&
          !!receiver &&
          (/(?:handler|impl|server)\b/i.test(receiver) || /(?:^|\/)(?:handler|server|impl)s?\./i.test(path))
        )
      })
      if (candidates.length !== 1) continue
      const { def, op } = candidates[0]
      add({ from: def.path, to: path, kind: 'implements', name: fn.name, line: op.line, targetLine: fn.line })
    }
    for (const call of go.methods) {
      const possible = ops.get(call.name)
      if (!possible) continue
      const parts = call.ref.parts ?? []
      const hint = [call.ref.type ?? '', ...parts].join('.').replaceAll('()', '')
      if (!/rpc|client|stub|grpc|kitex/i.test(hint)) continue
      const local = possible.filter(({ def }) => !def.api && related.has(def))
      const hinted = possible.filter(
        ({ def }) => !def.api && hint.split('.').some((p) => def.names.has(lower(p))),
      )
      const agreed = hinted.filter(({ def }) => related.has(def))
      const matches = agreed.length ? agreed : hinted.length ? hinted : local
      if (matches.length !== 1) continue
      const { def, op } = matches[0]
      const parent = ownerAt(go, call.line)
      add({
        from: path,
        to: def.path,
        kind: 'rpc',
        line: call.line,
        name: op.name,
        targetLine: op.line,
        callerLine: parent,
      })
    }
  }
}
