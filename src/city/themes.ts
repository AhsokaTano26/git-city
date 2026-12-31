import { base } from '../../shared/model.ts'
import type { Theme } from '../../shared/model.ts'

export const places = {
  hall: { name: '市政厅', zone: '市政广场', style: 4 },
  station: { name: '交通总站', zone: '枢纽区', style: 0 },
  clinic: { name: '医疗中心', zone: '医疗区', style: 1 },
  works: { name: '生产车间', zone: '工业区', style: 2 },
  radio: { name: '广播电台', zone: '公告区', style: 6 },
  post: { name: '邮电局', zone: '邮电区', style: 5 },
  registry: { name: '市民中心', zone: '用户区', style: 7 },
  forum: { name: '民意厅', zone: '反馈区', style: 9 },
  market: { name: '交易所', zone: '商贸区', style: 4 },
  records: { name: '档案馆', zone: '档案区', style: 3 },
  bureau: { name: '服务局', zone: '办公区', style: 8 },
} as const
export type Landmark = keyof typeof places
type Rule = { kind: Landmark; name?: string; zone?: string }

const general: [RegExp, Rule][] = [
  [/^(gateway|api|ingress|proxy|router|edge)$/, { kind: 'station' }],
  [/^(users?|accounts?|members?|profile)$/, { kind: 'registry' }],
  [/^(notifications?|notifier|mail|mailers?|mq|queue|messages?)$/, { kind: 'post' }],
  [/^(storage|database|db|data|files?|catalog|documents?|archive)$/, { kind: 'records' }],
  [/^(checkout|payments?|orders?|billing|invoices?|market|commerce|shop|trade)$/, { kind: 'market' }],
  [/^(auth|oauth|identity|access|permissions?|iam)$/, { kind: 'bureau', name: '通行证局', zone: '通行区' }],
  [/^(workers?|tasks?|jobs?|scheduler|build|compiler|pipeline)$/, { kind: 'works' }],
  [/^(events?|broadcast|announcement|stream)$/, { kind: 'radio' }],
  [/^(feedback|forum|comments?|support)$/, { kind: 'forum' }],
  [/^(clinic|health|medical)$/, { kind: 'clinic' }],
]

// Project-specific terminology stays out of the semantic and allocation layers.
const harbor: Record<string, Rule> = {
  clinic: { kind: 'clinic', name: '义诊中心', zone: '义诊区' },
  sheet: { kind: 'works', name: '维修总厂', zone: '工单区' },
}

export function resolveTheme(areas: string[], selection: Theme = 'auto') {
  if (selection !== 'auto') return selection
  const known = new Set(areas.map((x) => base(x).toLowerCase()))
  return known.has('sheet') && known.has('clinic') && known.has('gateway') ? 'harbor' : 'general'
}

export function landmarkFor(area: string, theme: Theme) {
  const service = base(area)
  const id = service.toLowerCase().replace(/[-_](?:service|api|server)$/, '')
  const rule = (theme === 'harbor' && Object.hasOwn(harbor, id) ? harbor[id] : undefined) ??
    general.find(([pattern]) => pattern.test(id))?.[1] ?? {
      kind: 'bureau' as const,
      name: service + ' 服务局',
    }
  return { ...places[rule.kind], ...rule }
}
