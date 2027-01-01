import type { Node } from 'web-tree-sitter'
import {
  defineFunction,
  field,
  named,
  qualified,
  unquote,
  value,
  invoke,
  type Visitor,
  type Facts,
} from './facts.ts'

export const zig: Visitor = {
  function_declaration(n, f) {
    defineFunction(n, f)
    if (!f.receiver && value(field(n, 'name')) === 'main' && field(n, 'body')) f.out.entry = true
  },
  variable_declaration(n, f) {
    const body = n.lastNamedChild
    if (body && /^(?:struct|enum|union|opaque)_declaration$/.test(body.type))
      f.define(n, n.firstNamedChild, 'class')
  },
  builtin_function(n, f) {
    if (value(n.firstNamedChild) !== '@import') return
    const target = named(n, 'arguments')?.firstNamedChild
    if (target?.type !== 'string') return
    const selection = n.parent?.type === 'field_expression' ? n.parent : null
    const parent = selection?.parent ?? n.parent
    const alias = parent?.type === 'variable_declaration' ? value(parent.firstNamedChild) : ''
    f.use(
      n,
      unquote(value(target)),
      'module',
      alias ? [[alias, selection ? value(field(selection, 'member')) : '*']] : [],
    )
  },
  call_expression: invoke,
}

export const pascal: Visitor = {
  program(_n, f) {
    f.out.entry = true
  },
  unit(n, f) {
    f.out.namespace = value(named(n, 'moduleName'))
  },
  declUses(n, f) {
    for (const m of n.namedChildren)
      if (m.type === 'moduleName') {
        const spec = value(m)
        f.use(m, spec, 'namespace', [[spec, '*']])
      }
  },
  declProc(n, f) {
    const id = field(n, 'name')
    const def = n.parent?.type === 'defProc' ? n.parent : null
    const parts = value(id).split('.')
    const name = parts.pop()
    f.define(def ?? n, id, 'function', { prototype: !def, name, receiver: parts.join('.') })
  },
  exprCall(n, f) {
    f.call(field(n, 'entity'))
  },
}

function instruction(n: Node, f: Facts) {
  const key = value(field(n, 'kind')).toLowerCase()
  if (/^(?:\.?include)$/.test(key)) {
    const path = named(n, 'string')
    if (path) f.use(n, unquote(value(path)), 'open')
  }
  if (/^(?:call[qwl]?|bl|jal)$/.test(key)) f.call(named(n, 'ident'))
}
export const asm: Visitor = {
  label(n, f) {
    const id = named(n, 'ident')
    f.define(n, id)
    if (/^_?(?:main|start)$/.test(value(id))) f.out.entry = true
  },
  meta: instruction,
  instruction,
}

export const perl: Visitor = {
  package_statement(n, f) {
    f.out.namespace = qualified(value(field(n, 'name')))
  },
  use_statement(n, f) {
    const spec = qualified(value(field(n, 'module')))
    const members = named(n, 'quoted_word_list')
    const words = members ? value(field(members, 'content')).split(/\s+/).filter(Boolean) : []
    f.use(n, spec, 'module', [[spec, '*'], ...words.map((name): [string, string] => [name, name])])
  },
  require_expression(n, f) {
    const path = n.firstNamedChild
    if (path?.type === 'bareword') {
      const spec = qualified(value(path))
      f.use(n, spec, 'module', [[spec, '*']])
    } else if (path?.type.endsWith('string_literal')) f.use(n, unquote(value(path)), 'open')
  },
  subroutine_declaration_statement: defineFunction,
  method_call_expression(n, f) {
    const obj = field(n, 'invocant')
    const method = field(n, 'method')
    if (obj?.type === 'bareword') f.call(method, value(obj) + '.' + value(method))
  },
  function_call_expression: invoke,
  ambiguous_function_call_expression: invoke,
}
