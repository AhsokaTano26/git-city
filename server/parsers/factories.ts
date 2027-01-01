import ts from 'typescript'

type Factory = ts.FunctionDeclaration | ts.ArrowFunction | ts.FunctionExpression
const callable = (value: ts.Expression) => ts.isArrowFunction(value) || ts.isFunctionExpression(value)

function unwrap(value: ts.Expression) {
  while (
    ts.isParenthesizedExpression(value) ||
    ts.isAsExpression(value) ||
    ts.isTypeAssertionExpression(value) ||
    ts.isSatisfiesExpression(value) ||
    ts.isNonNullExpression(value)
  )
    value = value.expression
  return value
}

function declarations(statement: ts.Statement) {
  return ts.isVariableStatement(statement) && statement.declarationList.flags & ts.NodeFlags.Const
    ? statement.declarationList.declarations
    : []
}

// Follow only an unconditional, single return of a local callable. In
// particular an async factory returns a promise, not the nested function.
function returned(fn: Factory): ts.Node | undefined {
  const body = fn.body
  if (!body || fn.asteriskToken || fn.modifiers?.some((m) => m.kind === ts.SyntaxKind.AsyncKeyword)) return
  if (!ts.isBlock(body)) {
    const value = unwrap(body)
    return callable(value) ? value : undefined
  }
  const last = body.statements.at(-1)
  if (!last || !ts.isReturnStatement(last) || !last.expression) return
  const earlierReturn = (n: ts.Node): boolean => {
    if (n === last || ts.isFunctionLike(n)) return false
    return ts.isReturnStatement(n) || !!ts.forEachChild(n, earlierReturn)
  }
  if (earlierReturn(body)) return
  const result = unwrap(last.expression)
  if (callable(result)) return result
  if (!ts.isIdentifier(result)) return
  for (const statement of body.statements) {
    if (ts.isFunctionDeclaration(statement) && statement.body && statement.name?.text === result.text)
      return statement
    for (const decl of declarations(statement)) {
      if (
        ts.isIdentifier(decl.name) &&
        decl.name.text === result.text &&
        decl.initializer &&
        callable(decl.initializer)
      )
        return decl
    }
  }
}

// Public aliases point to the returned declaration. Unrelated local functions
// (even ones with the same name) stay private to their enclosing function.
export function scriptFactories(tree: ts.SourceFile) {
  const definitions = new Map<string, Factory>()
  const calls = new Map<string, string>()
  const direct = new Set<string>()
  for (const stmt of tree.statements) {
    if (ts.isFunctionDeclaration(stmt) && stmt.body && stmt.name) definitions.set(stmt.name.text, stmt)
    if (
      ts.isExportAssignment(stmt) &&
      ts.isCallExpression(stmt.expression) &&
      ts.isIdentifier(stmt.expression.expression)
    )
      calls.set('default', stmt.expression.expression.text)
    for (const decl of declarations(stmt)) {
      if (!ts.isIdentifier(decl.name) || !decl.initializer) continue
      const value = decl.initializer
      if (ts.isArrowFunction(value) || ts.isFunctionExpression(value)) {
        definitions.set(decl.name.text, value)
        direct.add(decl.name.text)
      } else if (ts.isCallExpression(value) && ts.isIdentifier(value.expression))
        calls.set(decl.name.text, value.expression.text)
    }
  }
  const aliases = new Map<ts.Node, string[]>()
  const results = new Map<string, ts.Node | undefined>()
  for (const [binding, factory] of calls) {
    const fn = definitions.get(factory)
    if (!fn) continue
    if (!results.has(factory)) results.set(factory, returned(fn))
    const target = results.get(factory)
    if (!target) continue
    if (!aliases.has(target)) aliases.set(target, [])
    aliases.get(target)!.push(binding)
    direct.add(binding)
  }
  return { aliases, direct }
}
