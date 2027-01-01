import type { Node } from 'web-tree-sitter'
import {
  defineType,
  defineFunction,
  field,
  named,
  value,
  unquote,
  invoke,
  type Visitor,
  type Facts,
} from './facts.ts'
import type { Usage } from '../analysis.ts'

export const erlang: Visitor = {
  module_attribute(n, f) {
    f.out.namespace = value(field(n, 'name'))
  },
  pp_include(n, f) {
    f.use(n, unquote(value(field(n, 'file'))), 'open')
  },
  import_attribute(n, f) {
    const bindings: Usage['bindings'] = []
    for (const item of n.childrenForFieldName('funs')) {
      const key = value(field(item, 'fun'))
      if (key) bindings.push([key, key])
    }
    f.use(n, value(field(n, 'module')), 'symbol', bindings)
  },
  function_clause(n, f) {
    const id = field(n, 'name')
    if (n.parent?.type === 'fun_decl') {
      f.define(n, id)
      if (value(id) === 'main') f.out.entry = true
    }
  },
  call(n, f) {
    const id = field(n, 'expr')
    if (id?.type !== 'atom') return
    const container = n.parent
    if (container?.type !== 'remote') return f.call(id)
    const module = field(container, 'module')?.firstNamedChild
    if (module?.type === 'atom') f.call(id, value(module) + '.' + value(id))
  },
}

export const gleam: Visitor = {
  import(n, f) {
    const spec = value(field(n, 'module')).replaceAll('/', '.')
    const alias = value(field(n, 'alias')) || spec.split('.').at(-1)!
    const bindings: Usage['bindings'] = [[alias, '*']]
    for (const member of field(n, 'imports')?.namedChildren ?? []) {
      const key = value(field(member, 'name'))
      if (key) bindings.push([value(field(member, 'alias')) || key, key])
    }
    f.use(n, spec, 'module', bindings)
  },
  function(n, f) {
    defineFunction(n, f)
    if (value(field(n, 'name')) === 'main' && named(n, 'visibility_modifier')) f.out.entry = true
  },
  function_call: invoke,
  type_definition(n, f) {
    f.define(n, named(n, 'type_name')?.firstNamedChild, 'type')
  },
}

function haskellFn(n: Node, f: Facts) {
  defineFunction(n, f)
  if (value(field(n, 'name')) === 'main' && (!f.out.namespace || f.out.namespace === 'Main'))
    f.out.entry = true
}
export const haskell: Visitor = {
  header(n, f) {
    f.out.namespace = value(field(n, 'module'))
  },
  import(n, f) {
    const spec = value(field(n, 'module'))
    const alias = value(field(n, 'alias')) || spec
    const names = field(n, 'names')?.namedChildren.map(value)
    const options = n.children.some((c) => c.type === 'hiding') ? { hide: names } : { only: names }
    f.use(
      n,
      spec,
      n.children.some((c) => c.type === 'qualified') ? 'module' : 'open',
      [[alias, '*']],
      options,
    )
  },
  function: haskellFn,
  bind: haskellFn,
  data_type: defineType,
  newtype: defineType,
  type_synonym: defineType,
  apply(n, f) {
    const callee = field(n, 'function')
    if (callee?.type === 'qualified' || callee?.type === 'variable') f.call(callee)
  },
  infix(n, f) {
    if (value(field(n, 'operator')) === '$') f.call(field(n, 'left_operand'))
  },
}

export const ocaml: Visitor = {
  open_module(n, f) {
    f.use(n, value(field(n, 'module')), 'namespace')
  },
  module_binding(n, f) {
    const id = n.firstNamedChild
    const body = field(n, 'body')
    if (body?.type === 'module_path') f.use(n, value(body), 'module', [[value(id), '*']])
    else f.define(n, id, 'class')
  },
  let_binding(n, f) {
    const name = field(n, 'pattern')
    if (name?.type === 'value_name' && (named(n, 'parameter') || field(n, 'body')?.type === 'fun_expression'))
      f.define(n, name)
  },
  type_binding: defineType,
  application_expression: invoke,
}

