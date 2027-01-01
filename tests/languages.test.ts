import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { City } from '../server/city.ts'
import { localProject } from '../server/git.ts'
import { parseFile, connect } from '../server/analysis.ts'
import { language, extensions, isSource } from '../server/languages.ts'
import { syntax } from '../src/ui/syntax.ts'
import { directory } from '../src/city/roles.ts'
import { Review } from '../server/review.ts'
import { grammars } from '../server/parsers/trees.ts'
import { samples } from './language-samples.ts'
import { document } from '../server/notebooks.ts'

function repo(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'city-languages-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const git = (...args: string[]) =>
    execFileSync('git', [
      '-C',
      root,
      '-c',
      'core.hooksPath=/dev/null',
      '-c',
      'user.name=Test',
      '-c',
      'user.email=test@example.invalid',
      '-c',
      'commit.gpgsign=false',
      ...args,
    ])
  git('init', '-q', '-b', 'main')
  const write = (path: string, content: string) => {
    const file = join(root, path)
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, content)
  }
  const save = (message: string) => {
    git('add', '-A')
    git('commit', '-qm', message)
  }
  return { root, write, save, git }
}

async function graph(files: Record<string, string>) {
  const parsed = new Map(
    await Promise.all(
      Object.entries(files).map(async ([path, code]) => [path, await parseFile(path, code)] as const),
    ),
  )
  const sources = [...parsed].map(([path, item]) => ({
    path,
    language: item.language,
    lines: item.lines,
    hash: '',
    entry: item.entry,
  }))
  return { ...connect(sources, parsed), parsed, sources }
}

