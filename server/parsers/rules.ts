import type { Parsed, Usage } from '../analysis.ts'

interface Rules {
  routine?: RegExp
  type?: RegExp
  space?: RegExp
  entry?: RegExp
  load?: RegExp
  alias?: RegExp
  member?: RegExp
  comment?: string
  call?: RegExp
}

const vb: Rules = {
  routine:
    /^(?:(?:Public|Private|Protected|Shared|Static|Async|Friend|Overrides|Overloads)\s+)*(?:Function|Sub|Property)\s+(\w+)/i,
  type: /^(?:(?:Public|Friend|Partial|Private)\s+)*(?:Class|Interface|Structure|Module|Enum)\s+(\w+)/i,
  space: /^Namespace\s+([\w.]+)/i,
  member: /^Imports\s+([\w.]+)/i,
  entry: /^(?:(?:Public|Private|Shared)\s+)*Sub\s+Main\b/i,
  comment: "'",
}
const lisp: Rules = {
  routine: /^\((?:defun|defmacro|defmethod|defn-?|defsubst|define\s+\()\s*([\w!?*-]+)/,
  type: /^\((?:defclass|defstruct|defrecord|deftype)\s+([\w-]+)/,
  load: /^\((?:load|load-file)\s+["']([^"']+)/,
  comment: ';',
  call: /\((?:([\w.-]+)[/:]+)?([\w-]+)/g,
}
const shader: Rules = {
  routine: /^(?:\w+\s+)(\w+)\s*\([^;]*\)\s*(?:\{|$)/,
  type: /^struct\s+(\w+)/,
  load: /^#include\s+["<]([^">]+)/,
  entry: /^void\s+main\s*\(/,
}
const styles: Rules = {
  type: /^([.#][\w.-]+)\s*[{,]/,
  load: /^@(?:import|use|forward)\s+["']([^"']+)/,
  routine: /^@(?:function|mixin)\s+([\w-]+)/,
}
const rules: Record<string, Rules> = {
  SCSS: styles,
  Less: styles,
  'Visual Basic .NET': vb,
  VBA: vb,
  VBScript: vb,
  GDScript: {
    space: /^class_name\s+(\w+)/,
    routine: /^(?:static\s+)?func\s+(\w+)/,
    type: /^class(?:_name)?\s+(\w+)/,
    alias: /^(?:const|var)\s+(\w+)\s*:?=\s*(?:preload|load)\s*\(\s*["']([^"']+)/,
    load: /^extends\s+["']([^"']+)/,
    comment: '#',
  },
  Scheme: lisp,
  Nim: {
    routine: /^(?:proc|func|method|template|iterator|macro)\s+(\w+)/,
    type: /^type\s+(\w+)/,
    load: /^(?:import|include)\s+([\w./]+)/,
    entry: /^when\s+isMainModule\b/,
    comment: '#',
  },
  Ada: {
    routine: /^(?:procedure|function)\s+(\w+)/i,
    space: /^package\s+(?:body\s+)?([\w.]+)/i,
    type: /^(?:type|subtype)\s+(\w+)/i,
    member: /^with\s+([\w.]+)/i,
    comment: '--',
  },
  COBOL: {
    load: /^COPY\s+["']?([\w-]+)["']?(?:\s|\.)/i,
    space: /^(?:\d+\s+)?PROGRAM-ID\.\s*([\w-]+)/i,
    routine: /^(?:\d+\s+)?PROGRAM-ID\.\s*([\w-]+)/i,
    comment: '*>',
  },
  Lean: {
    routine: /^(?:(?:private|partial|noncomputable)\s+)*(?:def|theorem|lemma|abbrev)\s+([\w.]+)/,
    type: /^(?:structure|class|inductive)\s+(\w+)/,
    member: /^import\s+([\w.]+)/,
    comment: '--',
  },
  GLSL: shader,
  WGSL: { routine: /\bfn\s+(\w+)\s*\(/, type: /^struct\s+(\w+)/ },
  Verilog: {
    type: /^(?:module|interface|package)\s+(\w+)/,
    routine: /^(?:function|task)\s+(\w+)/,
    load: /^`include\s+"([^"]+)/,
  },
  VHDL: {
    type: /^(?:entity|architecture|package)\s+(\w+)/i,
    routine: /^(?:procedure|function)\s+(\w+)/i,
    comment: '--',
  },
  GraphQL: {
    type: /^(?:(?:extend)\s+)?(?:type|input|interface|scalar|enum|union)\s+(\w+)/,
    routine: /^(?:query|mutation|subscription|fragment)\s+(\w+)/,
    load: /^#import\s+["']([^"']+)/,
  },
  Prolog: { routine: /^(\w+)\s*\(.*\)\s*:-/, comment: '%' },
  Crystal: {
    routine: /^def\s+([\w!?]+)/,
    type: /^(?:class|module|struct)\s+(\w+)/,
    load: /^require\s+"([^"]+)/,
    comment: '#',
  },
  Elm: {
    routine: /^([a-z]\w*)\s+[^=]*=/,
    type: /^type\s+(?:alias\s+)?(\w+)/,
    space: /^(?:port\s+)?module\s+([\w.]+)/,
    member: /^import\s+([\w.]+)/,
    comment: '--',
  },
  D: {
    ...shader,
    type: /^(?:struct|class|interface|enum)\s+(\w+)/,
    member: /^import\s+([\w.]+)/,
    space: /^module\s+([\w.]+)/,
  },
  CoffeeScript: { routine: /^(\w+)\s*=\s*(?:\([^)]*\)\s*)?[-=]>/, type: /^class\s+(\w+)/, comment: '#' },
  Haxe: {
    routine: /\bfunction\s+(\w+)/,
    type: /^(?:class|interface|enum)\s+(\w+)/,
    member: /^import\s+([\w.]+)/,
  },
  QML: { routine: /^function\s+(\w+)/, type: /^component\s+(\w+)/ },
  Tcl: { routine: /^proc\s+([\w:]+)/, load: /^source\s+["']?([\w./-]+)/, comment: '#' },
  Awk: { routine: /^function\s+(\w+)/, comment: '#' },
  WebAssembly: { routine: /^\(func\s+\$(\w+)/ },
  Makefile: { routine: /^([\w.-]+)\s*:(?!=)/, load: /^-?include\s+([\w./-]+)/, comment: '#' },
  CMake: {
    routine: /^(?:function|macro)\s*\(\s*(\w+)/i,
    load: /^(?:include|add_subdirectory)\s*\(\s*"?([\w./-]+)/i,
    comment: '#',
  },
  Dockerfile: { type: /^FROM\s+\S+\s+AS\s+([\w.-]+)/i, comment: '#' },
  Batch: { routine: /^:([\w-]+)/, comment: '::' },
}

const calls = /\b(?:([\w$]+)\s*(?:\.|::|:)\s*)?([\w$]+!?)\s*\(/g
const keywords = new Set(
  'if while for switch case match return catch foreach new function sub procedure class'.split(' '),
)

// Restricted, line-oriented syntax for the long tail. Match declarations only
// in code. Literal paths are read only inside a recognized import statement.
export function parseRules(source: string, out: Parsed) {
  const lang = out.language,
    rule = rules[lang]
  out.analysis = rule ? 'rules' : 'text'
  if (!rule) return
  const rows = source.replace(/\/\*[\s\S]*?\*\//g, (s) => s.replace(/[^\n]/g, ' ')).split('\n')
  let receiver: string | undefined
  for (const [index, row] of rows.entries()) {
    // In fixed-format COBOL, columns 1-6 are a sequence number and
    // column 7 is the comment/continuation indicator.
    if (lang === 'COBOL' && /^[\d ]{6}[*\/]/.test(row)) continue
    const raw = (lang === 'COBOL' ? row.replace(/^\d{6} /, '') : row).trim()
    if (!raw || raw.length > 8192 || raw.startsWith(rule.comment ?? '//')) continue
    const line = index + 1
    const clean = raw.replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g, ' ')
    const code = clean.split(rule.comment ?? '//', 1)[0]
    if (rule === vb) {
      if (/^Rem(?:\s|$)/i.test(code)) continue
      const binding = /^Imports\s+(\w+)\s*=\s*([\w.]+)/i.exec(code)
      if (binding) {
        const [, alias, spec] = binding
        out.imports.push({ spec, mode: 'symbol', bindings: [[alias, spec.split('.').at(-1)!]], line })
        continue
      }
    }
    if (lang === 'VBA') {
      const module = /^Attribute\s+VB_Name\s*=\s*"(\w+)"/i.exec(raw)?.[1]
      if (module) out.namespace = module
    }
    const space = rule.space?.exec(code)?.[1]
    if (space) out.namespace = space.replaceAll('::', '.')
    if (rule.entry?.test(code)) out.entry = true
    const match = rule.routine?.exec(code)
    const name = match?.[1] ?? rule.type?.exec(code)?.[1]
    if (rule === vb && /^End\s+(?:Module|Class|Structure|Interface)\b/i.test(code)) receiver = undefined
    if (name && !match && rule === vb) receiver = name
    if (name)
      out.outline.push({
        name,
        line,
        kind: match ? 'function' : 'type',
        ...(match && receiver ? { receiver } : {}),
      })
    const load = rule.load?.exec(raw)?.[1]
    const alias = rule.alias?.exec(raw)
    const member = rule.member?.exec(code)?.[1]?.replaceAll('::', '.').replaceAll('/', '.')
    const add = (spec: string, mode: Usage['mode'], bindings: Usage['bindings'] = []) =>
      out.imports.push({ spec, bindings, line, mode })
    if (alias) {
      const [, key, spec] = alias
      add(spec, 'module', [[key, '*']])
    } else if (load) add(load, 'open')
    else if (member) {
      const id = /\bas\s+(\w+)/.exec(code)?.[1] ?? member.split('.').at(-1)!
      add(member, 'namespace', [[id, '*']])
    }
    if (load || alias || member) continue
    for (const c of code.matchAll(rule.call ?? calls)) {
      if (c[2] !== name && !keywords.has(c[2].toLowerCase()))
        out.calls.push({ receiver: c[1] ?? '', name: c[2], line })
    }
    // Visual Basic and Ada allow procedure calls with no parentheses.
    if (rule === vb || lang === 'Ada') {
      const call =
        rule === vb
          ? /^(?:Call\s+)?(\w+)\.(\w+)(?:\s+(?![=(])|$)/i.exec(code.trim())
          : /(?:^|\bbegin\s+)(\w+)\.(\w+)\s*;/i.exec(code)
      if (call && !code.slice(call.index).includes('('))
        out.calls.push({ receiver: call[1], name: call[2], line })
    }
    if (lang === 'COBOL') {
      const call = /^CALL\s+['"]([\w-]+)['"]/i.exec(raw)
      if (call) out.calls.push({ receiver: '', name: call[1], line })
    }
  }
}
