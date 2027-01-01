import type { Node } from 'web-tree-sitter'
import {
  assign,
  defineClass,
  defineType,
  field,
  identifier,
  named,
  qualified,
  unquote,
  value,
  type Visitor,
  type Facts,
} from './facts.ts'

function testingOnly(n: Node) {
  for (let p = n.parent; p; p = p.parent) {
    if (p.type === 'preproc_else') return false
    if (p.type !== 'preproc_ifdef' && p.type !== 'preproc_if') continue
    if (value(p.firstChild) === '#ifndef') continue
    const cond = value(field(p, 'condition') ?? field(p, 'name'))
    if (cond === '0' || (!cond.includes('!') && /(?:^|[_\s(])(?:UNIT_?)?TESTS?(?:$|[_\s)])/i.test(cond)))
      return true
  }
  return false
}

function declarator(n: Node, f: Facts, prototype: boolean) {
  let node = field(n, 'declarator')
  while (node && node.type !== 'function_declarator') node = field(node, 'declarator')
  if (!node) return
  const target = field(node, 'declarator')
  if (!target) return
  const pieces = qualified(value(target)).split('.')
  const name = pieces.pop()
  const id = target.type === 'qualified_identifier' ? field(target, 'name') : target
  f.define(n, id, 'function', { name, receiver: pieces.at(-1) ?? f.receiver, prototype })
  if (
    !prototype &&
    !pieces.length &&
    !f.receiver &&
    /^(?:w?main|w?WinMain)$/.test(name ?? '') &&
    !testingOnly(n)
  )
    f.out.entry = true
}

function method(n: Node, f: Facts) {
  const id = named(n, 'identifier')
  f.define(n, id, 'function', { prototype: n.type === 'method_declaration' })
}

function nativeVariable(n: Node, f: Facts) {
  let type = value(field(n, 'type'))
  for (const decl of n.childrenForFieldName('declarator')) {
    let id: Node | null = decl
    while (id && /^(?:pointer_declarator|reference_declarator|init_declarator)$/.test(id.type))
      id = field(id, 'declarator') ?? id.firstNamedChild
    if (id?.type !== 'identifier') continue
    const val = field(decl, 'value')
    const actual =
      type === 'auto' ? (val?.type === 'call_expression' ? value(field(val, 'function')) : '') : type
    f.local(n, value(id), actual)
  }
}

export const native: Visitor = {
  namespace_definition(n, f) {
    const space = qualified(value(field(n, 'name')))
    if (space) f.enclose(n, space)
  },
  using_declaration(n, f) {
    if (/^using\s+namespace\b/.test(value(n))) f.use(n, qualified(value(n.firstNamedChild)), 'namespace')
  },
  preproc_include(n, f) {
    const path = field(n, 'path')
    if (path && /^(?:string_literal|system_lib_string)$/.test(path.type))
      f.use(n, unquote(value(path)), path.type === 'system_lib_string' ? 'system' : 'open')
  },
  type_definition(n, f) {
    const id = field(n, 'declarator')
    if (id?.type === 'type_identifier' && !field(n, 'type')?.childForFieldName('name'))
      f.define(n, id, 'type')
  },
  class_specifier: defineClass,
  struct_specifier: defineClass,
  enum_specifier: defineType,
  function_definition(n, f) {
    declarator(n, f, false)
  },
  declaration(n, f) {
    if (f.owner) nativeVariable(n, f)
    else declarator(n, f, true)
  },
  field_declaration(n, f) {
    declarator(n, f, true)
  },
  parameter_declaration(n, f) {
    if (f.owner) nativeVariable(n, f)
  },
  call_expression(n, f) {
    const fn = field(n, 'function')
    f.call(fn, value(fn).replace(/<[^<>]*>$/, ''))
  },
  class_implementation: defineClass,
  class_interface: defineClass,
  method_definition: method,
  method_declaration: method,
  message_expression(n, f) {
    const id = field(n, 'method')
    f.call(id, value(field(n, 'receiver')) + '.' + value(id))
  },
}

// Flatten brace groups syntactically, retaining the local alias and full crate path.
function rustUse(n: Node, f: Facts, prefix = '', reexport = false, depth = 0) {
  if (depth > 32 || n.type.includes('comment')) return
  if (n.type === 'scoped_use_list') {
    const list = field(n, 'list')
    if (list) rustUse(list, f, prefix + value(field(n, 'path')) + '::', reexport, depth + 1)
  } else if (n.type === 'use_list') {
    for (const child of n.namedChildren) rustUse(child, f, prefix, reexport, depth + 1)
  } else {
    const alias = value(field(n, 'alias'))
    const path = (prefix + value(n.type === 'use_as_clause' ? field(n, 'path') : n))
      .replace(/\s+/g, '')
      .replace(/::self$/, '')
    if (path.endsWith('::*')) f.use(n, path.slice(0, -3), 'open', [], { reexport })
    else {
      const member = path.split('::').at(-1)!
      f.use(n, path, 'symbol', [[alias || member, member]], { reexport })
    }
  }
}

export const rust: Visitor = {
  use_declaration(n, f) {
    const arg = field(n, 'argument')
    if (arg) rustUse(arg, f, '', !!named(n, 'visibility_modifier'))
  },
  mod_item(n, f) {
    const id = identifier(n),
      name = value(id)
    if (!field(n, 'body')) f.use(n, name, 'module', [[name, '*']])
    else {
      f.define(n, id, 'type')
      // Inline modules have their own namespace within this same source file.
      f.enclose(n, name)
    }
  },
  struct_item: defineClass,
  enum_item: defineType,
  trait_item: defineClass,
  type_item: defineType,
  impl_item(n, f) {
    const id = field(n, 'type')
    // An impl block supplies a receiver, not a second declaration of the struct.
    if (id) {
      const type = value(id).replace(/<.*>$/, '')
      f.enclose(n, type)
      const trait = value(field(n, 'trait'))
      if (trait) (f.out.bases ??= new Map()).set(type, [trait.replaceAll('::', '.')])
    }
  },
  function_item(n, f) {
    const id = identifier(n)
    if (value(id) === 'main' && !f.receiver && !f.owner) f.out.entry = true
    f.define(n, id)
  },
  let_declaration: assign,
  parameter: assign,
  call_expression(n, f) {
    const fn = field(n, 'function')
    f.call(fn?.type === 'generic_function' ? field(fn, 'function') : fn)
  },
}