// Each case calls across files on line 3. The third-party language runtimes
// are deliberately absent: Git City's job is to read source and never run it.
type Example = [
  language: string,
  caller: string,
  program: string,
  callee: string,
  library: string,
  symbol: string,
  definition: number,
]
const examples: Example[] = [
  [
    'Python',
    'app/main.py',
    'from .tools import send as ping\nif __name__ == "__main__":\n    ping()',
    'app/tools.py',
    '# hello\ndef send(): pass',
    'send',
    2,
  ],
  [
    'Java',
    'src/main/java/app/Start.java',
    'package app;\nimport demo.Tools;\nclass Start { public static void main(String[] argv) { Tools.send(); } }',
    'src/main/java/demo/Tools.java',
    'package demo;\npublic class Tools {\n public static void send() {}\n}',
    'send',
    3,
  ],
  [
    'Kotlin',
    'src/main/kotlin/Main.kt',
    'import tools.send as go\nfun main() {\n go()\n}',
    'src/main/kotlin/tools/Client.kt',
    'package tools\nfun send() {}',
    'send',
    2,
  ],
  [
    'Scala',
    'src/main/scala/Main.scala',
    'package app\nimport api.Tools\nobject Entry { def main(args: Array[String]) = Tools.send() }',
    'src/main/scala/Tools.scala',
    'package api\nobject Tools {\n def send(): Unit = ()\n}',
    'send',
    3,
  ],
  [
    'C#',
    'Program.cs',
    'using City.Lib;\nclass Start {\n public static void Main() { Tools.Send(); }\n}',
    'Lib/Tools.cs',
    'namespace City.Lib;\npublic class Tools {\n public static void Send() { }\n}',
    'Send',
    3,
  ],
  [
    'C',
    'src/main.c',
    '#include "operations.h"\nint main(void) {\n  return send();\n}',
    'include/operations.h',
    '#pragma once\nstatic inline int send(void) { return 1; }',
    'send',
    2,
  ],
  [
    'C++',
    'src/main.cpp',
    '#include "service.hpp"\nint main() {\n return Service::send();\n}',
    'include/service.hpp',
    '#pragma once\nstruct Service {\n static int send() {return 0;}\n};',
    'send',
    3,
  ],
  [
    'Objective-C',
    'main.m',
    '#import "Service.h"\nint main() {\n [Service send];\n}',
    'Service.h',
    '@interface Service: NSObject\n+ (void)send;\n@end',
    'send',
    2,
  ],
  [
    'Rust',
    'src/main.rs',
    'use crate::util::{send as go};\nfn main(){\n go();\n}',
    'src/util.rs',
    '// utilities\npub fn send() {}',
    'send',
    2,
  ],
  [
    'PHP',
    'public/index.php',
    '<?php\nuse City\\Service as Client;\nClient::send();',
    'lib/Client.php',
    '<?php\nnamespace City;\nclass Service { public static function send() {} }',
    'send',
    3,
  ],
  [
    'Ruby',
    'bin/main.rb',
    "require_relative '../lib/tools'\nif __FILE__ == $0\n Tools.send()\nend",
    'lib/tools.rb',
    'module Tools\n def self.send(); end\nend',
    'send',
    2,
  ],
  [
    'Swift',
    'Sources/App/Start.swift',
    'import Core\n@main struct Entry { static func main() {\n  Tools.send()\n} }',
    'Sources/Core/Tools.swift',
    'struct Tools {\n static func send() {}\n}',
    'send',
    2,
  ],
  [
    'Dart',
    'lib/main.dart',
    "import 'utils.dart' as api;\nvoid main() {\n api.send();\n}",
    'lib/utils.dart',
    '// public API\nvoid send() {}',
    'send',
    2,
  ],
  [
    'Elixir',
    'lib/main.ex',
    'defmodule Main do\n  alias Town.Tools, as: Util\n  def main(), do: Util.send()\nend',
    'lib/tools.ex',
    'defmodule Town.Tools do\n def send(), do: :ok\nend',
    'send',
    2,
  ],
  [
    'Lua',
    'main.lua',
    'local util = require "lib.tools"\n-- entrance\nutil.send()',
    'lib/tools.lua',
    'local M = {}\nfunction M.send() end\nreturn M',
    'send',
    2,
  ],
  [
    'Solidity',
    'contracts/Test.sol',
    'import {Tools as Util} from "./Tools.sol";\ncontract Test {\n  function start() public { Util.send(); }\n}',
    'contracts/Tools.sol',
    'library Tools {\n function send() internal {}\n}',
    'send',
    2,
  ],
  [
    'Shell',
    'bin/run',
    '#!/usr/bin/env bash\nsource ../lib/helpers.sh\nsend_job 1',
    'lib/helpers.sh',
    '#!/bin/bash\nsend_job() { echo ok; }',
    'send_job',
    2,
  ],
  [
    'PowerShell',
    'Run.ps1',
    'Import-Module "$PSScriptRoot\\lib\\Api.psm1"\n# fetch\nsend-job2',
    'lib/Api.psm1',
    '# public\nfunction Send-Job2 { return 1 }',
    'Send-Job2',
    2,
  ],
  [
    'R',
    'analysis.R',
    'source("utils.R")\n# entry\nsend(3)',
    'utils.R',
    '# helper\nsend <- function(x) x+1',
    'send',
    2,
  ],
  [
    'SQL',
    'query.sql',
    '-- aggregation\n-- stats\nSELECT send(id) FROM users;',
    'schema.sql',
    'CREATE TABLE users (id INT);\nCREATE FUNCTION send(x INT) RETURNS INT AS $$ SELECT x+1 $$ LANGUAGE SQL;',
    'send',
    2,
  ],
  [
    'Zig',
    'src/main.zig',
    'const api = @import("tools.zig");\npub fn main() void {\n api.send();\n}',
    'src/tools.zig',
    '// entry\npub fn send() void {}',
    'send',
    2,
  ],
  [
    'Groovy',
    'src/Main.groovy',
    'import demo.Client\nstatic void main(String[] args) {\n Client.send()\n}',
    'src/demo/Client.groovy',
    'package demo\nclass Client {\n static void send() {}\n}',
    'send',
    3,
  ],
  [
    'GDScript',
    'main.gd',
    'const Tools = preload("res://lib/tools.gd")\nfunc _ready():\n Tools.send()',
    'lib/tools.gd',
    'extends Node\nstatic func send(): pass',
    'send',
    2,
  ],
  [
    'Julia',
    'main.jl',
    'include("helpers.jl")\n# test\nsend(1)',
    'helpers.jl',
    '# julia\nsend(x) = x+1',
    'send',
    2,
  ],
  [
    'Perl',
    'main.pl',
    'use City::Tools;\n# entry\nCity::Tools::send();',
    'lib/City/Tools.pm',
    'package City::Tools;\nsub send { return 1; }',
    'send',
    2,
  ],
  [
    'Erlang',
    'main.erl',
    '-module(main).\n-import(tools, [send/0]).\nmain() -> tools:send().',
    'tools.erl',
    '-module(tools).\nsend() -> ok.',
    'send',
    2,
  ],
  [
    'Gleam',
    'src/main.gleam',
    'import lib/tools\npub fn main() {\n tools.send()\n}',
    'src/lib/tools.gleam',
    '// module\npub fn send() { 1 }',
    'send',
    2,
  ],
  [
    'Fortran',
    'main.f90',
    'program minimal\nuse Tools\ncall send()\nend program',
    't.f90',
    'module Tools\ncontains\nsubroutine send()\nend subroutine\nend module',
    'send',
    3,
  ],
  [
    'Lisp',
    'main.lisp',
    '(load "tools.lisp")\n; entry\n(send 2)',
    'tools.lisp',
    '; utils\n(defun send (n) n)',
    'send',
    2,
  ],
  [
    'Visual Basic .NET',
    'main.vb',
    'Imports Api\nPublic Sub Main()\n Tools.Send()\nEnd Sub',
    'tools.vb',
    'Namespace Api\nModule Tools\nPublic Sub Send()\nEnd Sub\nEnd Module\nEnd Namespace',
    'Send',
    3,
  ],
  [
    'Clojure',
    'src/main.clj',
    '(ns app.core\n (:require [app.tools :as util]))\n(util/send)',
    'src/tools.clj',
    '(ns app.tools)\n(defn send [] 1)',
    'send',
    2,
  ],
  [
    'Nix',
    'default.nix',
    'let\n tools = import ./lib.nix;\nin tools.send 1',
    'lib.nix',
    '{\n send = x: x+1;\n}',
    'send',
    2,
  ],
  [
    'Haskell',
    'app/Main.hs',
    'module Main where\nimport qualified Tools as T\nmain = print (T.send 1)',
    'src/Tools.hs',
    'module Tools where\nsend x = x + 1',
    'send',
    2,
  ],
  [
    'Delphi',
    'Main.pas',
    'program Start;\nuses Tools;\nbegin Tools.Send(2); end.',
    'Tools.pas',
    'unit Tools;\ninterface\nfunction Send(input: Integer): Integer;\nimplementation\nfunction Send(input: Integer): Integer;\nbegin Result := input; end;\nend.',
    'Send',
    5,
  ],
  [
    'Ada',
    'main.adb',
    'with Tools;\nprocedure Main is\nbegin Tools.Send(1); end Main;',
    'tools.adb',
    'package body Tools is\n procedure Send (I : Integer) is\n begin null; end Send;\nend Tools;',
    'Send',
    2,
  ],
  [
    'F#',
    'Main.fs',
    'open Tools\n[<EntryPoint>]\nlet main argv = send 7',
    'Tools.fs',
    'module Tools\nlet send x = x + 1',
    'send',
    2,
  ],
  [
    'OCaml',
    'main.ml',
    'open Tools\n(* run *)\nlet result = send 1',
    'tools.ml',
    '(* helpers *)\nlet send n = n+1',
    'send',
    2,
  ],
  [
    'Assembly',
    'main.asm',
    '%include "tools.inc"\n_start:\n call send',
    'tools.inc',
    '; routine\nsend:\n ret',
    'send',
    2,
  ],
  [
    'VBA',
    'Main.bas',
    'Attribute VB_Name = "App"\nSub Main()\n Call Tools.Send(1)\nEnd Sub',
    'Tools.bas',
    'Attribute VB_Name = "Tools"\nPublic Sub Send(ByVal n As Integer)\nEnd Sub',
    'Send',
    2,
  ],
  [
    'MATLAB',
    'main.m',
    '% Run\nn = 1;\nresult = send(n);',
    'send.m',
    '% util\nfunction out = send(x)\n out=x;\nend',
    'send',
    2,
  ],
  [
    'COBOL',
    'app.cbl',
    'IDENTIFICATION DIVISION.\nPROGRAM-ID. DEMO.\n CALL "SEND".',
    'send.cbl',
    'IDENTIFICATION DIVISION.\nPROGRAM-ID. SEND.\nPROCEDURE DIVISION.\n GOBACK.',
    'SEND',
    2,
  ],
  [
    'Go',
    'main.go',
    'package main\nimport "app/util"\nfunc main() { util.Send() }',
    'util/tool.go',
    'package util\nfunc Send(){}',
    'Send',
    2,
  ],
  [
    'JavaScript',
    'main.js',
    "import {send} from './tools.js'\n// JS\nsend()",
    'tools.js',
    '// utility\nexport function send(){}',
    'send',
    2,
  ],
  [
    'TypeScript',
    'main.ts',
    "import {send} from './tools.js'\n// TS\nsend()",
    'tools.ts',
    '// utility\nexport function send():void {}',
    'send',
    2,
  ],
  [
    'Python',
    'bin/run',
    '#!/usr/bin/env micropython\nfrom tools import send\nsend()',
    'bin/tools.py',
    '# utility\ndef send(): pass',
    'send',
    2,
  ],
]

