import type { Parsed } from '../analysis.ts'
import type { BusinessLink, SourceFile } from '../../shared/model.ts'
import { base } from '../../shared/model.ts'
import { isTest } from '../../shared/zoning.ts'

type Endpoint = { path: string; name: string; service: string; line: number }
const normal = (name: string) => name.replaceAll('_', '').toLowerCase()
const opKey = (service: string, name: string) => normal(service) + '\0' + normal(name)
const client = /(?:CoroutineStub|BlockingStub|FutureStub|Stub|Client)$/
const server = /(?:CoroutineImplBase|ImplBase|Servicer|ServiceBase|Server|Base|Iface)$/

// A generic variable named "client" or a same-named method alone is insufficient.
// Honor conventional generated type names only when service and operation agree.
function serviceNames(type: string, role: RegExp) {
  const parts = type.split('.')
  const last = parts.pop()!
  if (!role.test(last)) return []
  const service = last.replace(role, '') || parts.at(-1)
  if (!service) return []
  const names = [service]
  if (last.endsWith('ServiceBase')) names.push(last.slice(0, -4))
  return names
}

export function connectTypedRpc(
  files: SourceFile[],
  parsed: Map<string, Parsed>,
  add: (edge: BusinessLink) => void,
) {
  const operations = new Map<string, Endpoint[]>()
  const modules = new Map<string, Set<string>>()
  const remember = (key: string, path: string) => {
    if (!modules.has(key)) modules.set(key, new Set())
    modules.get(key)!.add(path)
  }
  for (const { path } of files) {
    const schema = parsed.get(path)?.contract
    if (!schema) continue
    remember(base(path).replace(/\.(?:thrift|proto)$/, ''), path)
    for (const { name, line, service } of schema.operations) {
      const key = opKey(service, name)
      if (!operations.has(key)) operations.set(key, [])
      operations.get(key)!.push({ name, line, path, service })
      remember(service, path)
    }
  }
  if (!operations.size) return
  for (const { path, language } of files) {
    const info = parsed.get(path)!
    if (info.go || info.contract || isTest(path) || info.analysis !== 'syntax') continue
    const related = new Set<string>()
    for (const usage of info.imports) {
      const candidates = [usage.spec, ...usage.bindings.map(([, id]) => id)]
      for (const spec of candidates) {
        const match =
          /(?:^|[./])([\w-]+?)(?:_pb2(?:_grpc)?|Grpc(?:Kt)?|\.pbgrpc\.dart|_grpc_pb|_pb)(?:\.[jt]s)?$/.exec(
            spec,
          )
        if (!match) continue
        const choices = modules.get(match[1])
        if (choices?.size !== 1) continue
        const id = [...choices][0],
          schema = parsed.get(id)!.contract!
        if (related.has(id)) continue
        related.add(id)
        add({
          kind: 'schema',
          from: path,
          to: id,
          line: usage.line ?? 1,
          targetLine: schema.first,
          name: schema.services.join(' · ') || base(id),
        })
      }
    }
    function lookup(services: string[], method: string) {
      const methods = language === 'C#' && method.endsWith('Async') ? [method, method.slice(0, -5)] : [method]
      const all = [
        ...new Set(services.flatMap((s) => methods.flatMap((m) => operations.get(opKey(s, m)) ?? []))),
      ]
      const local = all.filter((op) => related.has(op.path))
      const candidates = local.length ? local : all
      if (candidates.length === 1) return candidates[0]
    }
    for (const call of info.calls) {
      if (!call.receiver) continue
      const names = serviceNames(call.receiver, client)
      if (!names.length) continue
      const target = lookup(names, call.name)
      if (target)
        add({
          kind: 'rpc',
          from: path,
          to: target.path,
          name: target.name,
          line: call.line,
          targetLine: target.line,
          callerLine: call.owner,
        })
    }
    if (!info.bases) continue
    for (const item of info.outline) {
      if (!item.receiver || item.kind !== 'function') continue
      const bases = info.bases.get(item.receiver)
      if (!bases?.length) continue
      const target = lookup(
        bases.flatMap((b) => (language === 'Rust' ? [b.split('.').at(-1)!] : serviceNames(b, server))),
        item.name,
      )
      if (target)
        add({
          kind: 'implements',
          from: target.path,
          to: path,
          name: target.name,
          line: target.line,
          targetLine: item.line,
        })
    }
  }
}
