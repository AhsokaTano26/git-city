import { Language, Parser } from 'web-tree-sitter'
import { Facts, type Visitor } from './facts.ts'
import { native, rust } from './native.ts'
import { python, java, kotlin, csharp, php, ruby, swift, scala, groovy } from './objects.ts'
import { bash, dart, elixir, lua, powershell, r, solidity } from './scripts.ts'
import { zig, asm, perl, pascal } from './systems.ts'
import { matlab, julia, fortran } from './scientific.ts'
import { erlang, clojure, fsharp, gleam, haskell, lisp, nix, ocaml } from './functional.ts'
import { css, html, sql } from './data.ts'
import type { Parsed } from '../analysis.ts'

// Only these fixed, npm-locked grammars are loadable. Never use a repository path
// as a module specifier. Go and JS-only projects load no grammar binaries.
const bundled = (id: string, visitor: Visitor) => ({
  file: `@repomix/tree-sitter-wasms/out/tree-sitter-${id}.wasm`,
  visitor,
})
const standalone = (id: string, visitor: Visitor) => ({
  file: `@lumis-sh/wasm-${id}/tree-sitter-${id}.wasm`,
  visitor,
})
export const grammars = new Map(
  Object.entries({
    Python: bundled('python', python),
    Java: bundled('java', java),
    Kotlin: bundled('kotlin', kotlin),
    Scala: standalone('scala', scala),
    'C#': bundled('c_sharp', csharp),
    C: bundled('c', native),
    'C++': bundled('cpp', native),
    'Objective-C': standalone('objc', native),
    Rust: bundled('rust', rust),
    PHP: bundled('php', php),
    Ruby: bundled('ruby', ruby),
    Swift: bundled('swift', swift),
    Dart: bundled('dart', dart),
    Elixir: bundled('elixir', elixir),
    Lua: bundled('lua', lua),
    Solidity: bundled('solidity', solidity),
    Shell: standalone('bash', bash),
    PowerShell: standalone('powershell', powershell),
    R: standalone('r', r),
    SQL: standalone('sql', sql),
    HTML: standalone('html', html),
    CSS: bundled('css', css),
    Assembly: standalone('asm', asm),
    Clojure: standalone('clojure', clojure),
    Lisp: standalone('commonlisp', lisp),
    Erlang: standalone('erlang', erlang),
    Fortran: standalone('fortran', fortran),
    'F#': standalone('fsharp', fsharp),
    Gleam: standalone('gleam', gleam),
    Groovy: standalone('groovy', groovy),
    Haskell: standalone('haskell', haskell),
    Julia: standalone('julia', julia),
    MATLAB: standalone('matlab', matlab),
    Nix: standalone('nix', nix),
    OCaml: standalone('ocaml', ocaml),
    Delphi: standalone('pascal', pascal),
    Perl: standalone('perl', perl),
    Zig: standalone('zig', zig),
  }),
)
let ready: Promise<void> | undefined
const parsers = new Map<string, Promise<Parser>>()
async function load(file: string) {
  await (ready ??= Parser.init())
  const grammar = await Language.load(new URL(import.meta.resolve(file)))
  return new Parser().setLanguage(grammar)
}

export async function parseTree(source: string, out: Parsed) {
  const { file, visitor } = grammars.get(out.language)!
  if (!parsers.has(file)) parsers.set(file, load(file))
  const parser = await parsers.get(file)!
  // Parsing and traversal are synchronous. Concurrent frame requests share the
  // parser, never a tree. Reset after cancellation before starting the next blob.
  const until = performance.now() + 350
  const tree = parser.parse(source, null, { progressCallback: () => performance.now() > until })
  if (!tree) {
    parser.reset()
    out.analysis = 'text'
    return
  }
  try {
    if (tree.rootNode.descendantCount > 250000) {
      out.analysis = 'text'
      return
    }
    if (['Java', 'C', 'C++', 'Kotlin', 'Dart', 'Rust', 'Objective-C'].includes(out.language))
      out.entry = false
    new Facts(out).visit(tree.rootNode, visitor)
  } finally {
    tree.delete()
  }
}