test('a single committed polyglot city preserves each caller, declaration and language boundary', async (t) => {
  const { write, save, root } = repo(t)
  // Use numeric roots so demo paths do not accidentally provide hints via a package name.
  for (const [i, [lang, caller, program, callee, library]] of examples.entries()) {
    write(i + '/' + caller, program)
    write(i + '/' + callee, library)
    if (lang === 'Go') write(i + '/go.mod', 'module app\n')
  }
  write('web/index.html', '<link rel="stylesheet" href="./style.css">\n<script src="./app.js"></script>')
  write('web/style.css', '@import "./palette.css";\nbody { font-size: 18px; }')
  write('web/palette.css', ':root { color: black; }')
  write('web/app.js', 'console.log("welcome")')
  save('one town')
  const city = await City.open(await localProject(root))
  const frame = await city.frame(0)
  assert.equal(frame.files.length, examples.length * 2 + 4)
  assert.equal(frame.links.filter((x) => x.from.startsWith('web/') && x.kind === 'import').length, 3)
  for (const [i, [lang, caller, , callee, , symbol, definition]] of examples.entries()) {
    const from = i + '/' + caller,
      to = i + '/' + callee
    const file = frame.files.find((f) => f.path === from)!
    assert.equal(file.language, lang, from)
    if (grammars.has(lang)) assert.equal(file.analysis, 'syntax', from)
    const routes = frame.links.filter((l) => l.from === from)
    const road = routes.find((l) => l.kind === 'call')
    assert.equal(road?.to, to, lang + ' call')
    assert.ok(
      routes.every((l) => l.to === to),
      lang + ' does not link to other examples',
    )
    const declaration = road!.declarations?.find((d) => d.name === symbol)
    assert.equal(declaration?.line, definition, lang + ' definition')
    assert.equal(declaration?.callLine, 3, lang + ' reverse jump')
    const doc = await city.source(0, from)
    assert.ok(
      doc.occurrences.some(
        (o) => o.target === to && o.name === symbol && o.line === 3 && o.targetLine === definition,
      ),
      lang + ' occurrence',
    )
    const imports = routes.filter((l) => l.kind === 'import')
    assert.equal(imports.length, ['VBA', 'MATLAB', 'COBOL'].includes(lang) ? 0 : 1, lang + ' imports')
  }
})

test('each supported language has an escaped, line-preserving reader mode', async () => {
  assert.deepEqual(Object.keys(samples).sort(), Object.keys(extensions).sort())
  for (const [lang, exts] of Object.entries(extensions)) {
    const [path, source, symbol, row] = samples[lang]
    const info = await parseFile(path, source)
    const code = document(path, source).text
    assert.equal(info.language, lang, path)
    assert.equal(info.lines, code.split('\n').length, lang)
    const tree =
      grammars.has(lang) || ['Go', 'JavaScript', 'TypeScript', 'Vue', 'Svelte', 'Astro'].includes(lang)
    assert.equal(info.analysis, tree ? 'syntax' : symbol ? 'rules' : 'text', lang)
    if (symbol) {
      const item = info.outline.find((o) => o.name === symbol)
      assert.equal(item?.line, row, lang + ' expected ' + symbol)
    }
    const highlighted = await syntax(code, lang)
    assert.equal(highlighted?.length, info.lines, lang + ' line numbering')
    for (const ext of exts.split(' '))
      assert.equal(language('dir/a.' + ext, lang === 'MATLAB' ? '% numerical code' : undefined), lang, ext)
    const lines = await syntax('class Thing {\n  fn("<img src=x>")\n}', lang)
    assert.equal(lines?.length, 3, lang)
    assert.ok(!lines!.join('').includes('<img'), lang)
  }
})

test('content disambiguation and generated artifacts stay separate from ordinary source', () => {
  for (const [path, src, expected] of [
    ['solve.m', 'function out = solve(v)\nout=v;', 'MATLAB'],
    ['calculate.m', 'sum(1:10);', 'MATLAB'],
    ['Service.m', '#import "Service.h"\n@implementation Service', 'Objective-C'],
    ['detail.h', 'namespace api { class Detail {}; }', 'C++'],
    ['main.C', 'int main(){}', 'C++'],
    ['io.h', 'void get(void);', 'C'],
    ['Startup.h', '@interface App: NSObject', 'Objective-C'],
    ['Helper.h', '@implementation Helper\n@end', 'Objective-C'],
    ['lib.pl', 'member(X, [Y|Xs]) :- member(X, Xs).', 'Prolog'],
    ['bin/run', '#!/usr/bin/env -S python3 -u\nprint(1)', 'Python'],
    ['run', '#!/usr/bin/env node', 'JavaScript'],
    ['Dockerfile.local', 'FROM scratch', 'Dockerfile'],
    ['CMakeLists.txt', 'cmake_minimum_required(VERSION 3.0)', 'CMake'],
    ['.zshrc', 'export BAR=1', 'Shell'],
    ['src/Task.swift', '', 'Swift'],
    ['probe.vhd', '', 'VHDL'],
  ])
    assert.equal(language(path, src), expected, path)
  for (const path of [
    '.dart_tool/generated/a.dart',
    'Foo.g.i.cs',
    'ios/Runner/GeneratedPluginRegistrant.m',
    'windows/flutter/generated_plugin_registrant.cc',
    'api.pb.swift',
    'token.pbgrpc.dart',
    'obj/Release/Generated.cs',
    'lib/auth.freezed.dart',
    'Pods/Feed/Feed.swift',
    'src/__generated__/t.js',
    'app/generated-sources/Tools.java',
    'build/main.kt',
    'api_pb.rb',
    'mvnw.cmd',
    'widget.Designer.vb',
    '.ipynb_checkpoints/x.ipynb',
  ])
    assert.equal(isSource(path, ''), false, path)
  for (const path of [
    'lib/auth.dart',
    'src/generator.rs',
    'src/test/ClientTest.java',
    'bin/service.ps1',
    'app.config.dart',
    'db/schema.sql',
    'BuildService.kt',
    'models/obj/Account.cs',
  ])
    assert.ok(isSource(path, ''), path)
})

