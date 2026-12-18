import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { DOCS_PLACES } from './docs-links'

/*
  Every place the app links to is a page of the documentation, in its sidebar, and a heading of that
  page with an explicit `{#id}`: a link can't go dead without this failing. The pages are read as
  text, as the site's config is: VitePress itself is not loaded.
*/

const DOCS = join(import.meta.dirname, '..', '..', 'docs')

const SIDEBAR_LINK = /link:\s*'([^']+)'/g
const HEADING_ID = /^#{1,6}\s.*\{#([A-Za-z0-9_-]+)\}\s*$/gm

/** The pages the sidebar lists, as `/page` addresses. */
const sidebar = (): ReadonlySet<string> => {
  const config = readFileSync(join(DOCS, '.vitepress', 'config.ts'), 'utf8')
  const start = config.indexOf('sidebar:')
  const end = config.indexOf('socialLinks:')
  return new Set([...config.slice(start, end).matchAll(SIDEBAR_LINK)].map((match) => match[1]!))
}

/** The explicit heading ids of a page, in order. */
const idsOf = (page: string): ReadonlyArray<string> =>
  [...readFileSync(join(DOCS, `${page}.md`), 'utf8').matchAll(HEADING_ID)].map((match) => match[1]!)

const split = (place: string): { page: string; id: string | null } => {
  const [page = '', id] = place.split('#')
  return { page, id: id ?? null }
}

const PAGES = [...new Set(DOCS_PLACES.map((place) => split(place).page))]

describe('the documentation places the app links to', () => {
  it('lists no place twice', () => {
    expect(DOCS_PLACES.filter((place, at) => DOCS_PLACES.indexOf(place) !== at)).toEqual([])
  })

  it.each(PAGES)('has the page %s, in the sidebar', (page) => {
    expect(existsSync(join(DOCS, `${page}.md`)), `docs/${page}.md`).toBe(true)
    expect(sidebar().has(`/${page}`), `/${page} in docs/.vitepress/config.ts`).toBe(true)
  })

  it.each(DOCS_PLACES.filter((place) => split(place).id !== null))(
    'has a heading with the id of %s',
    (place) => {
      const { page, id } = split(place)
      expect(idsOf(page), `docs/${page}.md`).toContain(id)
    },
  )

  it.each(PAGES)('gives no heading id twice on %s', (page) => {
    const ids = idsOf(page)
    expect(ids.filter((id, at) => ids.indexOf(id) !== at)).toEqual([])
  })
})
