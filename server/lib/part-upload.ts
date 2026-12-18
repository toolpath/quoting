import { log } from '../log'
import type { ContentfulStatusCode } from 'hono/utils/http-status'
import { isClientError } from './http-status'
import { parsePartInputs } from '../routes/part-inputs'
import type { RequestWorkspace } from './authorize'
import { UploadError, uploadFile, type UploadedFile } from './engine'
import { storePartArtifact } from './part-artifacts'
import { uploadName } from './part-files'
import { fallbackStock, materials } from './profiles'
import { addPart, type NewPart } from './quote-writes'
import { isRefusal } from './refusal'

/**
 * The largest CAD file this app forwards to Toolpath. Generous for a STEP assembly and small
 * enough that a mistaken upload is refused before it is buffered rather than after.
 */
const MAX_UPLOAD_BYTES = 100_000_000

/** What a part upload is sent with besides its file. */
export interface PartUploadFields {
  /** Typed alongside the file; else the filename without its extension. */
  name: string | null
  finish: string | null
  length: number | null
  width: number | null
  height: number | null
  /** What `parsePartInputs` reads: the material, machine, crib, rule sets, stock and estimate profile. */
  inputs: Record<string, unknown>
  /** How many of the file are quoted, its assembly's quantity; by default 1. */
  quantity?: number
}

/** Why a part was not added, as the upload route answers it. */
export interface PartUploadRefusal {
  status: ContentfulStatusCode
  error: string
  message: string
}

/**
 * Prepare a part by uploading its CAD file: `POST /api/quotes/:id/parts`, and each CAD file
 * an import brings.
 *
 * What the part is quoted with — a material, a machine, a tool crib and its DFM rule sets — is
 * checked before the upload, because the upload is what leads to the toolpath calculation: a part
 * uploaded as steel is planned as steel from the first pass, not re-planned later. Its estimate
 * profile is checked here too, where it has one of its own. Refused here,
 * before anything has gone to Toolpath, so nothing is lost.
 *
 * The file goes to Toolpath first — created, uploaded, and its inspection for solid bodies queued —
 * and the row is written only once all three have succeeded, so this app never holds a part whose
 * upload half-happened. The request's own API key is what calls Toolpath, so a customer's parts are
 * created under their own organization there, not under this app's.
 */
export const prepareUploadedPart = async (
  { workspace, apiKey }: RequestWorkspace,
  file: File,
  fields: PartUploadFields,
): Promise<{ part: NewPart; uploaded: UploadedFile } | PartUploadRefusal> => {
  if (file.size === 0) {
    return { status: 400, error: 'missing_file', message: 'Choose a CAD file to upload.' }
  }
  if (file.size > MAX_UPLOAD_BYTES) {
    return {
      status: 413,
      error: 'file_too_large',
      message: `That file is larger than ${MAX_UPLOAD_BYTES / 1_000_000} MB.`,
    }
  }
  const inputs = await parsePartInputs(fields.inputs, workspace.id)
  if (isRefusal(inputs)) {
    return { status: 400, error: inputs.refused, message: inputs.message }
  }
  if (!inputs.machiningStock) {
    const stock = await fallbackStock(workspace.id, inputs.processId)
    if (stock) {
      inputs.stockProfileId = stock.stockProfileId
      inputs.machiningStock = stock.machiningStock
    }
  }
  let uploaded
  try {
    uploaded = await uploadFile(apiKey, file)
  } catch (err) {
    if (err instanceof UploadError) {
      // 4xx from Toolpath is about this request and is repeated; anything else is Toolpath
      // being unavailable, which is a 502 here rather than a failure of the person's doing.
      const status = isClientError(err.status) ? err.status : 502
      return { status, error: 'upload_failed', message: err.message }
    }
    log.error('Part upload to Toolpath failed', {
      errorName: err instanceof Error ? err.name : 'unknown',
    })
    return {
      status: 502,
      error: 'upload_failed',
      message: 'Could not reach Toolpath to upload that file.',
    }
  }

  return {
    part: {
      name: fields.name ?? uploadName(file.name),
      // The material's name; the column is what the parts list shows.
      material: (await materials.find(workspace.id, inputs.materialId))?.name ?? null,
      finish: fields.finish,
      length: fields.length,
      width: fields.width,
      height: fields.height,
      ...inputs,
      sourceFilename: file.name,
      ...(fields.quantity === undefined ? {} : { assemblyQuantity: fields.quantity }),
      ...uploaded,
    },
    uploaded,
  }
}

/** Keep a source copy after the part's transaction commits. */
export const storeUploadedSource = (workspaceId: string, partId: string, file: File): void => {
  // A durable copy of the CAD file itself, which Engine drops after fifteen days along with
  // everything derived from it. Queued rather than awaited: the file is already safely with
  // Toolpath and the upload response should not wait on a second store.
  void file
    .arrayBuffer()
    .then((bytes) =>
      storePartArtifact(
        workspaceId,
        partId,
        'source',
        new Uint8Array(bytes),
        file.type || 'application/octet-stream',
        file.name,
      ),
    )
    .catch((err: unknown) =>
      log.error('Storing source CAD failed', {
        errorName: err instanceof Error ? err.name : 'unknown',
      }),
    )
}

/** Prepare an unmetered upload, then add it to the quote and keep its source. */
export const addUploadedPart = async (
  auth: RequestWorkspace,
  quoteId: string,
  file: File,
  fields: PartUploadFields,
): Promise<({ id: string } & UploadedFile) | PartUploadRefusal> => {
  const prepared = await prepareUploadedPart(auth, file, fields)
  if ('status' in prepared) {
    return prepared
  }
  const part = await addPart(auth.workspace.id, quoteId, prepared.part)
  if (!part) {
    return { status: 404, error: 'not_found', message: 'No such quote.' }
  }
  storeUploadedSource(auth.workspace.id, part.id, file)
  return { id: part.id, ...prepared.uploaded }
}