test('navigates to the executable rather than a conventional library or a test', async () => {
  for (const [path, code, other] of [
    ['src/Launch.java', 'class Launch { public static void main(String[] args) {} }', 'Main.java'],
    ['Sources/Shop/Store.swift', '@main struct Store {static func main() {}}', 'main.swift'],
    ['client/launch.py', 'if __name__ == "__main__":\n    run()', 'main.py'],
    ['src/start.rs', 'fn main() {}', 'main.rs'],
  ]) {
    const { sources } = await graph({ [path]: code, [other]: '// no entry', [`tests/${other}`]: code })
    assert.equal(directory(sources).places.find((p) => p.kind === 'hall')?.path, path, path)
  }
})

test('real source roots outrank script hooks, unit tests and conditional C test drivers', async () => {
  const application = 'src/main/java/org/example/samples/store/StoreApplication.java'
  const code = 'class StoreApplication { public static void main(String[] args) {} }'
  const noise = {
    'samples/cli/src/main/java/testapp/Application.java': code,
    'src/test/java/TestApplication.java': code,
    'src/StoreTests.cs': 'public class StoreTests { public static void Main() {} }',
    'libs/array.c': '#ifdef ARR_TEST_MAIN\nint main(void) {return 1;}\n#endif',
    'test.c': 'int main(void) {return 1;}',
    'build.rs': 'fn main() {}',
    'app/hook/build.dart': 'void main() {}',
    'apps/shop_example/lib/main.dart': 'void main() {}',
    'apps/ios_test/lib/main.dart': 'void main() {}',
  }
  const { sources } = await graph(noise)
  assert.ok(!directory(sources).places.some((p) => p.kind === 'hall'))
  const app = await graph({ ...noise, [application]: code })
  assert.equal(directory(app.sources).places.find((p) => p.kind === 'hall')?.path, application)
})

test('committed Python, Dart and Cargo metadata survive scope, rewind and uncommitted edits', async (t) => {
  const { write, save, root } = repo(t)
  write('py/src/app/task.py', 'def serve(): pass')
  write('py/src/app/server.py', 'def serve(): pass')
  write('rs/src/app.rs', 'pub fn start(){}')
  write('rs/src/other.rs', 'pub fn start(){}')
  write('rs/src/client.rs', 'use market_tools::other::start;\nfn run(){ start(); }')
  write('dart/lib/app.dart', "import 'package:town/api.dart';\nvoid main(){ start(); }")
  write('dart/lib/api.dart', 'void start() {}')
  const settings = (py: string, rs: string, dart: string) => {
    write('py/pyproject.toml', `[project.scripts]\ntown = "app.${py}:serve"\n`)
    write(
      'rs/Cargo.toml',
      `[package]\nname = "market-tools"\n[[bin]]\nname = "market"\npath = "src/${rs}.rs"\n`,
    )
    write('dart/pubspec.yaml', `name: ${dart}\n`)
  }
  settings('task', 'app', 'town')
  save('before')
  settings('server', 'other', 'elsewhere')
  save('after')
  settings('ghost', 'ghost', 'town')
  for (const [scope, before, after] of [
    ['py/src', 'app/task.py', 'app/server.py'],
    ['rs/src', 'app.rs', 'other.rs'],
    ['dart/lib', 'app.dart', 'app.dart'],
  ]) {
    const city = await City.open(await localProject(root, scope))
    assert.equal(city.revision.commits.length, 2)
    for (const version of [1, 0, 1]) {
      const frame = await city.frame(version)
      const hall = directory(frame.files).places.find((p) => p.kind === 'hall')
      assert.equal(hall?.path, scope + '/' + (version ? after : before))
      if (!version && scope === 'dart/lib')
        assert.equal(frame.links.find((l) => l.kind === 'call')?.to, 'dart/lib/api.dart')
      if (version && scope === 'dart/lib') assert.deepEqual(frame.links, [])
      if (scope === 'rs/src') assert.equal(frame.links.find((l) => l.kind === 'call')?.to, 'rs/src/other.rs')
      const live = frame.files.find((f) => f.path === scope + '/' + after)!
      assert.deepEqual([live.parcel?.i, live.parcel?.j, live.parcel?.lot], [0, 0, 4])
    }
  }
})

test('extensionless source changes and .m disambiguation follow blob identity across revisions', async (t) => {
  const { write, save, root } = repo(t)
  const shell = '#!/bin/bash\necho 42'
  const python = '#!/usr/bin/env python3\ndef hello(): pass'
  write('bin/example', shell)
  write('same', 'hello')
  write('same.py', 'hello')
  write('lib.m', '% MATLAB\nfunction x = send()\n x=1;\nend')
  save('script')
  write('bin/example', python)
  write('lib.m', '#import "hello.h"\n@implementation Sender\n@end')
  save('language change')
  write('bin/example', 'a plain text notice')
  save('not a script')
  write('bin/example', '#!/bin/bash\n# Generated by tool. DO NOT EDIT!\necho no')
  save('generated')
  write('bin/example', shell)
  save('restored')
  const city = await City.open(await localProject(root))
  for (const i of [4, 1, 2, 3, 0]) {
    const frame = await city.frame(i)
    assert.equal(
      frame.files.find((f) => f.path === 'bin/example')?.language,
      ['Shell', 'Python', undefined, undefined, 'Shell'][i],
    )
    assert.equal(frame.files.find((f) => f.path === 'lib.m')?.language, i ? 'Objective-C' : 'MATLAB')
    assert.equal(
      frame.files.some((f) => f.path === 'same'),
      false,
    )
    assert.ok(frame.files.some((f) => f.path === 'same.py'))
    assert.equal(frame.excludedGenerated, i === 3 ? 1 : 0)
    assert.equal(frame.omissions?.unsupported, i === 2 ? 2 : 1)
  }
  assert.deepEqual(
    city.fileHistory('bin/example').map((e) => e.kind),
    ['add', 'edit', 'remove', 'add'],
  )
})

test('notebooks show only source cells and keep reader, outline, height and diff aligned', async (t) => {
  const { write, save, root } = repo(t)
  const path = 'app/demo.ipynb'
  write('app/tools.py', 'def hello(n): return n')
  const notebook = (msg: string) =>
    JSON.stringify({
      nbformat: 4,
      metadata: { language_info: { name: 'python' } },
      cells: [
        { cell_type: 'markdown', source: ['# hello()'] },
        {
          cell_type: 'code',
          source: ['from .tools import hello\n', 'def run():\n', '    return hello(' + msg + ')'],
          outputs: [{ text: 'saved output' }],
        },
        { cell_type: 'code', source: 'run()', execution_count: 12 },
      ],
    })
  write(path, notebook('1'))
  save('before')
  write(path, notebook('2'))
  save('after')
  const city = await City.open(await localProject(root))
  const frame = await city.frame(1)
  assert.equal(frame.files.find((f) => f.path === path)?.lines, 5)
  const doc = await city.source(1, path)
  assert.equal(doc.content, 'from .tools import hello\ndef run():\n    return hello(2)\n\nrun()')
  assert.equal(doc.file?.language, 'Python')
  assert.equal(doc.outline[0].line, 2)
  assert.equal(doc.occurrences[0].line, 3)
  const [a, b] = city.revision.commits.map((c) => ({ branch: 'main', id: c.id }))
  const diff = await new Review(city).diff(a, b, path)
  assert.deepEqual(
    diff.parts.filter((x) => x.kind !== 'same').map((x) => x.text),
    ['    return hello(1)\n', '    return hello(2)\n'],
  )
  assert.ok(!diff.parts.some((x) => x.text.includes('saved output')))
  assert.equal((await parseFile(path, '{')).analysis, 'text')
})

