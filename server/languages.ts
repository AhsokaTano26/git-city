import { generatedPath } from './generated.ts'

const groups: Record<string, string> = {
  JavaScript: 'js mjs cjs jsx es6',
  TypeScript: 'ts tsx mts cts',
  Python: 'py pyw pyi',
  Vue: 'vue',
  Svelte: 'svelte',
  Astro: 'astro',
  Java: 'java',
  Kotlin: 'kt kts',
  Go: 'go',
  Rust: 'rs',
  C: 'c h',
  'C++': 'cpp cxx cc hpp hxx hh ino',
  'C#': 'cs csx',
  'Objective-C': 'm mm',
  Swift: 'swift',
  Scala: 'scala sc',
  CSS: 'css pcss',
  Less: 'less',
  SCSS: 'scss sass',
  HTML: 'html htm',
  Ruby: 'rb erb',
  PHP: 'php php8',
  Elixir: 'ex exs',
  Erlang: 'erl hrl',
  Lua: 'lua',
  Dart: 'dart',
  SQL: 'sql',
  Shell: 'sh zsh bash fish',
  PowerShell: 'ps1 psm1',
  R: 'r',
  Julia: 'jl',
  Perl: 'pl pm',
  Haskell: 'hs',
  Clojure: 'clj cljs cljc',
  Groovy: 'groovy gradle',
  Zig: 'zig',
  Lean: 'lean',
  OCaml: 'ml mli',
  Solidity: 'sol',
  GLSL: 'glsl frag vert',
  WGSL: 'wgsl',
  GraphQL: 'graphql gql',
  Assembly: 'asm s',
  Protobuf: 'proto',
  Thrift: 'thrift',
  Fortran: 'f f90 f95',
  Verilog: 'v sv vhd',
  GDScript: 'gd',
  Ziggy: 'ziggy',
  Nim: 'nim',
  'F#': 'fs fsx',
  Delphi: 'pas',
}
const byExt = new Map(
  Object.entries(groups).flatMap(([language, list]) =>
    list.split(' ').map((ext) => [ext, language] as const),
  ),
)

export function language(path: string) {
  const dot = path.lastIndexOf('.')
  return dot < 0 ? undefined : byExt.get(path.slice(dot + 1).toLowerCase())
}

const skip =
  /(?:^|\/)(?:node_modules|bower_components|dist|coverage|vendor|third_party|\.next|\.nuxt|\.venv|venv|__pycache__|target|\.yarn|out|build|\.git)(?:\/|$)|\.(?:min|bundle)\.[^.]+$/i

export function isCandidate(path: string, scope: string) {
  return !!language(path) && inScope(path, scope)
}

export function inScope(path: string, scope: string) {
  if (scope && !path.startsWith(scope + '/')) return false
  return !skip.test(scope ? path.slice(scope.length + 1) : path)
}

export function isSource(path: string, scope: string) {
  return isCandidate(path, scope) && !generatedPath(path)
}
