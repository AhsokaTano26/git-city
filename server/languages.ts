import { base } from '../shared/model.ts'
import { generatedPath } from './generated.ts'

// Keep the path-only lookup cheap: history visits every changed path, including deletions.
// Ambiguous extensions are refined once we have the selected revision's blob.
export const extensions: Record<string, string> = {
  JavaScript: 'js mjs cjs jsx es6 es',
  TypeScript: 'ts tsx mts cts',
  Python: 'py pyw pyi pyx pxd pxi',
  Vue: 'vue',
  Svelte: 'svelte',
  Astro: 'astro',
  Java: 'java',
  Kotlin: 'kt kts',
  Go: 'go',
  Rust: 'rs',
  C: 'c h',
  'C++': 'cpp cxx cc c++ hpp hxx hh h++ ino ipp tpp inl cppm ixx cu cuh',
  'C#': 'cs csx',
  MATLAB: 'm matlab',
  'Objective-C': 'm mm',
  Swift: 'swift',
  Scala: 'scala sc',
  CSS: 'css pcss',
  Less: 'less',
  SCSS: 'scss sass',
  HTML: 'html htm xhtml',
  Ruby: 'rb rbw rake ru gemspec erb',
  PHP: 'php php3 php4 php5 php7 php8 phtml phpt',
  Elixir: 'ex exs',
  Erlang: 'erl hrl escript',
  Lua: 'lua luau',
  Dart: 'dart',
  SQL: 'sql psql plsql ddl dml',
  Shell: 'sh zsh bash fish ksh bashrc bash_profile zshrc zprofile command',
  PowerShell: 'ps1 psm1',
  R: 'r rscript',
  Julia: 'jl',
  Perl: 'pl pm t',
  Haskell: 'hs lhs',
  Clojure: 'clj cljs cljc bb',
  Groovy: 'groovy gradle gvy',
  Zig: 'zig',
  Lean: 'lean',
  OCaml: 'ml mli mll mly',
  Solidity: 'sol',
  GLSL: 'glsl frag vert geom comp tesc tese',
  WGSL: 'wgsl',
  GraphQL: 'graphql gql graphqls',
  Assembly: 'asm s nasm a51 inc',
  Protobuf: 'proto',
  Thrift: 'thrift',
  Fortran: 'f for f77 f90 f95 f03 f08 f18',
  Verilog: 'v sv svh vh',
  VHDL: 'vhd vhdl',
  GDScript: 'gd',
  Ziggy: 'ziggy',
  Nim: 'nim nims nimble',
  'F#': 'fs fsi fsx',
  Delphi: 'pas dpr dpk',
  'Visual Basic .NET': 'vb vbnet',
  VBA: 'bas cls frm vba',
  VBScript: 'vbs',
  Nix: 'nix',
  Lisp: 'lisp lsp cl el asd',
  Scheme: 'scm ss rkt',
  Gleam: 'gleam',
  Ada: 'adb ads ada',
  COBOL: 'cob cbl cpy',
  Prolog: 'prolog',
  D: 'd di',
  Crystal: 'cr',
  Elm: 'elm',
  CMake: 'cmake',
  Makefile: 'mk mak',
  Dockerfile: 'dockerfile',
  Batch: 'bat cmd',
  Tcl: 'tcl tk',
  Awk: 'awk',
  CoffeeScript: 'coffee',
  Haxe: 'hx',
  QML: 'qml',
  WebAssembly: 'wat wast',
  'Jupyter Notebook': 'ipynb',
}
const byExt = new Map(
  Object.entries(extensions).flatMap(([language, list]) =>
    list.split(' ').map((ext) => [ext, language] as const),
  ),
)
const special = new Map([
  ['makefile', 'Makefile'],
  ['gnumakefile', 'Makefile'],
  ['cmakelists.txt', 'CMake'],
  ['rakefile', 'Ruby'],
  ['gemfile', 'Ruby'],
  ['guardfile', 'Ruby'],
  ['podfile', 'Ruby'],
  ['jenkinsfile', 'Groovy'],
  ['.profile', 'Shell'],
  ['.bashrc', 'Shell'],
  ['.zshrc', 'Shell'],
])
const interpreters = new Map(
  Object.entries({
    Shell: 'sh bash zsh ksh dash ash fish',
    Python: 'python pypy micropython',
    Ruby: 'ruby',
    JavaScript: 'node nodejs bun',
    TypeScript: 'deno ts-node tsx',
    Perl: 'perl',
    PHP: 'php',
    PowerShell: 'pwsh powershell',
    Lua: 'lua luajit',
    R: 'rscript',
    Julia: 'julia',
    Awk: 'awk gawk',
    Tcl: 'tclsh',
    Elixir: 'elixir',
    Groovy: 'groovy',
    Haskell: 'runhaskell runghc',
  }).flatMap(([name, list]) => list.split(' ').map((bin) => [bin, name] as const)),
)

