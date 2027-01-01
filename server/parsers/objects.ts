import type { Node } from 'web-tree-sitter'
import {
  assign,
  defineClass,
  defineFunction,
  defineType,
  field,
  identifier,
  invoke,
  line,
  named,
  qualified,
  value,
  type Facts,
  type Visitor,
} from './facts.ts'

function fromPython(n: Node, f: Facts) {
  const mod = value(field(n, 'module_name')).replaceAll(' ', '')
  const options: { scope?: [number, number] } = {}
  if (f.owner) {
    for (let parent = n.parent; parent; parent = parent.parent) {
      if (parent.type !== 'function_definition') continue
      options.scope = [line(n), parent.endPosition.row + 1]
      break
    }
  }
  if (named(n, 'wildcard_import')) f.use(n, mod, 'open', [], options)
  for (const name of n.childrenForFieldName('name')) {
    const original = value(field(name, 'name') ?? name).replaceAll(' ', '')
    const alias = value(field(name, 'alias')) || original
    f.use(name, mod || original, mod ? 'symbol' : 'module', [[alias, mod ? original : '*']], options)
  }
}

export const python: Visitor = {
  import_statement: fromPython,
  import_from_statement: fromPython,
  class_definition: defineClass,
  function_definition(n, f) {
    defineFunction(n, f)
    for (const p of field(n, 'parameters')?.namedChildren ?? []) {
      const key = p.type === 'identifier' ? p : identifier(p)
      f.local(p, value(key), value(field(p, 'type')), n.endIndex)
    }
  },
  if_statement(n, f) {
    if (
      !f.owner &&
      /^(?:__name__\s*==\s*(['"])__main__\1|(['"])__main__\2\s*==\s*__name__)$/.test(
        value(field(n, 'condition')),
      )
    )
      f.out.entry = true
  },
  assignment(n, f) {
    assign(n, f)
    if (f.owner || f.receiver || value(field(n, 'left')) !== '__all__') return
    const items = field(n, 'right')
    if (items?.type !== 'list' && items?.type !== 'tuple') return
    const ids = new Set<string>()
    for (const item of items.namedChildren) {
      if (item.type === 'comment') continue
      const literal = /^(?:'([\p{L}_][\p{L}\p{N}_]*)'|"([\p{L}_][\p{L}\p{N}_]*)")$/u.exec(value(item))
      if (!literal) return
      ids.add(literal[1] ?? literal[2])
    }
    f.out.wildcard = ids
  },
  call: invoke,
}

function namespace(n: Node, f: Facts) {
  f.out.namespace = qualified(value(identifier(n)))
}

function importName(n: Node, f: Facts, spec: string, alias?: string) {
  const id = qualified(spec)
  const leaf = id.split('.').at(-1)!
  if (leaf === '*' || leaf === '_') f.use(n, id.slice(0, -2), 'namespace')
  else f.use(n, id, 'symbol', [[alias || leaf, leaf]])
}

function classMethod(n: Node, f: Facts) {
  const id = identifier(n)
  f.define(n, id)
  if (f.out.language === 'Java') {
    if (
      value(id) === 'main' &&
      /\bstatic\b/.test(value(named(n, 'modifiers'))) &&
      value(field(n, 'type')) === 'void'
    )
      f.out.entry = true
  } else if (f.out.language === 'C#') {
    if (value(id) === 'Main' && n.namedChildren.some((c) => c.type === 'modifier' && value(c) === 'static'))
      f.out.entry = true
  } else if (value(id) === 'main' && !f.receiver) f.out.entry = true
}

function variable(n: Node, f: Facts) {
  const decl = n.parent
  const type = decl && value(field(decl, 'type'))
  if (type && type !== 'var') f.local(n, value(identifier(n)), type)
  else {
    const init = field(n, 'value') ?? named(n, 'object_creation_expression')
    let inferred = init?.type === 'object_creation_expression' ? value(field(init, 'type')) : ''
    if (
      init?.type === 'method_invocation' &&
      /^new(?:Blocking|Future)?Stub$/.test(value(field(init, 'name')))
    )
      inferred = value(field(init, 'object')).replace(/Grpc$/, 'Stub')
    f.local(n, value(identifier(n)), inferred)
  }
}

function memberCall(n: Node, f: Facts) {
  const id = field(n, 'name')
  const instance = field(n, 'object') ?? field(n, 'scope')
  const receiver =
    instance?.type === 'object_creation_expression'
      ? value(field(instance, 'type') ?? instance.firstNamedChild)
      : value(instance)
  if (!instance || receiver) f.call(id, (receiver ? receiver + '.' : '') + value(id))
}

const objectOriented: Visitor = {
  class_declaration: defineClass,
  record_declaration: defineClass,
  interface_declaration: defineClass,
  enum_declaration: defineType,
  method_declaration: classMethod,
  variable_declarator: variable,
  object_creation_expression(n, f) {
    f.call(field(n, 'type') ?? n.firstNamedChild)
  },
}
export const groovy: Visitor = {
  groovy_package: namespace,
  groovy_import(n, f) {
    const path = value(field(n, 'import'))
    if (named(n, 'wildcard_import')) f.use(n, path, 'namespace')
    else importName(n, f, path, value(field(n, 'import_alias')))
  },
  class_definition: defineClass,
  interface_definition: defineClass,
  enum_definition: defineType,
  function_definition(n, f) {
    const id = field(n, 'function')
    f.define(n, id)
    if (value(id) === 'main' && n.namedChildren.some((c) => c.type === 'modifier' && value(c) === 'static'))
      f.out.entry = true
  },
  function_call: invoke,
  parameter: assign,
}

export const java: Visitor = {
  ...objectOriented,
  package_declaration: namespace,
  import_declaration(n, f) {
    const path = value(n.firstNamedChild)
    if (named(n, 'asterisk')) f.use(n, path, 'namespace')
    else importName(n, f, path)
  },
  formal_parameter: assign,
  method_invocation: memberCall,
}

export const csharp: Visitor = {
  ...objectOriented,
  namespace_declaration: namespace,
  file_scoped_namespace_declaration: namespace,
  using_directive(n, f) {
    const target = qualified(value(n.lastNamedChild))
    const alias = value(field(n, 'name'))
    if (alias) importName(n, f, target, alias)
    else f.use(n, target, 'namespace')
  },
  struct_declaration: defineClass,
  parameter: assign,
  invocation_expression: invoke,
  global_statement(n, f) {
    if (n.parent?.type === 'compilation_unit') f.out.entry = true
  },
}

function typedVariable(n: Node, f: Facts) {
  const binding = named(n, 'variable_declaration')
  const val = field(n, 'value') ?? n.lastNamedChild
  const decl = binding ?? n
  const type =
    named(decl, 'user_type') ??
    named(decl, 'nullable_type')?.firstNamedChild ??
    named(n, 'type_annotation')?.lastNamedChild
  const initialized = val?.type === 'call_expression' ? value(val.firstNamedChild) : ''
  const id = binding?.firstNamedChild ?? field(n, 'name') ?? named(n, 'identifier') ?? identifier(n)
  f.local(n, value(id), value(type) || initialized)
}

export const kotlin: Visitor = {
  package_header: namespace,
  import(n, f) {
    const target = value(n.firstNamedChild)
    if (value(n).endsWith('.*')) f.use(n, target, 'namespace')
    else importName(n, f, target, value(named(n, 'identifier')))
  },
  object_declaration: defineClass,
  class_declaration: defineClass,
  function_declaration(n, f) {
    classMethod(n, f)
    if (value(identifier(n)) === 'main' && value(named(n, 'modifiers')).includes('@JvmStatic'))
      f.out.entry = true
  },
  parameter: typedVariable,
  class_parameter: typedVariable,
  property_declaration: typedVariable,
  call_expression: invoke,
}

export const scala: Visitor = {
  package_clause: namespace,
  import_declaration(n, f) {
    const prefix = n
      .childrenForFieldName('path')
      .filter((x) => x.isNamed)
      .map(value)
      .join('.')
    const selectors = named(n, 'namespace_selectors')
    if (selectors)
      for (const item of selectors.namedChildren) {
        importName(item, f, prefix + '.' + value(field(item, 'name') ?? item), value(field(item, 'alias')))
      }
    else if (/\.[_*]$/.test(value(n))) f.use(n, prefix, 'namespace')
    else importName(n, f, prefix)
  },
  object_definition(n, f) {
    defineClass(n, f)
    if (/\bextends\s+App\b/.test(value(named(n, 'extends_clause')))) f.out.entry = true
  },
  class_definition: defineClass,
  trait_definition: defineClass,
  function_definition(n, f) {
    defineFunction(n, f)
    if (value(identifier(n)) === 'main' || value(named(n, 'annotation')).startsWith('@main'))
      f.out.entry = true
  },
  call_expression: invoke,
  parameter: assign,
}

export const swift: Visitor = {
  import_declaration(n, f) {
    f.use(n, value(named(n, 'identifier')), 'namespace')
  },
  class_declaration(n, f) {
    defineClass(n, f)
    if (/@(?:main|UIApplicationMain|NSApplicationMain)\b/.test(value(named(n, 'modifiers'))))
      f.out.entry = true
  },
  protocol_declaration: defineClass,
  function_declaration: defineFunction,
  property_declaration: typedVariable,
  call_expression: invoke,
}

function phpInclude(n: Node, f: Facts) {
  const quoted = /^(?:\(\s*)?(?:(__DIR__)\s*\.\s*)?(['"])([^'"\0$\r\n]+)\2\s*\)?$/.exec(
    value(n.firstNamedChild),
  )
  if (quoted) f.use(n, quoted[1] ? '.' + quoted[3] : quoted[3], 'open')
}
export const php: Visitor = {
  namespace_definition: namespace,
  namespace_use_declaration(n, f) {
    const group = field(n, 'body')
    const prefix = group ? value(n.firstNamedChild) + '.' : ''
    for (const clause of (group ?? n).namedChildren)
      if (clause.type === 'namespace_use_clause') {
        importName(clause, f, prefix + value(clause.firstNamedChild), value(field(clause, 'alias')))
      }
  },
  class_declaration: defineClass,
  interface_declaration: defineClass,
  trait_declaration: defineClass,
  enum_declaration: defineType,
  method_declaration: defineFunction,
  function_definition: defineFunction,
  assignment_expression: assign,
  simple_parameter: assign,
  require_expression: phpInclude,
  require_once_expression: phpInclude,
  include_expression: phpInclude,
  include_once_expression: phpInclude,
  function_call_expression: invoke,
  member_call_expression: memberCall,
  nullsafe_member_call_expression: memberCall,
  scoped_call_expression: memberCall,
  object_creation_expression: objectOriented.object_creation_expression,
}

function rubyConstructor(expr: Node | null) {
  if (expr?.type !== 'call' || value(field(expr, 'method')) !== 'new') return ''
  const cls = field(expr, 'receiver')
  return cls?.type === 'constant' || cls?.type === 'scope_resolution' ? value(cls) : ''
}

export const ruby: Visitor = {
  assignment(n, f) {
    const id = field(n, 'left')
    if (id?.type === 'identifier') f.local(n, value(id), rubyConstructor(field(n, 'right')))
  },
  class: defineClass,
  module: defineClass,
  method: defineFunction,
  singleton_method: defineFunction,
  if(n, f) {
    if (/^__FILE__\s*==\s*\$0$/.test(value(field(n, 'condition')))) f.out.entry = true
  },
  call(n, f) {
    const id = field(n, 'method'),
      method = value(id),
      receiver = field(n, 'receiver')
    if (!receiver && /^(?:require_relative|require|load)$/.test(method)) {
      const literal = field(n, 'arguments')?.firstNamedChild
      const match = /^['"]([^'"\n#]+)['"]$/.exec(value(literal))
      if (match) f.use(n, match[1], method === 'require_relative' ? 'relative' : 'open')
    } else if (!receiver || value(receiver)) {
      const type = rubyConstructor(receiver) || value(receiver)
      f.call(id, receiver ? type + '.' + method : method)
    }
  },
}