test('typed RPC callers and inherited service definitions connect without generated sources or Go', async () => {
  const { business } = await graph({
    'client.py': 'import pay_pb2_grpc as pb\ndef run():\n stub=pb.PaymentsStub(channel)\n stub.Send(req)',
    'server.py':
      'from pay_pb2_grpc import PaymentsServicer\nclass Handler(PaymentsServicer):\n def Send(self, request, context): pass',
    'Client.java':
      'import com.example.PaymentsGrpc;\nclass C {void run(){ \nvar client=PaymentsGrpc.newBlockingStub(channel);\nclient.send(req); }} ',
    'Handler.java':
      'class PayHandler extends PaymentsGrpc.PaymentsImplBase {\n @Override public void send(Request req){} }',
    'Client.cs':
      'using Shop.Payments;\nclass C {void Run(){ \nvar client=new Payments.PaymentsClient(channel);\nclient.SendAsync(req); }}',
    'Handler.cs':
      'public class Handler : Payments.PaymentsBase {\n public override Task<Reply> Send(Request req){} }',
    'Handler.kt':
      'class Handler : PaymentsGrpcKt.PaymentsCoroutineImplBase() {\n override suspend fun send(req: Request) = Reply()\n}\n',
    'Client.kt': 'fun run(client: PaymentsGrpcKt.PaymentsCoroutineStub){\n client.send(request)\n}',
    'server.rs':
      'impl Payments for Endpoint {\n async fn send(&self, request: Request) -> Result<Response,Status> {} }',
    'client.rs': 'async fn run() {\n let client = PaymentsClient::new(channel);\n client.send(req).await; }',
    'server.dart':
      'class Handler extends PaymentsServiceBase {\n Future<Response> send() async { return Response(); }}',
    'client.dart': 'void main() {\n final stub=PaymentsClient(channel);\n stub.send(request); }',
    'client.ts':
      'import { PaymentsClient } from "./pay_grpc_pb";\nfunction run(){\n const client=new PaymentsClient(channel);\n client.send(request);\n}',
    'server.ts': 'class App extends PaymentsServer {\n send(request: Request) {}\n}',
    'pay.proto': 'syntax="proto3";\nservice Payments {\n rpc Send (Request) returns (Reply);\n}',
  })
  for (const [client, server, site, definition] of [
    ['client.py', 'server.py', 4, 3],
    ['Client.java', 'Handler.java', 4, 2],
    ['Client.kt', 'Handler.kt', 2, 2],
    ['Client.cs', 'Handler.cs', 4, 2],
    ['client.rs', 'server.rs', 3, 2],
    ['client.dart', 'server.dart', 3, 2],
    ['client.ts', 'server.ts', 4, 2],
  ] as const) {
    const rpc = business.filter((e) => e.kind === 'rpc' && e.from === client)
    const impl = business.filter((e) => e.kind === 'implements' && e.to === server)
    assert.deepEqual(
      rpc.map((e) => [e.to, e.name, e.line, e.targetLine]),
      [['pay.proto', 'Send', site, 3]],
      client,
    )
    assert.deepEqual(
      impl.map((e) => [e.from, e.name, e.line, e.targetLine]),
      [['pay.proto', 'Send', 3, definition]],
      server,
    )
  }
  assert.ok(business.every((r) => r.inferred))
  assert.ok(
    business.some(
      (r) => r.kind === 'schema' && r.from === 'client.py' && r.to === 'pay.proto' && r.line === 1,
    ),
  )
})

test('duplicate IDLs and unrelated Send methods never yield arbitrary RPC matches', async () => {
  const schema = 'service Payments { rpc Send (Req) returns (Reply); }'
  const files = {
    'app.py': 'def go():\n  client = PaymentsStub(channel)\n  client.Send(request)',
    'a.proto': schema,
    'b.proto': schema,
  }
  assert.deepEqual((await graph(files)).business, [])
  const related = await graph({ ...files, 'app.py': 'import b_pb2_grpc\n' + files['app.py'] })
  assert.equal(related.business.find((e) => e.kind === 'rpc')?.to, 'b.proto')
  const other = await graph({
    'pay.proto': schema,
    'main.py': 'def run(client):\n client.Send(request)\n# PaymentsStub().Send(request)\n',
    'Other.java': 'class Other { public void send(){} }',
    'test_payment.py': files['app.py'],
    'ui.ts': 'const title="new PaymentsClient()"; void title;',
  })
  assert.deepEqual(other.business, [])
})

test('headers are metro stops, implementations are call destinations, and ambiguity stays unresolved', async () => {
  const files = {
    'include/util.h': '#pragma once\nint add(int a,int b);',
    'src/app.c': '#include "util.h"\nint main(void) { return add(1, 2); }',
    'src/util.c': '#include "util.h"\n// implementation\nint add(int a, int b) { return a+b; }',
    'tests/dummy.c': '#include "util.h"\nint add(int a,int b) {return 0;}',
  }
  const ready = await graph(files)
  assert.deepEqual(
    ready.links.filter((l) => l.from === 'src/app.c').map((l) => [l.kind, l.to]),
    [
      ['import', 'include/util.h'],
      ['call', 'src/util.c'],
    ],
  )
  assert.equal(ready.occurrences.get('src/app.c')?.[0].targetLine, 3)
  const ambiguous = await graph({ ...files, 'src/alt.c': files['src/util.c'] })
  assert.deepEqual(ambiguous.occurrences.get('src/app.c'), [])
})

