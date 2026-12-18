import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * The quote template system is kept separable from the application: it reads a quote template
 * and a presentation model and knows nothing about the database, pricing or the API. These
 * tests are the sensor for that boundary.
 */

const ROOT = join(import.meta.dirname, '..', '..')
const FOLDER = join(ROOT, 'src', 'quote-templates')

const ALLOWED_PACKAGES = [
  'react',
  'react-dom',
  '@handlebars/parser',
  '@react-pdf/renderer',
  'react-email',
  'pngjs',
  'vitest',
  'node:fs',
  'node:path',
  'node:zlib',
]

/** The files code outside this folder may import; everything else is internal. */
const ENTRIES = ['model', 'editor', 'server']

/** Modules that pull in the PDF/email renderers or Node image encoding. */
const SERVER_ONLY = ['server', 'quote-pdf', 'quote-email', 'sample']

const sourceFiles = (directory: string): Array<string> =>
  readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name)
    if (entry.isDirectory()) {
      return entry.name === 'node_modules' ? [] : sourceFiles(path)
    }
    return /\.tsx?$/.test(entry.name) ? [path] : []
  })

const specifiers = (path: string): Array<string> =>
  [
    ...readFileSync(path, 'utf8').matchAll(
      /(?:from\s+|import\s*\(\s*|vi\.mock\(\s*|^import\s+)['"]([^'"]+)['"]/gm,
    ),
  ].map((match) => match[1]!)

describe('quote template boundary', () => {
  it('imports only its own modules and its rendering packages', () => {
    const outside = sourceFiles(FOLDER).flatMap((path) =>
      specifiers(path)
        .filter((specifier) =>
          specifier.startsWith('.')
            ? !specifier.startsWith('./')
            : !ALLOWED_PACKAGES.includes(specifier),
        )
        .map((specifier) => `${relative(ROOT, path)} → ${specifier}`),
    )
    expect(outside).toEqual([])
  })

  it('is reached from outside only through its entry files', () => {
    const deep = [join(ROOT, 'src'), join(ROOT, 'server')]
      .flatMap(sourceFiles)
      .filter((path) => !path.startsWith(FOLDER) && !/\.test\.tsx?$/.test(path))
      .flatMap((path) =>
        specifiers(path)
          .map((specifier) => /quote-templates\/([a-z-]+)$/.exec(specifier)?.[1])
          .filter((module): module is string => module !== undefined && !ENTRIES.includes(module))
          .map((module) => `${relative(ROOT, path)} → quote-templates/${module}`),
      )
    expect(deep).toEqual([])
  })

  it('keeps the PDF and email renderers out of browser code', () => {
    const browserImports = sourceFiles(join(ROOT, 'src'))
      .filter((path) => !path.startsWith(FOLDER) && !/\.test\.tsx?$/.test(path))
      .flatMap((path) =>
        specifiers(path)
          .filter((specifier) =>
            SERVER_ONLY.some((module) => specifier.endsWith(`quote-templates/${module}`)),
          )
          .map((specifier) => `${relative(ROOT, path)} → ${specifier}`),
      )
    expect(browserImports).toEqual([])
  })

  it('keeps the browser entries free of server-only modules', () => {
    const reachable = (module: string, seen = new Set<string>()): Set<string> => {
      if (seen.has(module)) {
        return seen
      }
      seen.add(module)
      const file = ['.ts', '.tsx']
        .map((extension) => join(FOLDER, `${module}${extension}`))
        .find((path) => sourceFiles(FOLDER).includes(path))
      for (const specifier of file ? specifiers(file) : []) {
        if (specifier.startsWith('./')) {
          reachable(specifier.slice(2), seen)
        }
      }
      return seen
    }
    for (const entry of ['model', 'editor']) {
      expect([...reachable(entry)].filter((module) => SERVER_ONLY.includes(module))).toEqual([])
    }
  })
})
