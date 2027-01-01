import type { Node } from 'web-tree-sitter'
import type { Usage } from '../analysis.ts'
import {
  defineClass,
  defineFunction,
  field,
  named,
  value,
  unquote,
  invoke,
  type Visitor,
  type Facts,
} from './facts.ts'

export const matlab: Visitor = {
  class_definition: defineClass,
  function_definition(n, f) {
    defineFunction(n, f)
    const args = named(n, 'function_arguments')
    for (const p of args?.namedChildren ?? []) f.local(p, value(p), '', n.endIndex)
  },
  assignment(n, f) {
    // In MATLAB both arrays and functions use parentheses.
    const left = field(n, 'left')
    if (left?.type === 'identifier') f.local(n, value(left))
  },
  function_call(n, f) {
    const id = field(n, 'name')
    const obj = n.parent?.type === 'field_expression' ? field(n.parent, 'object') : null
    if (!obj || obj.type === 'identifier') f.call(id, obj ? value(obj) + '.' + value(id) : value(id))
  },
}

export const fortran: Visitor = {
  use_statement(n, f) {
    const spec = value(named(n, 'module_name'))
    const selection = named(n, 'included_items')
    const bindings: Usage['bindings'] = []
    for (const item of selection?.namedChildren ?? []) {
      if (item.type === 'identifier') bindings.push([value(item), value(item)])
      else if (item.type === 'use_alias')
        bindings.push([value(item.firstNamedChild), value(item.lastNamedChild)])
    }
    f.use(n, spec, selection ? 'symbol' : 'namespace', bindings)
  },
  module_statement(n, f) {
    f.out.namespace = value(named(n, 'name'))
  },
  program(n, f) {
    f.out.entry = true
    const statement = named(n, 'program_statement')
    if (statement) f.define(n, named(statement, 'name'))
  },
  subroutine(n, f) {
    const head = named(n, 'subroutine_statement')
    if (head) f.define(n, field(head, 'name'))
  },
  function(n, f) {
    const head = named(n, 'function_statement')
    if (head) f.define(n, field(head, 'name'))
  },
  derived_type_statement(n, f) {
    f.define(n, named(n, 'type_name'), 'type')
  },
  subroutine_call(n, f) {
    f.call(field(n, 'subroutine'))
  },
  call_expression: invoke,
}

function juliaImport(n: Node, f: Facts) {
  for (const item of n.namedChildren) {
    const selected = item.type === 'selected_import'
    const spec = value(selected ? item.firstNamedChild : item).replace(/^\.+/, '')
    const bindings: Usage['bindings'] = []
    if (selected) {
      for (const child of item.namedChildren.slice(1)) {
        if (child.type === 'import_alias')
          bindings.push([value(child.lastNamedChild), value(child.firstNamedChild)])
        else bindings.push([value(child), value(child)])
      }
    } else bindings.push([spec.split('.').at(-1)!, '*'])
    f.use(item, spec, !selected && n.type === 'using_statement' ? 'namespace' : 'module', bindings)
  }
}
function juliaDefinition(n: Node, f: Facts) {
  let head = n.firstNamedChild
  while (head && ['signature', 'typed_expression', 'where_expression'].includes(head.type))
    head = head.firstNamedChild
  if (head?.type !== 'call_expression') return
  f.define(n, head.firstNamedChild)
  f.ignore(head)
}
export const julia: Visitor = {
  module_definition(n, f) {
    f.out.namespace = value(field(n, 'name'))
  },
  struct_definition(n, f) {
    f.define(n, named(n, 'type_head')?.firstNamedChild, 'type')
  },
  function_definition: juliaDefinition,
  assignment: juliaDefinition,
  using_statement: juliaImport,
  import_statement: juliaImport,
  call_expression(n, f) {
    if (value(n.firstNamedChild) !== 'include') return invoke(n, f)
    const path = named(n, 'argument_list')?.firstNamedChild
    if (path?.type === 'string_literal' && !named(path, 'string_interpolation'))
      f.use(n, unquote(value(path)), 'open')
  },
}