test('qualified imports and local declarations fence off unrelated code', async () => {
  const { links, occurrences } = await graph({
    'left/src/main/java/town/Tools.java':
      'package town;\npublic class Tools { public static int get(){return 0;} }',
    'right/src/main/java/town/Tools.java':
      'package town;\npublic class Tools { public static int get(){return 2;} }',
    'third/Tools.cs': 'namespace town; class Tools{ public static int get(){return 3;} }',
    'left/src/app.kt': 'import town.Tools as T\nfun run(){ T.get() }',
    'other/Main.java': 'import town.Tools;class Main { void run(){Tools.get();} }',
    'remote/Run.java': 'import external.Tools; class Run{ void run(){Tools.get();} }',
    'api.php': '<?php // require "lib.php";\n$s="send()";\n/* use X\\Tools; */',
    'lib.php': '<?php function send(){}',
    'math.ts': 'export function maximum(){}',
    'job.py': 'from math import maximum\nmaximum()',
    'one.py': 'def work(): pass',
    'two.py': 'def work(): pass',
    'use.py': 'from one import *\nfrom two import *\nwork()',
    'shadow.py': 'from one import work\ndef run(work):\n work()\n# work()\n"""work()"""',
    'notebook.py': 'from one import work\nwork_missing()',
  })
  assert.equal(
    links.find((l) => l.from === 'left/src/app.kt' && l.kind === 'call')?.to,
    'left/src/main/java/town/Tools.java',
  )
  for (const p of [
    'remote/Run.java',
    'other/Main.java',
    'api.php',
    'job.py',
    'use.py',
    'shadow.py',
    'notebook.py',
  ])
    assert.deepEqual(occurrences.get(p), [], p)
  assert.ok(!links.some((l) => l.from === 'remote/Run.java' || l.from === 'api.php' || l.from === 'job.py'))
})

test('re-exports, method receivers, module groups and package paths retain line numbers', async () => {
  const { occurrences } = await graph({
    'src/shop/api.py': 'class Client:\n    def pay(self): pass\nclass Sales:\n    def pay(self): pass',
    'src/shop/__init__.py': 'from .api import Client',
    'src/start.py': 'from shop import Client as Web\nc = Web()\nc.pay()',
    'src/shop/notify.py': 'def 提醒(): pass',
    'src/app.py': 'import shop.notify\nshop.notify.提醒()',
    'src/main.rs': 'mod util;\nuse crate::util::{self, send as emit};\nfn main(){emit(); util::send();}',
    'src/util/mod.rs': 'pub use self::printer::send;\nmod printer;',
    'src/util/printer.rs': '// library\npub fn send(){}',
    'lib/mod.dart': "export 'actual.dart' show send;",
    'lib/actual.dart': 'void send() {}\nvoid hidden(){}',
    'lib/home.dart': "import 'mod.dart';\nvoid home(){send();hidden();}",
    'lib/a.dart': "export 'b.dart';\nexport 'b.dart';",
    'lib/b.dart': "export 'a.dart';\nexport 'a.dart';",
    'lib/missing.dart': "import 'a.dart';\nvoid run(){ghost();}",
  })
  const locations = (path: string) => occurrences.get(path)!.map((o) => [o.target, o.name, o.targetLine])
  assert.deepEqual(locations('src/app.py'), [['src/shop/notify.py', '提醒', 1]])
  assert.deepEqual(locations('src/start.py'), [
    ['src/shop/api.py', 'Client', 1],
    ['src/shop/api.py', 'pay', 2],
  ])
  assert.deepEqual(locations('src/main.rs'), [
    ['src/util/printer.rs', 'send', 2],
    ['src/util/printer.rs', 'send', 2],
  ])
  assert.deepEqual(locations('lib/home.dart'), [['lib/actual.dart', 'send', 1]])
  assert.deepEqual(locations('lib/missing.dart'), [])
})

test('class methods require a matching receiver and nested definitions stay in their file', async () => {
  const { occurrences, parsed } = await graph({
    'tools.py': 'class Wallet:\n def pay(self): pass\ndef outer():\n def hidden(): pass',
    'shop.py':
      'import tools\nfrom tools import Wallet as W, pay, hidden\ntools.pay()\npay()\nhidden()\nwallet = W()\nwallet.pay()\ndef run(client: W):\n client.pay()',
    'src/tools.rs': 'pub struct Wallet;\nimpl Wallet {pub fn pay() {}}',
    'src/main.rs':
      'mod tools;\nuse tools::Wallet;\nfn main(){\n tools::pay();\n Wallet::pay();\n tools::Wallet::pay();\n}',
    'main.cpp':
      '#include "api.hpp"\nint main(){\n Worker w;\n Other::pay();\n pay();\n w.pay();\n ops::run();\n}',
    'api.hpp': 'struct Worker { void pay() {} };\nnamespace ops {void run() {}}',
    'main.f90': 'program test\nuse tools, only: go => send\ncall GO()\nend program',
    'tools.f90': 'module Tools\ncontains\nsubroutine Send()\nend subroutine\nend module',
  })
  const hits = (p: string) => occurrences.get(p)!.map((o) => [o.line, o.name, o.targetLine])
  assert.deepEqual(hits('shop.py'), [
    [6, 'Wallet', 1],
    [7, 'pay', 2],
    [9, 'pay', 2],
  ])
  assert.ok(parsed.get('tools.py')!.outline.some((o) => o.name === 'hidden'))
  assert.deepEqual(hits('src/main.rs'), [
    [5, 'pay', 2],
    [6, 'pay', 2],
  ])
  assert.deepEqual(hits('main.cpp'), [
    [6, 'pay', 1],
    [7, 'run', 2],
  ])
  assert.deepEqual(hits('main.f90'), [[3, 'Send', 3]])
})

test('discarded forms, argument lists, strings and array subscripts never turn into calls', async () => {
  const { occurrences, parsed } = await graph({
    'src/store/core.clj':
      "(ns store.core (:require [store.tools :as t :refer [pay]]))\n(comment (t/pay))\n#_(pay)\n'(t/pay)\n(pay)\n(t/pay)",
    'src/store/tools.clj': '(ns store.tools)\n(defn pay\n [x]\n x)',
    'apps/hello.lisp': '(load "lib.lisp")\n\'(pay 1)\n(print "pay()")\n(pay 1)',
    'apps/lib.lisp': '(defun pay (v) v)',
    'scripts/compute.m': 'function y=compute(pay)\ny=pay(2);\nend',
    'scripts/pay.m': 'function x=pay(i)\nx=i;\nend',
    'lib.jl': 'pay(x)=x+1\nfunction pay2(x::T) where T\n pay(x)\nend',
    'run.jl': 'include("lib.jl")\n#= pay(2) =#\nx="pay(3)"\npay2(\n  1\n)',
    'Main.hs': 'module Main where\nimport qualified Lib as L\nmain = print (L.pay 3 4)',
    'Lib.hs': 'module Lib where\npay a b = a + b',
  })
  for (const [path, lines] of Object.entries({
    'src/store/core.clj': [5, 6],
    'apps/hello.lisp': [4],
    'scripts/compute.m': [],
    'run.jl': [4],
    'Main.hs': [3],
  }))
    assert.deepEqual(
      occurrences.get(path)!.map((o) => o.line),
      lines,
      path,
    )
  assert.deepEqual(
    parsed.get('lib.jl')?.calls.map((c) => c.line),
    [3],
  )
})