export const fsharp: Visitor = {
  named_module(n, f) {
    f.out.namespace = value(field(n, 'name'))
  },
  namespace(n, f) {
    f.out.namespace = value(field(n, 'name') ?? n.firstNamedChild)
  },
  import_decl(n, f) {
    f.use(n, value(n.firstNamedChild), 'namespace')
  },
  module_defn(n, f) {
    f.define(n, named(n, 'identifier'), 'class')
  },
  function_or_value_defn(n, f) {
    const head = named(n, 'function_declaration_left')
    if (head) f.define(n, named(head, 'identifier'))
  },
  attribute(n, f) {
    if (value(n) === 'EntryPoint') f.out.entry = true
  },
  application_expression(n, f) {
    const callee = n.firstNamedChild
    if (callee?.type === 'long_identifier_or_op') f.call(callee)
  },
  fsi_directive_decl(n, f) {
    const script = /^#load\s+"([^"]+)"/.exec(value(n))?.[1]
    if (script) f.use(n, script, 'open')
  },
}

const discard = (n: Node, f: Facts) => f.ignore(n)
const quotes: Visitor = {
  dis_expr: discard,
  quoting_lit: discard,
  syn_quoting_lit: discard,
}
function form(n: Node, f: Facts) {
  const head = n.firstNamedChild
  if (!head || !['sym_lit', 'package_lit'].includes(head.type)) return
  const keyword = value(head)
  const id = n.namedChild(1)
  if (keyword === 'comment' || keyword === 'quote') return f.ignore(n)
  if (keyword === 'ns') {
    f.out.namespace = value(id)
    return
  }
  if (/^(?:defn-?|defmacro|defmethod|defun|defsubst)$/.test(keyword)) return f.define(n, id)
  if (/^(?:defclass|defstruct|defrecord|deftype|defprotocol)$/.test(keyword)) return f.define(n, id, 'type')
  if (keyword === 'load' || keyword === 'load-file') {
    if (id?.type === 'str_lit') f.use(n, unquote(value(id)), 'open')
    return
  }
  f.call(head, keyword.replace(/\/|::?/g, '.'))
}
export const lisp: Visitor = {
  ...quotes,
  list_lit: form,
  defun(n, f) {
    const head = named(n, 'defun_header')
    if (head) {
      f.define(n, field(head, 'function_name'))
      f.ignore(head)
    }
  },
}

export const clojure: Visitor = {
  ...quotes,
  list_lit: form,
  vec_lit(n, f) {
    const parent = n.parent
    if (parent?.type !== 'list_lit' || value(parent.firstNamedChild) !== ':require') return
    const parts = n.namedChildren
    const spec = value(parts[0])
    const bindings: Usage['bindings'] = []
    let open = false
    for (let i = 1; i < parts.length - 1; i += 2) {
      const option = value(parts[i]),
        arg = parts[i + 1]
      if (option === ':as') bindings.push([value(arg), '*'])
      if (option === ':refer') {
        if (value(arg) === ':all') open = true
        else for (const key of arg.namedChildren.map(value)) bindings.push([key, key])
      }
    }
    f.use(n, spec, open ? 'open' : 'module', bindings)
  },
}

export const nix: Visitor = {
  binding(n, f) {
    if (field(n, 'expression')?.type === 'function_expression') f.define(n, field(n, 'attrpath'))
  },
  apply_expression(n, f) {
    const fn = field(n, 'function')
    if (fn?.type === 'apply_expression') return
    if (value(fn) !== 'import') return f.call(fn)
    const path = field(n, 'argument')
    if (path?.type !== 'path_expression') return
    const binding = n.parent?.type === 'binding' ? n.parent : n.parent?.parent
    const alias = binding?.type === 'binding' ? value(field(binding, 'attrpath')) : ''
    f.use(n, value(path), 'module', alias ? [[alias, '*']] : [])
  },
}
