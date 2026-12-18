import type { Context, Hono } from 'hono'
import { isTagColor, type TagInput } from '../../src/common/tags'
import {
  createTag,
  deleteTag,
  listTags,
  reorderTags,
  setQuoteTag,
  updateTag,
  type TagFailure,
} from '../lib/tags'
import { body, workspaceGuard, pathId, text, UUID } from './http'

const NOT_FOUND = { error: 'not_found', message: 'No such tag.' } as const

/** An absent colour is the plain one. */
const tagInput = (
  input: Record<string, unknown>,
): TagInput | { error: string; message: string } => {
  const name = text(input.name)
  if (!name) {
    return { error: 'missing_name', message: 'Enter a name for the tag.' }
  }
  const color: unknown = input.color ?? 'default'
  if (!isTagColor(color)) {
    return { error: 'invalid_color', message: 'Choose one of the tag colours.' }
  }
  return { name, color }
}

const tagFailure = (c: Context, failure: TagFailure): Response =>
  failure === 'duplicate_name'
    ? c.json({ error: 'duplicate_name', message: 'A tag with that name already exists.' }, 409)
    : c.json(NOT_FOUND, 404)

/** Another workspace's tag or quote is 404, the same as one that does not exist. */
export const registerTags = (app: Hono): void => {
  app.get(
    '/api/tags',
    workspaceGuard(async ({ workspace }, c) => c.json({ tags: await listTags(workspace.id) })),
  )

  app.post(
    '/api/tags',
    workspaceGuard(async ({ workspace }, c) => {
      const input = tagInput(await body(c))
      if ('error' in input) {
        return c.json(input, 400)
      }
      const tag = await createTag(workspace.id, input)
      return typeof tag === 'string' ? tagFailure(c, tag) : c.json(tag, 201)
    }),
  )

  app.put(
    '/api/tags/order',
    workspaceGuard(async ({ workspace }, c) => {
      const { ids } = await body(c)
      if (!Array.isArray(ids) || !ids.every((id) => typeof id === 'string' && UUID.test(id))) {
        return c.json({ error: 'invalid_order', message: 'Send every tag id, in order.' }, 400)
      }
      return (await reorderTags(workspace.id, ids)) === 'saved'
        ? c.json({ saved: true })
        : c.json(
            {
              error: 'tags_changed',
              message: 'The tags have changed since this page loaded. Reload.',
            },
            409,
          )
    }),
  )

  app.put(
    '/api/tags/:id',
    workspaceGuard(async ({ workspace }, c) => {
      const input = tagInput(await body(c))
      if ('error' in input) {
        return c.json(input, 400)
      }
      const saved = await updateTag(workspace.id, pathId(c), input)
      return saved === 'saved' ? c.json({ saved: true }) : tagFailure(c, saved)
    }),
  )

  app.delete(
    '/api/tags/:id',
    workspaceGuard(async ({ workspace }, c) =>
      (await deleteTag(workspace.id, pathId(c)))
        ? c.json({ deleted: true })
        : c.json(NOT_FOUND, 404),
    ),
  )

  const quoteTag = (on: boolean) =>
    workspaceGuard(async ({ workspace }, c) => {
      const tagId = c.req.param('tagId') ?? ''
      const tags = UUID.test(tagId)
        ? await setQuoteTag(workspace.id, pathId(c), tagId, on)
        : 'unknown_tag'
      if (tags === 'not_found') {
        return c.json({ error: 'not_found', message: 'No such quote.' }, 404)
      }
      if (tags === 'unknown_tag') {
        return c.json(NOT_FOUND, 404)
      }
      return c.json({ tags })
    })

  app.put('/api/quotes/:id/tags/:tagId', quoteTag(true))
  app.delete('/api/quotes/:id/tags/:tagId', quoteTag(false))
}