test('kernel metadata selects the source parser without evaluating notebook outputs', async () => {
  for (const [name, expected] of [
    ['python3', 'Python'],
    ['julia-1.11', 'Julia'],
    ['ir', 'R'],
    ['dotnet-csharp', 'C#'],
    ['custom-kernel', 'Jupyter Notebook'],
  ]) {
    const raw = JSON.stringify({
      metadata: { kernelspec: { name } },
      cells: [{ cell_type: 'code', source: 'x=1', outputs: [{ text: 'ignore\nme' }] }],
    })
    const file = await parseFile('demo.ipynb', raw)
    assert.equal(file.language, expected)
    assert.equal(file.analysis, name === 'custom-kernel' ? 'text' : 'syntax')
    assert.equal(file.lines, 1)
  }
})

test('rule-based languages preserve module aliases, package bodies and fixed-format calls', async () => {
  const { occurrences, links } = await graph({
    'main.gd': 'extends Node\nfunc _ready():\n Wallet.pay()',
    'wallet.gd': 'class_name Wallet\nstatic func pay(): pass',
    'tools.ads': 'package Tools is\n procedure Send;\nend Tools;',
    'tools.adb': 'package body Tools is\n procedure Send is\n begin null; end Send;\nend Tools;',
    'main.adb': 'with Tools;\nprocedure Main is\nbegin tools.sEnd; end Main;',
    'Mod.vb': 'Namespace Api\nModule Tools\nPublic Sub Send()\nEnd Sub\nEnd Module\nEnd Namespace',
    'App.vb': 'Imports T = Api.Tools\nPublic Sub Main()\n Rem t.send()\n t.SEND()\nEnd Sub',
    'Macro.bas': 'Attribute VB_Name = "Macro"\nPublic Sub Send()\nEnd Sub',
    'Calls.bas': 'Sub Main()\n Call Macro.Send\nEnd Sub',
    'x.cob':
      '000100 IDENTIFICATION DIVISION.\n000200 PROGRAM-ID. CLIENT.\n000300*CALL "PAY".\n000400 COPY NOTICE.\n000500 CALL "PAY".',
    'notice.cpy': '       01 NOTIFICATION PIC X(32).',
    'pay.cob': '000100 IDENTIFICATION DIVISION.\n000200 PROGRAM-ID. PAY.\n000300 PROCEDURE DIVISION.',
  })
  for (const [from, to, line] of [
    ['main.gd', 'wallet.gd', 3],
    ['main.adb', 'tools.adb', 3],
    ['App.vb', 'Mod.vb', 4],
    ['Calls.bas', 'Macro.bas', 2],
    ['x.cob', 'pay.cob', 5],
  ] as const)
    assert.deepEqual(
      occurrences.get(from)!.map((o) => [o.target, o.line]),
      [[to, line]],
      from,
    )
  assert.ok(links.some((l) => l.kind === 'import' && l.from === 'x.cob' && l.to === 'notice.cpy'))
})

test('constructor parameters, inline modules and dotted R symbols keep their actual owners', async () => {
  const cases: [string, string, string, string, string, string, number, number, Record<string, string>][] = [
    [
      'kotlin-constructor',
      'src/runner/Run.kt',
      'package runner\nimport api.Lookup\nclass Runner(private val impl: Lookup) {\n fun run() = impl.load(3)\n}',
      'src/api/Lookup.kt',
      'package api\nclass Lookup {\n fun load(id:Int)=id\n}',
      'load',
      4,
      3,
      {},
    ],
    [
      'rust-inline-mod',
      'src/main.rs',
      'mod shop;\nfn main() {\n shop::counter::bump();\n}',
      'src/shop.rs',
      'pub mod counter {\n pub fn bump(){}\n}',
      'bump',
      3,
      2,
      {},
    ],
    [
      'ruby-new',
      'lib/run.rb',
      "require_relative 'wallet'\nw = Wallet.new\nw.pay(3)",
      'lib/wallet.rb',
      'class Wallet\n def pay(n)\n n\n end\nend',
      'pay',
      3,
      2,
      {},
    ],
    [
      'dart-param',
      'lib/main.dart',
      "import 'wallet.dart';\nvoid run(Wallet wallet){\n wallet.pay(10);\n}",
      'lib/wallet.dart',
      'class Wallet {\n void pay(int id) {}\n}',
      'pay',
      3,
      2,
      {},
    ],
    [
      'R-dot',
      'calc.R',
      "source('util.R')\nvalue=total.price(2)",
      'util.R',
      'total.price <- function(n) { n * 100 }',
      'total.price',
      2,
      1,
      {},
    ],
  ]
  for (const [key, from, src, to, body, symbol, line, definition, extra] of cases) {
    const { occurrences } = await graph({ [from]: src, [to]: body, ...extra })
    assert.deepEqual(
      occurrences
        .get(from)
        ?.filter((o) => o.name === symbol && o.line === line)
        .map((o) => [o.target, o.targetLine]),
      [[to, definition]],
      key,
    )
  }
})

test('script methods, class aliases and overload signatures resolve to the unique implementation', async () => {
  const cases: [string, string, string, string, string, string, number, number, Record<string, string>][] = [
    [
      'ts-instance',
      'src/page.ts',
      "import { Api } from './net.js';\nexport function read(client:Api){\n  return client.load(1);\n}",
      'src/net.ts',
      'export class Api {\n load(id:number){return id}\n}',
      'load',
      3,
      2,
      {},
    ],
    [
      'ts-class',
      'src/page.ts',
      "import { Api } from './net.js';\nconst api=new Api();\napi.load(1)",
      'src/net.ts',
      'export class Api {\n load(id:number){return id}\n}',
      'load',
      3,
      2,
      {},
    ],
    [
      'ts-two',
      'src/page.ts',
      "import { Http as Api } from './net';\nApi.load(1);",
      'src/net.ts',
      'export class File {\n static load(id:number){return id}\n}\nexport class Http {\n static load(id:number){return id}\n}',
      'load',
      2,
      5,
      {},
    ],
    [
      'getter-vs-function',
      'entry.ts',
      "import {isMarker} from './core';\nisMarker(1)",
      'core.ts',
      'export class Entry {\n get isMarker(){return true}\n}\nexport const isMarker = (value:unknown)=>!!value',
      'isMarker',
      2,
      4,
      {},
    ],
    [
      'overloads',
      'entry.ts',
      "import {cost} from './core'\ncost(3)",
      'core.ts',
      'export function cost(id: string): string;\nexport function cost(id: number): number;\nexport function cost(id: string | number) {return id;}',
      'cost',
      2,
      3,
      {},
    ],
    [
      'barrel',
      'entry.ts',
      "import {B as Box} from './api'\nconst b=new Box()\nb.ship()",
      'box.ts',
      'export class Parcel {\n ship(){}\n}',
      'ship',
      3,
      2,
      { 'api.ts': "export { Parcel as B } from './box'" },
    ],
    [
      'js-new',
      'src/lib.js',
      "import Tool from './tool.js'\nnew Tool().serve()",
      'src/tool.js',
      'export default class Tool {\n serve() {}\n}',
      'serve',
      2,
      2,
      {},
    ],
  ]
  for (const [key, from, src, to, body, symbol, line, definition, extra] of cases) {
    const { occurrences } = await graph({ [from]: src, [to]: body, ...extra })
    assert.deepEqual(
      occurrences
        .get(from)
        ?.filter((o) => o.name === symbol && o.line === line)
        .map((o) => [o.target, o.targetLine]),
      [[to, definition]],
      key,
    )
  }
})

