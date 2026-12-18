import type { Context, Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import {
  addQuoteFile,
  deleteQuoteFile,
  findWorkspaceQuote,
  listQuoteFiles,
  MAX_QUOTE_FILE_BYTES,
  readQuoteFile,
  setQuoteFilePart,
} from '../lib/quote-files'
import { workspaceGuard, pathId, UUID } from './http'

const NO_QUOTE = { error: 'not_found', message: 'No such quote.' } as const
const NO_FILE = { error: 'not_found', message: 'No such file.' } as const
const NO_LINK = { error: 'not_found', message: 'No such file or part on this quote.' } as const
export const TOO_LARGE = {
  error: 'file_too_large',
  message: 'Choose a file no larger than 10 MB.',
} as const
export const NO_UPLOAD = {
  error: 'invalid_file',
  message: 'Choose a file that is not empty.',
} as const

/** Room for the multipart envelope around a file of the largest size taken, as `pay.ts` allows. */
const BODY_LIMIT = MAX_QUOTE_FILE_BYTES + 64 * 1024

/** A path id other than `:id`, or null when it is not one. */
const pathParam = (c: Context, name: 'fileId' | 'partId'): string | null => {
  const id = c.req.param(name) ?? ''
  return UUID.test(id) ? id : null
}

const uploadedFile = async (c: Context): Promise<File | null> => {
  try {
    const { file } = await c.req.parseBody()
    return file instanceof File ? file : null
  } catch (_error) {
    return null
  }
}

/**
 * The shop's files on a quote. A file is the quote's, so none of these asks which revision, and
 * a locked one does not stop them.
 */
export const registerQuoteFiles = (app: Hono): void => {
  app.get(
    '/api/quotes/:id/files',
    workspaceGuard(async ({ workspace }, c) => {
      const files = await listQuoteFiles(workspace.id, pathId(c))
      return files ? c.json({ files }) : c.json(NO_QUOTE, 404)
    }),
  )

  /** The quote is checked to be the workspace's before any of the body is read. */
  app.post(
    '/api/quotes/:id/files',
    bodyLimit({ maxSize: BODY_LIMIT, onError: (c) => c.json(TOO_LARGE, 413) }),
    workspaceGuard(async ({ workspace }, c) => {
      const quote = await findWorkspaceQuote(workspace.id, pathId(c))
      if (!quote) {
        return c.json(NO_QUOTE, 404)
      }
      const file = await uploadedFile(c)
      if (!file || file.size === 0) {
        return c.json(NO_UPLOAD, 400)
      }
      if (file.size > MAX_QUOTE_FILE_BYTES) {
        return c.json(TOO_LARGE, 413)
      }
      const bytes = new Uint8Array(await file.arrayBuffer())
      return c.json({ file: await addQuoteFile(quote, { filename: file.name, bytes }) }, 201)
    }),
  )

  /**
   * The file as a download, whatever it is. Nothing about how it is served is taken from the
   * file: the browser names it from the list, as a part's CAD file is.
   */
  app.get(
    '/api/quotes/:id/files/:fileId',
    workspaceGuard(async ({ workspace }, c) => {
      const fileId = pathParam(c, 'fileId')
      const read = fileId ? await readQuoteFile(workspace.id, pathId(c), fileId) : null
      if (!read) {
        return c.json(NO_FILE, 404)
      }
      c.header('Content-Type', 'application/octet-stream')
      c.header('Content-Disposition', 'attachment')
      c.header('X-Content-Type-Options', 'nosniff')
      c.header('Cache-Control', 'private, no-store')
      return c.body(new Uint8Array(read.bytes))
    }),
  )

  /** A PDF, PNG or JPEG, by its own bytes, shown as that type. Anything else is a download only. */
  app.get(
    '/api/quotes/:id/files/:fileId/preview',
    workspaceGuard(async ({ workspace }, c) => {
      const fileId = pathParam(c, 'fileId')
      const read = fileId ? await readQuoteFile(workspace.id, pathId(c), fileId) : null
      if (!read) {
        return c.json(NO_FILE, 404)
      }
      if (!read.file.previewType) {
        return c.json(
          { error: 'not_previewable', message: 'This file can only be downloaded.' },
          409,
        )
      }
      c.header('Content-Type', read.file.previewType)
      c.header('Content-Disposition', 'inline')
      c.header('X-Content-Type-Options', 'nosniff')
      c.header('Cache-Control', 'private, no-store')
      return c.body(new Uint8Array(read.bytes))
    }),
  )

  app.delete(
    '/api/quotes/:id/files/:fileId',
    workspaceGuard(async ({ workspace }, c) => {
      const fileId = pathParam(c, 'fileId')
      const deleted = fileId ? await deleteQuoteFile(workspace.id, pathId(c), fileId) : false
      return deleted ? c.body(null, 204) : c.json(NO_FILE, 404)
    }),
  )

  const filePart = (linked: boolean) =>
    workspaceGuard(async ({ workspace }, c) => {
      const fileId = pathParam(c, 'fileId')
      const partId = pathParam(c, 'partId')
      const done =
        fileId && partId
          ? await setQuoteFilePart(workspace.id, pathId(c), fileId, partId, linked)
          : false
      return done ? c.body(null, 204) : c.json(NO_LINK, 404)
    })

  app.put('/api/quotes/:id/files/:fileId/parts/:partId', filePart(true))
  app.delete('/api/quotes/:id/files/:fileId/parts/:partId', filePart(false))
}
