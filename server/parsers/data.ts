import { field, named, value, unquote, type Visitor } from './facts.ts'

export const sql: Visitor = {
  object_reference(n, f) {
    const type = n.parent?.type ?? ''
    const id = field(n, 'name')
    const name = unquote(value(id))
    const schema = unquote(value(field(n, 'schema')))
    const spec = schema ? schema + '.' + name : name
    if (
      /^(?:create_table|create_view|create_materialized_view|create_function|create_procedure|create_type)$/.test(
        type,
      )
    ) {
      f.define(n.parent!, id, /function|procedure/.test(type) ? 'function' : 'type', {
        name,
        receiver: schema,
      })
    } else if (type === 'invocation') f.call(n, spec)
    else if (/^(?:relation|insert|from|references_constraint)$/.test(type)) f.use(n, spec, 'symbol')
  },
}

export const css: Visitor = {
  import_statement(n, f) {
    const arg = n.firstNamedChild
    const target = arg?.type === 'call_expression' ? named(arg, 'arguments')?.firstNamedChild : arg
    f.use(n, unquote(value(target)))
  },
  rule_set(n, f) {
    const selectors = named(n, 'selectors')
    if (selectors) f.define(n, selectors, 'type')
  },
}

const tag: Visitor[string] = (n, f) => {
  const name = value(n.firstNamedChild).toLowerCase()
  const attrs = new Map(
    n.namedChildren
      .filter((v) => v.type === 'attribute')
      .map((v) => [value(v.firstNamedChild).toLowerCase(), v]),
  )
  const get = (k: string) => unquote(value(attrs.get(k)?.namedChild(1)))
  const id = get('id')
  if (id) f.define(n, attrs.get('id'), 'type', { name: '#' + id })
  const url =
    name === 'script'
      ? get('src')
      : name === 'link' && /^(?:stylesheet|modulepreload)$/i.test(get('rel'))
        ? get('href')
        : ''
  if (url && !/^(?:\/\/|[a-z]+:)/i.test(url)) f.use(n, url.split(/[?#]/)[0])
}
export const html: Visitor = { start_tag: tag, self_closing_tag: tag }
