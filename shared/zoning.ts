import { base, folder } from './model.ts'

/** Repository paths remain the stable IDs. Classification happens relative
 * to a selected project, or to its enclosing service for a narrower scope. */
export function isTest(path: string) {
  return /(^|\/)(?:tests?|__tests__|specs?|testdata|fixtures?|mocks?)(\/|$)|(?:^|\/)test_[^/]+$|[._-](?:test|spec|mock)s?\.[^/]+$/i.test(
    path,
  )
}

export function entryRank(path: string, confirmed?: boolean) {
  const lower = path.toLowerCase()
  if (
    confirmed === false ||
    isTest(lower) ||
    /(^|\/)(?:examples?|_?templates?|demos?|samples?|tools?|scripts?|migrations?|vendor|benchmarks?|generated|docs)(\/|$)/.test(
      lower,
    )
  )
    return Infinity
  if (
    !confirmed &&
    !/^(?:__main__\.py|main\.(?:go|py|rs|js|mjs|ts|tsx|jsx|c|cpp|cc|java|kt|swift|dart)|program\.cs|[\w]*application\.java)$/.test(
      base(lower),
    )
  )
    return Infinity
  if (lower === 'cmd/app/main.go') return 0
  // Prefer a declared executable to a file that merely has a conventional name.
  const rank = confirmed ? 0 : 30
  if (!lower.includes('/')) return rank + 1
  if (/^(?:src|cmd|app|lib)\/[^/]+$/.test(lower)) return rank + 2
  if (/^cmd\/(?:server|api|web|main)\//.test(lower)) return rank + 3
  return rank + (lower.startsWith('cmd/') ? 4 : 10) + lower.split('/').length
}

const servicePattern = /^(?:(?:src|internal)\/)?(?:apps?|services?|modules|packages)\/[^/]+(?=\/)/i
const sector =
  /^(?:(?:src|internal)\/)?(?:gateway|api|auth|storage|database|workers?|notifications?|payments?|checkout)(?=\/)/i

export function neighborhood(path: string, relative = path) {
  const local = relative.match(servicePattern)?.[0] ?? relative.match(sector)?.[0]
  const root = local
    ? path.slice(0, path.length - relative.length) + local
    : (path.match(servicePattern)?.[0] ?? path.match(sector)?.[0])
  const area = root ?? (/^(pkg|tools|tests|deploy|scripts)\//i.test(relative) ? 'pkg' : folder(path))
  let service = Infinity
  if (root && !isTest(path)) {
    const file = path
      .slice(root.length + 1)
      .toLowerCase()
      .replace(/^src\//, '')
    if (/^(?:server|main|app)\.(go|py|rs|ts|tsx|js|mjs|java|kt|cs|rb|php)$/.test(file)) service = 0
    else if (/^(?:cmd\/[^/]+\/main|internal\/server\/server)\.go$/.test(file)) service = 1
    else if (
      /^(?:index|__init__|lib|mod)\.[^/]+$/.test(file) ||
      (!file.includes('/') && file.split('.')[0] === base(root).toLowerCase())
    )
      service = 2
  }
  return { area, service }
}

export function purpose(path: string, entry?: boolean) {
  path = path.toLowerCase()
  if (isTest(path)) return 'lab'
  if (entryRank(path, entry) !== Infinity) return 'branch'
  if (/\.(thrift|proto|graphql|gql)$/.test(path)) return 'contract'
  if (/(^|\/)(?:dal|schema|migrations?|models?|repo|repository|storage)(\/|$)|_repo\./.test(path))
    return 'archive'
  if (/(^|\/)(?:cache|database|redis|telemetry)(\/|$)/.test(path)) return 'data'
  if (/(^|\/)(?:conf|config|wire|provider|bootstrap)([/.]|$)/.test(path)) return 'utility'
  if (/(^|\/)(?:auth|middleware|hertz_router|guards?)([/.]|$)/.test(path)) return 'guard'
  if (/(^|\/)(?:pack|rpc|mq|queue|client|hertz_handler|router|routes)([/.]|$)/.test(path)) return 'exchange'
  if (/(^|\/)(?:tools?|scripts?|utils?|build|generate)([/.]|$)/.test(path)) return 'workshop'
  if (/(^|\/)(?:handlers?|controllers?|services?|biz|server)([/.]|$)/.test(path)) return 'counter'
  return 'office'
}
export type Purpose = ReturnType<typeof purpose>
