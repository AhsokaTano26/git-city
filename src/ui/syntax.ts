import hljs from 'highlight.js/lib/common'
import type { LanguageFn } from 'highlight.js'

// Keep the initial reader bundle small and resolve only known, packaged modules.
const extra: Record<string, () => Promise<{ default: LanguageFn }>> = {
  scala: () => import('highlight.js/lib/languages/scala'),
  elixir: () => import('highlight.js/lib/languages/elixir'),
  erlang: () => import('highlight.js/lib/languages/erlang'),
  dart: () => import('highlight.js/lib/languages/dart'),
  powershell: () => import('highlight.js/lib/languages/powershell'),
  julia: () => import('highlight.js/lib/languages/julia'),
  haskell: () => import('highlight.js/lib/languages/haskell'),
  clojure: () => import('highlight.js/lib/languages/clojure'),
  groovy: () => import('highlight.js/lib/languages/groovy'),
  ocaml: () => import('highlight.js/lib/languages/ocaml'),
  glsl: () => import('highlight.js/lib/languages/glsl'),
  x86asm: () => import('highlight.js/lib/languages/x86asm'),
  protobuf: () => import('highlight.js/lib/languages/protobuf'),
  thrift: () => import('highlight.js/lib/languages/thrift'),
  fortran: () => import('highlight.js/lib/languages/fortran'),
  verilog: () => import('highlight.js/lib/languages/verilog'),
  vhdl: () => import('highlight.js/lib/languages/vhdl'),
  nim: () => import('highlight.js/lib/languages/nim'),
  fsharp: () => import('highlight.js/lib/languages/fsharp'),
  delphi: () => import('highlight.js/lib/languages/delphi'),
  vbscript: () => import('highlight.js/lib/languages/vbscript'),
  matlab: () => import('highlight.js/lib/languages/matlab'),
  nix: () => import('highlight.js/lib/languages/nix'),
  lisp: () => import('highlight.js/lib/languages/lisp'),
  scheme: () => import('highlight.js/lib/languages/scheme'),
  ada: () => import('highlight.js/lib/languages/ada'),
  prolog: () => import('highlight.js/lib/languages/prolog'),
  d: () => import('highlight.js/lib/languages/d'),
  crystal: () => import('highlight.js/lib/languages/crystal'),
  elm: () => import('highlight.js/lib/languages/elm'),
  cmake: () => import('highlight.js/lib/languages/cmake'),
  dockerfile: () => import('highlight.js/lib/languages/dockerfile'),
  dos: () => import('highlight.js/lib/languages/dos'),
  tcl: () => import('highlight.js/lib/languages/tcl'),
  awk: () => import('highlight.js/lib/languages/awk'),
  coffeescript: () => import('highlight.js/lib/languages/coffeescript'),
  haxe: () => import('highlight.js/lib/languages/haxe'),
  qml: () => import('highlight.js/lib/languages/qml'),
}
const modes: Record<string, string> = {
  'C++': 'cpp',
  'C#': 'csharp',
  'F#': 'fsharp',
  'Objective-C': 'objectivec',
  'Visual Basic .NET': 'vbnet',
  VBA: 'vbnet',
  Batch: 'dos',
  Assembly: 'x86asm',
  WebAssembly: 'wasm',
  Vue: 'xml',
  Svelte: 'xml',
  Astro: 'xml',
  HTML: 'xml',
  Shell: 'bash',
  'Jupyter Notebook': 'json',
}

const keywords: Record<string, string> = {
  zig: 'fn pub const var comptime if else while for return struct enum union error try catch test defer switch break continue null true false undefined extern export',
  ziggy: 'struct enum union map true false null',
  gleam: 'pub fn type let assert as import const case if else opaque use panic todo True False Nil',
  solidity:
    'pragma contract import library interface is constructor function event struct enum if else for return mapping storage memory calldata public private external internal view pure payable modifier emit returns require address uint uint256 bool true false',
  lean: 'import namespace open end variable theorem def lemma by simp exact fun match where inductive structure class instance if then else let have do forall private noncomputable',
  wgsl: 'fn var let const struct if else return loop break for while continue switch case default override enable alias true false',
  gdscript:
    'func var const extends class_name class static if else elif match for in while return await signal enum pass preload load true false null self',
  cobol:
    'identification division program-id environment data procedure working-storage section perform move display if else end-if call stop run copy to from value pic',
}
const active = new Map<string, Promise<void>>()
async function prepare(mode: string) {
  if (hljs.getLanguage(mode)) return
  if (keywords[mode]) {
    hljs.registerLanguage(mode, (h) => ({
      case_insensitive: mode === 'cobol',
      keywords: keywords[mode],
      contains: [
        h.QUOTE_STRING_MODE,
        h.APOS_STRING_MODE,
        h.C_NUMBER_MODE,
        mode === 'gdscript'
          ? h.HASH_COMMENT_MODE
          : mode === 'lean'
            ? h.COMMENT('--', '$')
            : mode === 'cobol'
              ? h.COMMENT(/\*>/, '$')
              : h.C_LINE_COMMENT_MODE,
        ...(mode === 'solidity' || mode === 'wgsl' ? [h.C_BLOCK_COMMENT_MODE] : []),
      ],
    }))
  } else if (extra[mode]) {
    const module = await extra[mode]()
    hljs.registerLanguage(mode, module.default)
  }
}

export async function syntax(source: string, language: string) {
  if (source.length > 250_000) return null
  const mode = modes[language] ?? language.toLowerCase()
  let html: string
  try {
    if (!active.has(mode)) active.set(mode, prepare(mode))
    await active.get(mode)
    if (!hljs.getLanguage(mode)) return null
    html = hljs.highlight(source, { language: mode, ignoreIllegals: true }).value
  } catch {
    active.delete(mode)
    return null
  }
  // Only use escaped output produced by the highlighter. Reopen multiline spans
  // across numbered rows so windowing and source links keep the same line index.
  const stack: string[] = []
  return html.split('\n').map((text) => {
    const prefix = stack.join('')
    for (const match of text.matchAll(/<span class="[^"]+">|<\/span>/g)) {
      if (match[0] === '</span>') stack.pop()
      else stack.push(match[0])
    }
    return prefix + text + '</span>'.repeat(stack.length)
  })
}
