import { base, folder } from './model.ts'

/** Repository paths remain the stable IDs. Classification happens relative
 * to a selected project, or to its enclosing service for a narrower scope. */
export function isTest(path: string) {
  return (
    /(?:Test(?:s|Case)?|Spec)\.(?:java|kt|scala|groovy|cs|vb|swift|php|fs)$/.test(path) ||
    /(^|\/)(?:(?:[^/]+[_.-])?tests?|__tests__|specs?|testdata|fixtures?|mocks?)(\/|$)|(?:^|\/)test_[^/]+$|(?:^|[\/._-])(?:test|spec|mock)s?\.[^/]+$/i.test(
      path,
    )
  )
}

export function entryRank(path: string, confirmed?: boolean) {
  const lower = path.toLowerCase()
  // In Maven and Gradle layouts everything after the source root is a
  // namespace, e.g. org.springframework.samples is a real application.
  const projectPath = lower.split(/(?:^|\/)src\/main\/(?:java|kotlin|groovy|scala)\//)[0]
  if (
    confirmed === false ||
    isTest(path) ||
    /(?:^|\/)(?:build\.rs|setup\.py|hook\/(?:build|link)\.dart)$/.test(lower) ||
    /(^|\/)(?:(?:[^/]*[_.-])?(?:examples?|demos?|samples?)|_?templates?|tools?|scripts?|migrations?|vendor|bench(?:es|marks?|suite)?|ci|fuzz(?:ing)?|generated|docs|\.github|\.agents)(\/|$)/.test(
      projectPath,
    )
  )
    return Infinity
  if (
    !confirmed &&
    !/^(?:public\/)?index\.php$/.test(lower) &&
    !/^(?:__main__\.py|main\.(?:go|pyw?|rs|[cm]?[jt]sx?|c|cpp|cc|cxx|m|mm|java|kt|swift|dart|scala|cs|fs|vb|zig|nim|hs|ml|rb|php|exs?|erl|pl|r|jl|lua|gleam|groovy|adb|cbl|cob|gd|sh|bash|ps1|f90|pas|d)|program\.(?:cs|vb|fs)|[\w]*application\.(?:java|kt))$/.test(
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

export const transitPattern = /^(gateway|api|ingress|proxy|router|edge)$/
export const serviceName = (area: string) =>
  base(area)
    .toLowerCase()
    .replace(/[-_](?:service|api|server)$/, '')

export function neighborhood(path: string, relative = path, confirmed?: boolean) {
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
    if (confirmed && Number.isFinite(entryRank(relative, confirmed))) service = 0
    else if (
      /^(?:server|main|app)\.(go|py|rs|ts|tsx|js|mjs|java|kt|cs|rb|php|dart|swift|scala|cpp|c|zig|lua)$/.test(
        file,
      ) ||
      /^(?:program\.(?:cs|fs|vb)|public\/index\.php|__main__\.py)$/.test(file)
    )
      service = 0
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
  if (isTest(path)) return 'lab'
  path = path.toLowerCase()
  if (entryRank(path, entry) !== Infinity) return 'branch'
  if (/\.(?:thrift|proto|graphqls?|gql)$/.test(path)) return 'contract'
  if (/\.(?:sql|psql|plsql|ddl|dml)$/.test(path)) return 'archive'
  if (/(^|\/)(?:dal|schema|migrations?|models?|repo|repository|storage)(\/|$)|_repo\./.test(path))
    return 'archive'
  if (/(^|\/)(?:cache|database|redis|telemetry)(\/|$)/.test(path)) return 'data'
  if (/(^|\/)(?:conf|config|wire|provider|bootstrap)([/.]|$)/.test(path)) return 'utility'
  if (/(^|\/)(?:auth|middleware|hertz_router|guards?)([/.]|$)/.test(path)) return 'guard'
  if (/(^|\/)(?:pack|rpc|mq|queue|client|hertz_handler|router|routes)([/.]|$)/.test(path)) return 'exchange'
  if (/(^|\/)(?:makefile|cmakelists\.txt|dockerfile|containerfile|jenkinsfile|rakefile)(\.|$)/.test(path))
    return 'workshop'
  if (/(^|\/)(?:tools?|scripts?|utils?|build|generate)([/.]|$)/.test(path)) return 'workshop'
  if (/(^|\/)(?:handlers?|controllers?|services?|biz|server)([/.]|$)/.test(path)) return 'counter'
  return 'office'
}
export type Purpose = ReturnType<typeof purpose>
