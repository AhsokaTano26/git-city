import type { Node } from 'web-tree-sitter'
import type { Parsed, Usage } from '../analysis.ts'
import type { OutlineItem } from '../../shared/model.ts'

export type Visitor = Record<string, (node: Node, facts: Facts) => void>
export const field = (n: Node, key: string) => n.childForFieldName(key)
export const named = (n: Node, type: string) => n.namedChildren.find((c) => c.type === type)
export const line = (n: Node) => n.startPosition.row + 1
export const value = (n: Node | null | undefined) =>
  n && n.endIndex - n.startIndex <= 1024 ? n.text.trim() : ''
export const unquote = (s: string) => s.replace(/^(?:['"<`]|\[)|(?:['">`]|\])$/g, '')
export const identifier = (n: Node) => field(n, 'name') ?? n.firstNamedChild
export const qualified = (s: string) =>
  s
    .replace(/\s+/g, '')
    .replace(/^(?:global::|\\|::)/, '')
    .replace(/::|\\|\?\.|->/g, '.')
const word = /^[\p{L}_$][\p{L}\p{N}\p{M}_$?!'-]*$/u
type Region = { end: number; name: string; line: number }

// The cache retains strings and positions only, never a syntax node or a source buffer.
export class Facts {
  out: Parsed
  private ignoredUntil = 0
  private types: Region[] = []
  private routines: Region[] = []
  private locals = new Map<string, { end: number; type: string }[]>()
  constructor(out: Parsed) {
    this.out = out
  }

  visit(root: Node, visitor: Visitor) {
    const nodes = root.descendantsOfType(Object.keys(visitor))
    for (const n of nodes) {
      if (!n.isNamed || n.isMissing || n.startIndex < this.ignoredUntil) continue
      while (this.types.length && this.types.at(-1)!.end <= n.startIndex) this.types.pop()
      while (this.routines.length && this.routines.at(-1)!.end <= n.startIndex) this.routines.pop()
      visitor[n.type]?.(n, this)
    }
  }

  // Descendants appear in source order. Skip quoted forms, parameter lists and
  // discarded expressions without scanning their children for calls.
  ignore(n: Node) {
    this.ignoredUntil = Math.max(this.ignoredUntil, n.endIndex)
  }

  enclose(n: Node, name: string) {
    this.types.push({ end: n.endIndex, name, line: line(n) })
  }
  get receiver() {
    return this.types.at(-1)?.name
  }
  get owner() {
    return this.routines.at(-1)?.line
  }

  define(
    n: Node,
    id: Node | null | undefined,
    kind: OutlineItem['kind'] = 'function',
    options: { name?: string; receiver?: string; prototype?: boolean; end?: number } = {},
  ) {
    const name = options.name ?? value(id)
    if (!id || !name || name.length > 160 || /[\n\r\0]/.test(name)) return
    const receiver = options.receiver ?? (kind === 'function' ? this.receiver : undefined)
    const index = this.out.outline.length
    if (this.owner) (this.out.nested ??= new Set()).add(index)
    if (options.prototype) (this.out.prototypes ??= new Set()).add(index)
    if (kind === 'function' && !options.prototype)
      (this.out.spans ??= new Map()).set(index, {
        start: n.startIndex,
        stop: options.end ?? n.endIndex,
        last: n.endPosition.row + 1,
      })
    this.out.outline.push({ name, line: line(id), kind, ...(receiver ? { receiver } : {}) })
    const region = { end: options.end ?? n.endIndex, name, line: line(id) }
    if (kind === 'class') this.types.push(region)
    if (kind === 'function' && !options.prototype) this.routines.push(region)
  }

  use(
    n: Node,
    spec: string,
    mode?: Usage['mode'],
    bindings: Usage['bindings'] = [],
    options: Partial<Usage> = {},
  ) {
    if (spec && spec.length <= 1024 && !/[\0\r\n]/.test(spec))
      this.out.imports.push({ spec, mode, bindings, line: line(n), ...options })
  }

  // A variable or parameter with no recoverable type still shadows an imported name.
  local(n: Node, key: string, type = '', end?: number) {
    if (!word.test(key)) return
    if (!this.locals.has(key)) this.locals.set(key, [])
    const scopeEnd = end ?? this.routines.at(-1)?.end ?? this.types.at(-1)?.end ?? Infinity
    const stack = this.locals.get(key)!
    while (stack.length && stack.at(-1)!.end <= n.startIndex) stack.pop()
    stack.push({ end: scopeEnd, type: qualified(type).replace(/<.*>$/, '') })
  }

  call(n: Node | null | undefined, expression = value(n)) {
    if (!n || !expression || expression.length > 512) return
    const parts = qualified(expression.replace(/(?:\bnew\s+|<[^<>]*>|\(\))/g, '')).split('.')
    const name = parts.pop()!
    if (!word.test(name) || parts.some((p) => !word.test(p))) return
    if (['this', 'self', '$this'].includes(parts[0]) && parts.length > 1) parts.shift()
    const stack = this.locals.get(parts[0] ?? name)
    while (stack?.length && stack.at(-1)!.end <= n.startIndex) stack.pop()
    if (stack?.length) {
      const type = stack.at(-1)!.type
      if (!type || !parts.length) return
      parts[0] = type
    }
    const owner = this.owner
    this.out.calls.push({
      name,
      offset: n.startIndex,
      receiver: parts.join('.'),
      line: line(n),
      ...(owner ? { owner } : {}),
    })
  }
}

export const defineClass = (n: Node, f: Facts) => {
  const id = identifier(n)
  f.define(n, id, 'class')
  const parent =
    field(n, 'superclasses') ??
    field(n, 'superclass') ??
    named(n, 'base_list') ??
    named(n, 'delegation_specifiers') ??
    field(n, 'interfaces')
  if (!parent) return
  const bases = (parent.namedChildCount ? parent.namedChildren : [parent])
    .map((v) =>
      qualified(
        value(v)
          .replace(/\(.*$/, '')
          .replace(/^(?:extends|implements)\s+/, ''),
      ),
    )
    .filter(Boolean)
  if (bases.length) (f.out.bases ??= new Map()).set(value(id), bases)
}
export const defineType = (n: Node, f: Facts) => f.define(n, identifier(n), 'type')
export const defineFunction = (n: Node, f: Facts) => f.define(n, identifier(n))
export const invoke = (n: Node, f: Facts) => f.call(field(n, 'function') ?? n.firstNamedChild)
export function assign(n: Node, f: Facts) {
  const name = field(n, 'name') ?? field(n, 'left') ?? field(n, 'pattern')
  const val = field(n, 'value') ?? field(n, 'right')
  let type = value(field(n, 'type'))
  if (!type || /^(?:var|let|auto|val|final)$/.test(type)) {
    type =
      val &&
      /^(?:call|call_expression|object_creation_expression|constructor_invocation|new_expression)$/.test(
        val.type,
      )
        ? value(field(val, 'type') ?? val.firstNamedChild).replace(/::new$/, '')
        : ''
  }
  f.local(n, value(name), type)
}
