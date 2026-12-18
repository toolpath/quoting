import type { Context, Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import {
  addExplicitToolLibraryVersion,
  createExplicitToolLibrary,
  deleteExplicitToolLibrary,
  isToolLibraryRefusal,
  listExplicitToolLibraries,
  MAX_TOOL_LIBRARY_UPLOAD_BYTES,
  parseFusionLibrary,
  renameExplicitToolLibrary,
  withParseSlot,
  type ExplicitFailure,
  type ParsedToolLibrary,
  type ToolLibraryRefusal,
} from '../lib/explicit-tool-libraries'
import { isRefusal } from '../lib/refusal'
import { body, workspaceGuard, pathId, text } from './http'
import { confirmedProcesses, usedByProcesses } from './profiles'

/** Room for the multipart envelope and the name around a file of the largest size taken. */
const UPLOAD_BODY_LIMIT = MAX_TOOL_LIBRARY_UPLOAD_BYTES + 64 * 1024

const TOO_LARGE = {
  error: 'file_too_large',
  message: `That file is larger than ${MAX_TOOL_LIBRARY_UPLOAD_BYTES / 1_000_000} MB.`,
} as const

const MISSING_FILE = {
  error: 'missing_file',
  message: 'Choose a Fusion tool library (.json) to upload.',
} as const

const MISSING_NAME = { error: 'missing_name', message: 'Give the tool library a name.' } as const

const BUSY = {
  error: 'busy',
  message: 'Other tool libraries are uploading. Try again in a minute.',
} as const

const FAILURES = {
  not_found: [{ error: 'not_found', message: 'No such tool library.' }, 404],
  duplicate_name: [
    { error: 'duplicate_name', message: 'A tool library with that name already exists.' },
    409,
  ],
  library_changed: [
    {
      error: 'library_changed',
      message:
        'Another version of the library was uploaded meanwhile. Reload, and upload it again.',
    },
    409,
  ],
  same_file: [
    {
      error: 'same_file',
      message: 'That file is the same as the library’s latest version.',
    },
    409,
  ],
} as const

const failure = (c: Context, result: ExplicitFailure | 'library_changed' | 'same_file') => {
  const [body, status] = FAILURES[result]
  return c.json(body, status)
}

const refused = (c: Context, refusal: ToolLibraryRefusal) =>
  c.json({ error: refusal.refused, message: refusal.message }, refusal.status)

/** The multipart body's name and file, or nulls for a body that is not multipart. */
const uploadedForm = async (c: Context): Promise<{ name: string | null; file: File | null }> => {
  try {
    const form = await c.req.parseBody()
    return { name: text(form.name), file: form.file instanceof File ? form.file : null }
  } catch (_error) {
    return { name: null, file: null }
  }
}

/**
 * The file uploaded, parsed as a Fusion library in one of the process's parse slots — or why it was
 * refused, as the response: 503 `busy` when no slot came free in time.
 */
const parsedFile = async (
  c: Context,
  file: File | null,
): Promise<{ fileName: string; library: ParsedToolLibrary } | Response> => {
  if (!file || file.size === 0) {
    return c.json(MISSING_FILE, 400)
  }
  if (file.size > MAX_TOOL_LIBRARY_UPLOAD_BYTES) {
    return c.json(TOO_LARGE, 413)
  }
  const library = await withParseSlot(() => parseFusionLibrary(file))
  if (library === 'busy') {
    return c.json(BUSY, 503)
  }
  return isToolLibraryRefusal(library) ? refused(c, library) : { fileName: file.name, library }
}

const limit = bodyLimit({ maxSize: UPLOAD_BODY_LIMIT, onError: (c) => c.json(TOO_LARGE, 413) })

/**
 * A workspace's explicit tool libraries — uploaded Fusion libraries — each route scoped to the
 * workspace that asked: another workspace's id finds nothing, the same as one that never existed.
 * Uploads are `multipart/form-data` (`name` and `file`), refused past the raw size before they are
 * read.
 */
export const registerExplicitToolLibraries = (app: Hono): void => {
  const path = '/api/explicit-tool-libraries'

  app.get(
    path,
    workspaceGuard(async ({ workspace }, c) =>
      c.json({ profiles: await listExplicitToolLibraries(workspace.id) }),
    ),
  )

  app.post(
    path,
    limit,
    workspaceGuard(async ({ workspace }, c) => {
      const { name, file } = await uploadedForm(c)
      if (!name) {
        return c.json(MISSING_NAME, 400)
      }
      const parsed = await parsedFile(c, file)
      if (parsed instanceof Response) {
        return parsed
      }
      const result = await createExplicitToolLibrary(
        workspace.id,
        name,
        parsed.fileName,
        parsed.library,
      )
      return typeof result === 'string' ? failure(c, result) : c.json(result, 201)
    }),
  )

  app.post(
    `${path}/:id/versions`,
    limit,
    workspaceGuard(async ({ workspace }, c) => {
      const { file } = await uploadedForm(c)
      const parsed = await parsedFile(c, file)
      if (parsed instanceof Response) {
        return parsed
      }
      const result = await addExplicitToolLibraryVersion(
        workspace.id,
        pathId(c),
        parsed.fileName,
        parsed.library,
      )
      return typeof result === 'string' ? failure(c, result) : c.json(result, 201)
    }),
  )

  app.patch(
    `${path}/:id`,
    workspaceGuard(async ({ workspace }, c) => {
      const name = text((await body(c)).name)
      if (!name) {
        return c.json(MISSING_NAME, 400)
      }
      const result = await renameExplicitToolLibrary(workspace.id, pathId(c), name)
      return typeof result === 'string' ? failure(c, result) : c.json(result)
    }),
  )

  // Repeated with `{ deleteProcesses: [ids] }` once the processes it would take are confirmed.
  app.delete(
    `${path}/:id`,
    workspaceGuard(async ({ workspace }, c) => {
      const confirmed = confirmedProcesses(await body(c))
      if (isRefusal(confirmed)) {
        return c.json({ error: confirmed.refused, message: confirmed.message }, 400)
      }
      const result = await deleteExplicitToolLibrary(workspace.id, pathId(c), confirmed)
      return result === true
        ? c.body(null, 204)
        : typeof result === 'string'
          ? failure(c, result)
          : usedByProcesses(c, result)
    }),
  )
}