export function shebang(source: string) {
  const interpreter =
    /^\uFEFF?#![ \t]*(?:[^\s]*\/)?(?:env[ \t]+(?:-S[ \t]+)?)?([a-zA-Z-]+)[\d.]*(?:\s|$)/.exec(source)?.[1]
  return interpreter && interpreters.get(interpreter.toLowerCase())
}

export function extensionless(path: string) {
  return !base(path).includes('.')
}

export function language(path: string, source?: string): string | undefined {
  const name = base(path)
  const key = name.toLowerCase()
  if (/^(?:dockerfile|containerfile)(?:\..*)?$/.test(key)) return 'Dockerfile'
  if (special.has(key)) return special.get(key)
  const dot = name.lastIndexOf('.')
  if (dot < 0) return source ? shebang(source) : undefined
  const ext = key.slice(dot + 1)
  if (name.endsWith('.C') || name.endsWith('.H')) return 'C++'
  if (source && ['h', 'm', 'pl', 'inc'].includes(ext)) {
    const head = source.slice(0, 8192)
    if (ext === 'inc') {
      if (/^\s*<\?php\b/m.test(head)) return 'PHP'
      if (/^\s*(?:function|procedure|unit)\s+/im.test(head)) return 'Delphi'
      if (/^\s*#(?:define|include|pragma)\b/m.test(head)) return 'C'
    }
    if (ext === 'pl' && /^(?:\s*:-|\s*\w+\([^)]*\)\s*:-)/m.test(head)) return 'Prolog'
    if (ext === 'h') {
      if (/^\s*(?:#import|@(?:interface|implementation|protocol|class))\b/m.test(head)) return 'Objective-C'
      if (
        /^\s*(?:namespace\s+\w|class\s+\w|template\s*<|using\s+namespace|#include\s*<(?:vector|string|iostream)>)/m.test(
          head,
        )
      )
        return 'C++'
    }
    if (
      ext === 'm' &&
      !/^\s*(?:#(?:import|include)|@(?:interface|implementation|protocol))\b/m.test(head) &&
      /^\s*(?:function\b|classdef\b|%|[A-Za-z]\w*\s*(?:=|\()|\[[^\]]+\]\s*=|(?:clear|clc|disp|plot|fprintf)\b)/m.test(
        head,
      )
    )
      return 'MATLAB'
  }
  return byExt.get(ext)
}

const skip =
  /(?:^|\/)(?:node_modules|bower_components|dist|coverage|vendor|third_party|\.next|\.nuxt|\.venv|venv|__pycache__|target|\.yarn|out|build|\.git|\.dart_tool|\.gradle|\.build|\.stack-work|\.tox|\.eggs|site-packages|\.ipynb_checkpoints|DerivedData|Pods)(?:\/|$)|\.(?:min|bundle)\.[^.]+$/i

export function isCandidate(path: string, scope: string, source?: string) {
  return !!language(path, source) && inScope(path, scope)
}

export function inScope(path: string, scope: string) {
  if (scope && !path.startsWith(scope + '/')) return false
  return !skip.test(scope ? path.slice(scope.length + 1) : path)
}

export function isSource(path: string, scope: string, source?: string) {
  return isCandidate(path, scope, source) && !generatedPath(path)
}