test('benchmark and CI drivers never crowd out the application entrance', async () => {
  const { sources } = await graph({
    'benchsuite/benchsuite': '#!/usr/bin/env python3\nif __name__ == "__main__":\n    run()',
    'ci/check': '#!/bin/bash\nmain() { test -e docs; }\nmain',
    'website/v2/_examples/Counter/Program.cs': 'System.Console.WriteLine(12);',
    'fuzz/fuzz_targets/replay.rs': 'fn main(){}',
    'crates/core/main.rs': 'fn main() {}',
  })
  assert.equal(directory(sources).places.find((x) => x.kind === 'hall')?.path, 'crates/core/main.rs')
  assert.ok(
    !directory(sources.filter((f) => !f.path.startsWith('crates/'))).places.some((x) => x.kind === 'hall'),
  )
})

test('unexported helpers, ambiguous barrels and shadowing never create direct script roads', async () => {
  const { occurrences } = await graph({
    'lib.ts': 'export function visible() {function nested(){}; local();}\nfunction local(){}',
    'caller.ts': 'import {nested, local, visible} from "./lib";\nnested(); local(); visible();',
    'a.ts': 'export function route(){}',
    'b.ts': 'export function route(){}',
    'barrel.ts': 'export * from "./a";\nexport * from "./b";',
    'other.ts': 'import {route} from "./barrel"; route();',
    'specific.ts': 'export * from "./a";\nexport {route} from "./b";',
    'consumer.ts': 'import {route} from "./specific"; route();',
    'types.ts': 'export class Wallet { pay(){} }\nexport class Order {}\nexport function pay(){}',
    'misuse.ts':
      'import {Order, Wallet} from "./types";\nconst w=new Wallet();\nfunction run(w:Order){w.pay()}',
  })
  assert.deepEqual(
    occurrences.get('caller.ts')!.map((o) => o.name),
    ['visible'],
  )
  assert.deepEqual(occurrences.get('other.ts'), [])
  assert.deepEqual(
    occurrences.get('consumer.ts')!.map((o) => o.target),
    ['b.ts'],
  )
  assert.ok(!occurrences.get('misuse.ts')!.some((o) => o.name === 'pay'))
})

test('function-local Python imports and wildcard exports respect lexical visibility', async () => {
  const { occurrences, links } = await graph({
    'one.py': 'def pay():pass\ndef _hidden():pass',
    'two.py': '__all__=["_shown"]\ndef _shown():pass\ndef internal():pass',
    'use.py': 'def alpha():\n from one import pay\n pay()\n def nested():\n  pay()\ndef beta():\n pay()',
    'use_star.py': 'from one import *\nfrom two import *\n_hidden()\n_shown()\ninternal()\npay()',
    'alias.py': 'from one import pay\ndef alpha():\n from two import internal as pay\n pay()\npay()',
    'tbl.sql': 'CREATE TABLE price (cost int);',
    'view.sql': 'SELECT price(cost) FROM price;',
  })
  assert.deepEqual(
    occurrences.get('use.py')!.map((o) => o.line),
    [3, 5],
  )
  assert.deepEqual(
    occurrences.get('alias.py')!.map((o) => o.target),
    ['two.py', 'one.py'],
  )
  assert.deepEqual(
    occurrences.get('use_star.py')!.map((o) => o.name),
    ['_shown', 'pay'],
  )
  assert.deepEqual(occurrences.get('view.sql'), [])
  assert.ok(links.some((l) => l.kind === 'import' && l.from === 'view.sql' && l.to === 'tbl.sql'))
})

test('Dart named constructors keep the declaring class through aliases and exports', async () => {
  const { occurrences } = await graph({
    'api.dart': [
      'class Client {',
      '  Client.fresh();',
      '  factory Client.local() => Client.fresh();',
      '  static Other create() => Other();',
      '  void send() {}',
      '  static Client build() => Client.fresh();',
      '  int option = 0;',
      '}',
      'class Other { void send() {} }',
    ].join('\n'),
    'facade.dart': "export 'api.dart' show Client;",
    'runner.dart': [
      "import 'facade.dart' as net show Client;",
      "import 'api.dart' show Client;",
      'void start() {',
      '  final first = Client.local();',
      '  first.send();',
      '  final next = net.Client.fresh();',
      '  next.send();',
      '  final explicit = new net.Client.fresh();',
      '  explicit.send();',
      '  final other = Client.create();',
      '  other.send();',
      '  { final first = Client.create(); first.send(); }',
      '  first.send();',
      '  final configured = Client.local()..option = 1;',
      '  configured.send();',
      '  final made = net.Client.build();',
      '  made.send();',
      '}',
    ].join('\n'),
    'bad.dart': "import 'api.dart' as net hide Client;\nvoid start(){final c=net.Client.local();c.send();}",
  })
  const sites = occurrences.get('runner.dart')!
  assert.deepEqual(
    sites.filter((s) => s.name === 'send').map((s) => [s.line, s.target, s.targetLine]),
    [
      [5, 'api.dart', 5],
      [7, 'api.dart', 5],
      [9, 'api.dart', 5],
      [13, 'api.dart', 5],
      [15, 'api.dart', 5],
      [17, 'api.dart', 5],
    ],
  )
  assert.ok(sites.some((s) => s.line === 4 && s.name === 'local' && s.targetLine === 3))
  assert.ok(sites.some((s) => s.line === 6 && s.name === 'fresh' && s.targetLine === 2))
  assert.deepEqual(occurrences.get('bad.dart'), [])
})
