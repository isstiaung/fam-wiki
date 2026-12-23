import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'

import ts from 'typescript'
import { describe, expect, it } from 'vitest'

/**
 * A 'use client' file is bundled for the browser together with everything it
 * imports for its value. If that reaches `payload`, a `node:` built-in,
 * drizzle or `next/headers`, the production build (`next build --webpack`)
 * fails or ships server code; `next dev` (Turbopack) says nothing. This walks
 * each client file's value imports, through our own modules, and fails on the
 * first server-only one, naming the chain.
 *
 * Fix a failure by moving what the browser needs (a constant, a pure helper)
 * into a module with no server imports, as src/lib/import/limits.ts does, or
 * by importing only the type (`import type`, or `import { type X }`).
 */
const root = path.resolve(__dirname, '../..')
const src = path.join(root, 'src')

/** Packages (or subpaths) that must never reach the browser bundle. */
const SERVER_ONLY = [
  /^node:/,
  /^(fs|path|crypto|child_process|os|stream|zlib|http|https|net|tls|worker_threads|async_hooks)(\/|$)/,
  /^payload$/,
  /^payload\/(?!shared$|i18n(\/|$))/,
  /^@payload-config$/,
  /^@payloadcms\/(db-|storage-|next\/utilities|drizzle)/,
  /^drizzle-orm(\/|$)/,
  /^next\/(headers|server|cache)$/,
  /^server-only$/,
  /^wrangler$/,
  /^@opennextjs\/cloudflare/,
  /^@anthropic-ai\/sdk/,
  /^payload-oauth2$/,
]

const isServerOnly = (specifier: string) => SERVER_ONLY.some((pattern) => pattern.test(specifier))

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name)
    if (statSync(full).isDirectory()) return sourceFiles(full)
    return /\.(ts|tsx)$/.test(name) && !name.endsWith('.d.ts') ? [full] : []
  })
}

const parsed = new Map<string, ts.SourceFile>()
function parse(file: string) {
  let source = parsed.get(file)
  if (!source) {
    source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.ES2022, false)
    parsed.set(file, source)
  }
  return source
}

/** 'use client' / 'use server' at the top of the file. */
function directive(file: string) {
  const first = parse(file).statements[0]
  return first && ts.isExpressionStatement(first) && ts.isStringLiteral(first.expression)
    ? first.expression.text
    : null
}

/** What the file imports for its value: not `import type`, nor imports whose names are all `type`. */
export function valueImports(source: ts.SourceFile): string[] {
  const found: string[] = []
  const visit = (node: ts.Node) => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      const clause = node.importClause
      const named = clause?.namedBindings && ts.isNamedImports(clause.namedBindings) ? clause.namedBindings : null
      const typeOnly =
        clause?.isTypeOnly ||
        (clause && !clause.name && named && named.elements.length > 0 && named.elements.every((e) => e.isTypeOnly))
      if (!typeOnly) found.push(node.moduleSpecifier.text)
    } else if (ts.isExportDeclaration(node) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
      const named = node.exportClause && ts.isNamedExports(node.exportClause) ? node.exportClause : null
      const typeOnly = node.isTypeOnly || (named && named.elements.length > 0 && named.elements.every((e) => e.isTypeOnly))
      if (!typeOnly) found.push(node.moduleSpecifier.text)
    } else if (
      ts.isCallExpression(node) &&
      node.expression.kind === ts.SyntaxKind.ImportKeyword &&
      node.arguments[0] &&
      ts.isStringLiteral(node.arguments[0])
    ) {
      found.push(node.arguments[0].text)
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return found
}

/** One of our own files for a specifier, or null for a package. */
function resolve(specifier: string, from: string): string | null {
  const base = specifier.startsWith('@/')
    ? path.join(src, specifier.slice(2))
    : specifier.startsWith('.')
      ? path.resolve(path.dirname(from), specifier)
      : null
  if (!base) return null
  for (const candidate of [base, `${base}.ts`, `${base}.tsx`, path.join(base, 'index.ts'), path.join(base, 'index.tsx')]) {
    if (existsSync(candidate) && statSync(candidate).isFile()) return candidate
  }
  return null
}

/** The chain from `file` to the first server-only import it reaches, if any. */
function serverChain(file: string, seen = new Set<string>()): string[] | null {
  if (seen.has(file)) return null
  seen.add(file)
  if (!/\.(ts|tsx)$/.test(file)) return null
  for (const specifier of valueImports(parse(file))) {
    if (isServerOnly(specifier)) return [path.relative(root, file), specifier]
    const target = resolve(specifier, file)
    // A 'use server' module is a boundary: the browser gets a stub that calls it.
    if (!target || directive(target) === 'use server') continue
    const chain = serverChain(target, seen)
    if (chain) return [path.relative(root, file), ...chain]
  }
  return null
}

describe('client components', () => {
  const clients = sourceFiles(src).filter((file) => directive(file) === 'use client')

  it('finds the client components', () => {
    expect(clients.length).toBeGreaterThan(10)
  })

  it.each(clients.map((file) => path.relative(root, file)))('%s imports no server code', (file) => {
    const chain = serverChain(path.join(root, file))
    if (chain) {
      throw new Error(
        `${chain.join(' → ')}\nA client component pulls in server code. Move what the browser needs into a ` +
          `module without server imports (see src/lib/import/limits.ts), or import only the type.`,
      )
    }
  })

  it('tells value imports from type-only ones', () => {
    const source = ts.createSourceFile(
      'x.ts',
      `import type { A } from 'a'
       import { type B } from 'b'
       import { type C, d } from 'c'
       import E from 'e'
       import 'f'
       export { g } from 'g'
       export type { H } from 'h'
       const i = await import('i')`,
      ts.ScriptTarget.ES2022,
      false,
    )
    expect(valueImports(source)).toEqual(['c', 'e', 'f', 'g', 'i'])
  })
})
