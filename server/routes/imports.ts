import type { Context, Hono, MiddlewareHandler } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { config } from '../config'
import {
  importFiles,
  MISSING_FROM,
  optionsFromForm,
  planImport,
  readImportForm,
  type ImportRefusal,
} from '../lib/imports'
import {
  claimPendingImport,
  PENDING_IMPORT_RATE_LIMIT,
  readPendingImport,
  recentPendingImports,
  storePendingImport,
  sweepPendingImports,
} from '../lib/pending-imports'
import { authorizeRequest, clientOf, jsonField, workspaceGuard, requestOrigin, text } from './http'

/*
  Files sent into a quote from outside the app — a script, curl, a mail service — as
  multipart/form-data: every file, whatever its field, and `from` as text. With a key they are
  imported at once, and the send may say how in text fields of their own (`optionsFromForm`); any
  field it doesn't take is refused. Without one they are held (`storePendingImport`) until a
  signed-in browser opens `/import/:id`, which reads them (`GET /api/imports/:id`) and claims them
  with the options chosen there. Anyone can send those, so they are bounded: a body size, a file
  count, a ceiling on all that are held, and a rate per client.
*/

const MAX_FILES = 20
const MAX_BYTES = 30 * 1024 * 1024
/**
 * Keyless sends a minute from one client, counted in Postgres so it holds across replicas and
 * restarts; only those still held count. Generous: a service sending on behalf of many people comes from one address.
 */
const RATE_LIMIT = PENDING_IMPORT_RATE_LIMIT

const TOO_LARGE = { error: 'too_large', message: 'Send files of 30 MB or less in all.' } as const
const NO_IMPORT = {
  error: 'not_found',
  message: 'This import has expired or was already used. Send it again.',
} as const
const IN_PROGRESS = {
  error: 'import_in_progress',
  message: 'This import is still going in. Reload in a moment.',
} as const

const refused = (c: Context, { status, error, message }: ImportRefusal) =>
  c.json({ error, message }, status)

const keylessBodyLimit = bodyLimit({
  // Room for the multipart envelope around the files, refused before any of it is buffered.
  maxSize: MAX_BYTES + 64 * 1024,
  onError: (c) => c.json(TOO_LARGE, 413),
})

/** A keyless send is held to its rate and its size before its body is read; a keyed one is not. */
const keylessLimits: MiddlewareHandler = async (c, next) => {
  if (c.req.header('Authorization') !== undefined) {
    return next()
  }
  if ((await recentPendingImports(clientOf(c))) >= RATE_LIMIT) {
    return c.json(
      { error: 'rate_limited', message: 'Too many imports. Try again in a minute.' },
      429,
    )
  }
  return keylessBodyLimit(c, next)
}

/** Where links go: the configured address, else the one this request came to. */
const baseUrl = (c: Context): string => config.server.appUrl ?? requestOrigin(c)

const formOf = async (c: Context): Promise<FormData | null> => {
  try {
    return await c.req.formData()
  } catch (_error) {
    return null
  }
}

export const registerImports = (app: Hono): void => {
  app.post('/api/imports', keylessLimits, async (c) => {
    const keyed = c.req.header('Authorization') !== undefined
    // A key that is sent must be one: never taken as keyless.
    const auth = keyed
      ? await authorizeRequest(c, {
          error: 'unauthorized',
          message: 'Send the API key as a bearer token.',
        })
      : null
    if (auth instanceof Response) {
      return auth
    }
    const form = readImportForm((await formOf(c)) ?? new FormData())
    if ('status' in form) {
      return refused(c, form)
    }
    // Every file, in the order sent, whatever its field is called.
    const { files } = form
    if (files.length === 0) {
      return c.json({ error: 'no_files', message: 'Attach at least one file.' }, 400)
    }
    const from = text(form.fields.get('from'))

    if (auth) {
      const options = await optionsFromForm(auth.workspace.id, form)
      if ('status' in options) {
        return refused(c, options)
      }
      const plan = await planImport(auth, { from, files, options })
      if ('status' in plan) {
        return refused(c, plan)
      }
      const result = await importFiles(auth, plan, files)
      if ('status' in result) {
        return refused(c, result)
      }
      return c.json({ ...result, url: `${baseUrl(c)}/quotes/${result.quoteId}` }, 201)
    }

    const keyOnly = [
      ...[...form.fields.keys()].filter((name) => name !== 'from'),
      ...(form.tags.length > 0 ? ['tag'] : []),
    ]
    if (keyOnly.length > 0) {
      return c.json(
        { error: 'needs_key', message: `Send a key to use ${keyOnly.join(', ')}.` },
        400,
      )
    }
    if (!from) {
      return refused(c, MISSING_FROM)
    }
    if (files.length > MAX_FILES) {
      return c.json({ error: 'too_many_files', message: `Send ${MAX_FILES} files or fewer.` }, 400)
    }
    const bytes = files.reduce((sum, file) => sum + file.size, 0)
    if (bytes > MAX_BYTES) {
      return c.json(TOO_LARGE, 413)
    }
    await sweepPendingImports()
    const id = await storePendingImport({ client: clientOf(c), from, files })
    if (typeof id !== 'string') {
      return refused(c, id)
    }
    return c.json({ id, url: `${baseUrl(c)}/import/${id}` }, 201)
  })

  /** What the importer shows; or, claimed by this workspace already, the quote it went into. */
  app.get(
    '/api/imports/:id',
    workspaceGuard(async (auth, c) => {
      const found = await readPendingImport(auth, c.req.param('id') ?? '')
      if (found === 'not_found') {
        return c.json(NO_IMPORT, 404)
      }
      if (found === 'in_progress') {
        return c.json(IN_PROGRESS, 409)
      }
      return c.json(found)
    }),
  )

  /** Claim it, with the options (`planImport`) as the JSON body; none, the defaults. */
  app.post(
    '/api/imports/:id/claim',
    workspaceGuard(async (auth, c) => {
      const sent = await c.req.text()
      const result = await claimPendingImport(
        auth,
        c.req.param('id') ?? '',
        sent.trim() === '' ? {} : jsonField(sent),
      )
      if (result === 'not_found') {
        return c.json(NO_IMPORT, 404)
      }
      if (result === 'in_progress') {
        return c.json(IN_PROGRESS, 409)
      }
      if ('status' in result) {
        return refused(c, result)
      }
      return c.json({ ...result, url: `${baseUrl(c)}/quotes/${result.quoteId}` })
    }),
  )
}
