import type { Node } from 'web-tree-sitter'
import type { Usage } from '../analysis.ts'
import {
  defineClass,
  defineFunction,
  defineType,
  field,
  identifier,
  invoke,
  line,
  named,
  unquote,
  value,
  type Visitor,
  type Facts,
} from './facts.ts'

function fileArgument(raw: string) {
  // Evaluate no variables or substitutions. Only the idioms for the script's own
  // directory have a repository-relative meaning independent of the environment.
  const path = unquote(raw)
    .replaceAll('\\', '/')
    .replace(/^\$(?:PSScriptRoot|\{PSScriptRoot\})\//i, './')
    .replace(/^\$\(dirname\s+["']?(?:\$0|\$\{BASH_SOURCE\[0\]\})["']?\)\//, './')
  return /[\0\r\n$`*?]|^(?:\/|[A-Za-z]:|~)/.test(path) ? '' : path
}

export const bash: Visitor = {
  function_definition: defineFunction,
  command(n, f) {
    const id = field(n, 'name')
    const name = value(id)
    if (name === 'source' || name === '.') f.use(n, fileArgument(value(field(n, 'argument'))), 'open')
    else {
      if (!f.owner && name === 'main') f.out.entry = true
      f.call(id)
    }
  },
}

export const powershell: Visitor = {
  function_statement(n, f) {
    f.define(n, named(n, 'function_name'))
  },
  class_statement: defineClass,
  command(n, f) {
    const id = field(n, 'command_name')
    const name = value(id)
    if (value(n.firstNamedChild) === '.') f.use(n, fileArgument(name), 'open')
    else if (/^Import-Module$/i.test(name)) {
      const arg = /^(?:-Name\s+)?("[^"]+"|'[^']+'|[^\s]+)/i.exec(value(field(n, 'command_elements')))?.[1]
      if (arg) f.use(n, fileArgument(arg), 'open')
    } else f.call(id)
  },
}

export const r: Visitor = {
  binary_operator(n, f) {
    const rhs = field(n, 'rhs')
    if (rhs?.type === 'function_definition') f.define(n, field(n, 'lhs'))
  },
  call(n, f) {
    const id = field(n, 'function')
    if (/^(?:source|sys\.source)$/.test(value(id))) {
      const arg = field(n, 'arguments')?.firstNamedChild
      const literal = arg && field(arg, 'value')
      if (literal?.type === 'string') f.use(n, unquote(value(literal)), 'open')
    } else if (id?.type === 'identifier') {
      // A dot belongs to the name of an R function, e.g. as.data.frame.
      const name = value(id)
      if (name)
        f.out.calls.push({ name, receiver: '', line: line(id), ...(f.owner ? { owner: f.owner } : {}) })
    }
  },
}

function luaName(n: Node, f: Facts, id: Node | null | undefined) {
  const parts = value(id).split(/[.:]/)
  const name = parts.pop()
  f.define(n, id, 'function', { name, receiver: parts.at(-1) })
}
export const lua: Visitor = {
  function_declaration(n, f) {
    luaName(n, f, identifier(n))
  },
  assignment_statement(n, f) {
    const val = n.lastNamedChild?.firstNamedChild
    if (val?.type === 'function_definition') luaName(n, f, n.firstNamedChild?.firstNamedChild)
  },
  field(n, f) {
    if (field(n, 'value')?.type === 'function_definition') luaName(n, f, field(n, 'name'))
  },
  function_call(n, f) {
    const id = identifier(n)
    if (value(id) === 'require') {
      const arg = field(n, 'arguments')?.firstNamedChild
      if (arg?.type !== 'string') return
      const binding = n.parent?.parent
      const alias =
        binding?.type === 'assignment_statement' ? value(binding.firstNamedChild?.firstNamedChild) : ''
      f.use(n, unquote(value(arg)), 'module', alias ? [[alias, '*']] : [])
    } else f.call(id, value(id).replace(':', '.'))
  },
}

export const elixir: Visitor = {
  call(n, f) {
    const id = field(n, 'target'),
      action = value(id)
    const args = named(n, 'arguments')
    const arg = args?.firstNamedChild
    if (action === 'defmodule' || action === 'defprotocol') {
      f.out.namespace = value(arg)
      f.define(n, arg, 'class')
    } else if (/^(?:def|defp|defmacro|defmacrop)$/.test(action)) {
      const name = arg?.type === 'call' ? field(arg, 'target') : arg
      if (value(name) === 'main') f.out.entry = true
      f.define(n, name)
    } else if (action === 'alias' || action === 'import' || action === 'require') {
      const mod = value(arg)
      const as = /\bas:\s*([\w.]+)/.exec(value(args))?.[1] ?? mod.split('.').at(-1)!
      if (action === 'import') f.use(n, mod, 'namespace')
      else f.use(n, mod, 'module', [[as, '*']])
    } else {
      const outer = n.parent?.parent
      if (
        n.parent?.type === 'arguments' &&
        outer?.type === 'call' &&
        value(field(outer, 'target')).startsWith('def') &&
        n.parent?.firstNamedChild?.id === n.id
      )
        return
      f.call(id)
    }
  },
}

function dartImport(n: Node, f: Facts) {
  const uri = named(n, 'configurable_uri')?.firstNamedChild ?? named(n, 'uri')
  const spec = unquote(value(uri))
  const prefix = value(named(n, 'identifier'))
  const opts: Partial<Usage> = { reexport: n.type === 'library_export' }
  for (const item of n.namedChildren.filter((c) => c.type === 'combinator')) {
    const names = item.namedChildren.map(value)
    if (value(item).startsWith('show')) opts.only = names
    else opts.hide = names
  }
  f.use(n, spec, prefix ? 'module' : 'open', prefix ? [[prefix, '*']] : [], opts)
}
function dartType(n: Node) {
  return n.namedChildren
    .filter((c) => c.type === 'type_identifier')
    .map(value)
    .join('.')
}
// An import prefix and a named constructor are both selectors. Keep both
// until the resolver can check the class declaration in the imported file.
function dartFactory(f: Facts, id: Node) {
  const factories = (f.out.dartFactories ??= new Set())
  factories.add(f.receiver + '.' + value(id))
}
function dartConstructor(n: Node, f: Facts) {
  const [type, id] = n.namedChildren.filter((c) => c.type === 'identifier')
  if (!id || value(type) !== f.receiver) return
  dartFactory(f, id)
  const body = n.parent?.nextNamedSibling
  f.define(n, id, 'function', { end: body?.type === 'function_body' ? body.endIndex : n.endIndex })
}

function dartCreation(n: Node) {
  return n.namedChildren
    .filter((c) => c.type === 'type_identifier' || c.type === 'identifier')
    .map(value)
    .join('.')
}
function dartInitializer(n: Node) {
  const parts = n.childrenForFieldName('value')
  // Cascade sections mutate the original object without changing its type.
  while (parts.at(-1)?.type === 'cascade_section') parts.pop()
  const first = parts[0]
  if (!first) return ''
  if (first.type === 'new_expression' || first.type === 'const_object_expression') return dartCreation(first)
  if (first.firstNamedChild?.type === 'constructor_invocation') return dartCreation(first.firstNamedChild)
  if (first.type !== 'identifier' || parts.at(-1)?.firstNamedChild?.type !== 'argument_part') return ''
  const selectors = parts.slice(1, -1)
  if (
    selectors.length > 2 ||
    selectors.some((c) => c.firstNamedChild?.type !== 'unconditional_assignable_selector')
  )
    return ''
  return value(first) + selectors.map(value).join('')
}
function explicitDartCall(n: Node, f: Facts) {
  f.call(n, dartCreation(n))
}
export const dart: Visitor = {
  constructor_signature: dartConstructor,
  constant_constructor_signature: dartConstructor,
  factory_constructor_signature: dartConstructor,
  redirecting_factory_constructor_signature: dartConstructor,
  new_expression: explicitDartCall,
  const_object_expression: explicitDartCall,
  constructor_invocation: explicitDartCall,
  import_specification: dartImport,
  library_export: dartImport,
  part_directive: dartImport,
  class_definition: defineClass,
  enum_declaration: defineType,
  function_signature(n, f) {
    const id = identifier(n)
    if (value(id) === 'main' && !f.receiver && !f.owner) f.out.entry = true
    if (id && f.receiver && n.parent?.firstChild?.type === 'static' && dartType(n) === f.receiver)
      dartFactory(f, id)
    const body = (n.parent?.type === 'method_signature' ? n.parent : n)?.nextNamedSibling
    f.define(n, id, 'function', { end: body?.type === 'function_body' ? body.endIndex : n.endIndex })
  },
  formal_parameter(n, f) {
    const id = field(n, 'name')
    if (id && f.owner) f.local(n, value(id), dartType(n))
  },
  declaration(n, f) {
    const list = named(n, 'initialized_identifier_list')
    if (!list) return
    for (const item of list.namedChildren) f.local(item, value(item.firstNamedChild), dartType(n))
  },
  initialized_variable_definition(n, f) {
    const block = n.parent?.parent
    f.local(
      n,
      value(identifier(n)),
      dartType(n) || dartInitializer(n),
      block?.type === 'block' ? block.endIndex : undefined,
    )
  },
  // Dart's grammar represents "pkg.fn()" as three siblings: pkg, .fn and ().
  selector(n, f) {
    if (n.firstNamedChild?.type !== 'argument_part') return
    let cur = n.previousNamedSibling
    const id = cur
    let suffix = ''
    while (
      cur?.type === 'selector' &&
      ['unconditional_assignable_selector', 'conditional_assignable_selector'].includes(
        cur.firstNamedChild?.type ?? '',
      ) &&
      suffix.length < 250
    ) {
      suffix = value(cur) + suffix
      cur = cur.previousNamedSibling
    }
    if (cur?.type === 'identifier') f.call(id, value(cur) + suffix)
  },
}

export const solidity: Visitor = {
  import_directive(n, f) {
    const path = unquote(value(field(n, 'source')))
    const names = n.childrenForFieldName('import_name')
    const alias = field(n, 'alias')
    if (!names.length) f.use(n, path, alias ? 'module' : 'open', alias ? [[value(alias), '*']] : [])
    else
      for (const id of names) {
        const as = id.nextSibling?.type === 'as' ? value(id.nextNamedSibling) : value(id)
        f.use(id, path, 'symbol', [[as, value(id)]])
      }
  },
  contract_declaration: defineClass,
  library_declaration: defineClass,
  interface_declaration: defineClass,
  struct_declaration: defineType,
  function_definition: defineFunction,
  call_expression: invoke,
}
