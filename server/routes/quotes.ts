import { FEED_OVERRIDE_MESSAGE, normalizeFeedOverride } from '../../src/estimate/feed-override'
import {
  isProfileLineKey,
  MAX_PROFILE_LINE_ITEMS,
  parseProfileLineItems,
} from '../../src/estimate/profile-line-items'
import type { PartResponse } from '@toolpath/api'
import type { Context, Hono } from 'hono'
import { parsePage, parseSearch } from '../lib/paging'
import { getQuote, listQuotes, workspaceTakesPayment } from '../lib/quotes'
import {
  createCustomer,
  deleteCustomer,
  createQuote,
  createRevision,
  deleteQuote,
  setQuoteCustomer,
  setQuoteDueDate,
  setQuoteExpiry,
  setQuoteReference,
  listCustomers,
  setQuoteStage,
  type QuoteStage,
  updateCustomer,
  updateQuoteDocument,
  updateQuoteEstimateProfile,
  updateQuoteLineItems,
  updateQuotePayBy,
  type RevisionWrite,
} from '../lib/quote-writes'
import {
  deletePart,
  getPartEstimate,
  renamePart,
  setRowColor,
  storedDirectionColors,
  estimateWithoutTimes,
  savePartEstimate,
} from '../lib/part-estimates'
import { findWorkspacePart } from '../lib/workspace-records'
import { captureDimensions, modelAsked } from '../lib/part-measurements'
import { contactName, displayName, hasName } from '../../src/common/customer-name'
import { isColor, isDirection, isRow } from '../../src/common/direction-colors'
import { getPartMesh, getPartReport, getPartThumbnail, UploadError } from '../lib/engine'
import { estimateProfiles } from '../lib/profiles'
import { jsonBytes, readPartArtifact, storePartArtifact } from '../lib/part-artifacts'
import { durableArtifactUrl } from '../lib/artifact-urls'
import { capturePartMeshes, meshChanged } from '../lib/capture-meshes'
import { createPaymentLink, expireQuoteSessions, paymentUrl } from '../lib/payments'
import { findWorkspaceQuote } from '../lib/quote-files'
import { markQuoteWon } from '../lib/quote-won'
import { parsePaySelection } from '../../src/pay/pay-order'
import { leavesAWayToOrder, parsePayBy } from '../../src/quotes/pay-by'
import { readPartSource } from '../lib/part-source'
import { isObject } from '../../src/common/is-record'
import { isClientError, isContentfulStatus } from '../lib/http-status'
import {
  body,
  bodyId,
  customerFrom,
  date,
  duplicateReference,
  jsonField,
  number,
  workspaceGuard,
  partFailure,
  stageRefusal,
  pathId,
  quoteCustomerFrom,
  text,
  UUID,
} from './http'
import { addUploadedPart } from '../lib/part-upload'
import { paymentLinkRefusal } from './payment-link-refusal'
import { isListStatus } from '../../src/quotes/quote-filters'
import { failure, log } from '../log'

/**
 * How many extra charges one quote may carry.
 *
 * Not a business rule — no shop has fifty separate freight lines — but the list is written from
 * the browser into a `jsonb` column that is read back on every view of the quote, and a bound is
 * what keeps a loop with a bug in it from turning one revision into a document nobody can open.
 */
const MAX_LINE_ITEMS = 50

/**
 * The quoting API: a workspace's quotes, their parts, and the estimates priced against them.
 *
 * Every route resolves the workspace first and scopes its query to it, so there is no
 * request that can name a quote without also naming who is asking for it. A missing or unknown
 * key is 401 and a quote belonging to someone else is 404 — the same answer as one that does not
 * exist, which is what keeps ids from being a way to learn what other organizations have.
 */
/**
 * A year, which is what `immutable` means in practice.
 *
 * The picture cannot change for a given part id, so the only reason to re-fetch is a cache being
 * evicted. Naming it here rather than inlining the number keeps the route's header readable.
 */
const THUMBNAIL_TTL_SECONDS = 60 * 60 * 24 * 365

/** Money as it is stored: to the cent, and never negative — there is no charge that pays out. */
const price = (value: unknown): number => Math.round(Math.max(0, number(value) ?? 0) * 100) / 100

/**
 * One extra charge, as this app stores one.
 *
 * The id comes from the browser so that the row a person is editing and the row that is written
 * are the same row; one that did not arrive is a charge this server has never seen, and naming it
 * here is what saves it rather than dropping it.
 */
const lineItem = (value: unknown) => {
  const row = isObject(value) ? value : {}
  return {
    id: text(row.id) ?? crypto.randomUUID(),
    // A charge with no name prints as an empty row on a document somebody sends to a customer.
    name: text(row.name) ?? 'New item',
    quantity: Math.max(0, number(row.quantity) ?? 1),
    unitPrice: price(row.unitPrice),
  }
}

/**
 * The answer to a write that named the revision it meant.
 *
 * `superseded` is a 409 rather than a 404: the quote is there and this caller may have it, but the
 * version they were editing has been closed since the page was loaded, and the honest thing is to
 * say so rather than to quietly write their change onto a revision they have not seen.
 */
/** An ordered revision is the record of what the customer paid for or ordered, and is read-only. */
const revisionOrdered = (c: Context): Response =>
  c.json(
    {
      error: 'revision_ordered',
      message: 'The customer has ordered this revision. Create a new revision to change it.',
    },
    409,
  )

const sentDefaultLineItems = (c: Context): Response =>
  c.json(
    {
      error: 'sent_default_line_items',
      message: 'Create a revision to change default line items on a sent quote.',
    },
    409,
  )

const unknownEstimateProfile = (c: Context): Response =>
  c.json(
    { error: 'unknown_estimate_profile', message: 'That estimate profile no longer exists.' },
    400,
  )

const revisionWrite = (
  c: Context,
  result: RevisionWrite,
  ok: Record<string, unknown>,
): Response => {
  if (result === 'saved') {
    return c.json(ok)
  }
  if (result === 'ordered') {
    return revisionOrdered(c)
  }
  return result === 'superseded'
    ? c.json(
        {
          error: 'superseded_revision',
          message: 'This quote has a newer revision. Reload to see it.',
        },
        409,
      )
    : c.json({ error: 'not_found', message: 'No such quote.' }, 404)
}

/**
 * Point a stored report's mesh and thumbnail URLs at this app's durable copies, where it holds them.
 *
 * The viewer fetches these URLs directly, so once Engine has expired the presigned links a stored
 * report still carries, they have to be replaced with ones that work — the app's own copies. A kind
 * this app has not stored is left as Engine wrote it, which within the fifteen days is still live.
 * Not for a report fresh from Engine: its links are live, and a copy may be of an older mesh.
 */
const withDurableUrls = async (
  partId: string,
  report: Record<string, unknown>,
): Promise<Record<string, unknown>> => {
  const [glb, stl, thumbnail] = await Promise.all([
    durableArtifactUrl(partId, 'glb'),
    durableArtifactUrl(partId, 'stl'),
    durableArtifactUrl(partId, 'thumbnail'),
  ])
  return {
    ...report,
    ...(glb ? { meshGlbUrl: glb } : {}),
    ...(stl ? { meshStlUrl: stl } : {}),
    ...(thumbnail ? { thumbnailUrl: thumbnail } : {}),
  }
}

export const registerQuotes = (app: Hono): void => {
  app.get(
    '/api/quotes',
    workspaceGuard(async ({ workspace }, c) => {
      const page = parsePage(c.req.query('page') ?? null)
      // A tag or customer that is not an id, or a status that is not one, is dropped, not refused.
      const status = c.req.query('status')
      return c.json(
        await listQuotes(workspace.id, page, {
          search: parseSearch(c.req.query('q') ?? null),
          // Bounded, as a query string is not: far more than any workspace has tags.
          tagIds: [...new Set(c.req.queries('tag') ?? [])]
            .filter((id) => UUID.test(id))
            .slice(0, 100),
          status: isListStatus(status) ? status : null,
          customerId: bodyId(c.req.query('customer')),
          createdFrom: date(c.req.query('createdFrom')),
          createdTo: date(c.req.query('createdTo')),
        }),
      )
    }),
  )

  /**
   * Open a quote for a customer — one already on file, or one created here with it.
   *
   * The reference is optional and never generated. A shop numbers its own work; a number invented
   * by this app would look like theirs and mean nothing.
   */
  app.post(
    '/api/quotes',
    workspaceGuard(async ({ workspace }, c) => {
      const input = await body(c)
      const customer = quoteCustomerFrom(input)
      if (!customer) {
        return c.json(
          { error: 'missing_customer', message: 'Choose a customer or enter a new one.' },
          400,
        )
      }
      // One of the workspace's own, if named; a stale id is refused rather than priced at another.
      const estimateProfileId = bodyId(input.estimateProfileId)
      const quote = await createQuote(workspace.id, {
        ...customer,
        reference: text(input.reference),
        dueAt: date(input.dueAt),
        estimateProfileId,
      })
      if (quote === 'no_customer') {
        return c.json({ error: 'missing_customer', message: 'No such customer.' }, 400)
      }
      if (quote === 'unknown_estimate_profile') {
        return unknownEstimateProfile(c)
      }
      if (quote === 'duplicate_reference') {
        return c.json(duplicateReference(text(input.reference)), 409)
      }
      return c.json({ id: quote.id, reference: quote.reference }, 201)
    }),
  )

  /** Every customer this workspace has. What the quote form's picker lists. */
  app.get(
    '/api/customers',
    workspaceGuard(async ({ workspace }, c) => {
      const customers = await listCustomers(workspace.id)
      return c.json({
        customers: customers.map((customer) => ({
          id: customer.id,
          firstName: customer.firstName,
          lastName: customer.lastName,
          companyName: customer.companyName,
          name: displayName(customer),
          contact: contactName(customer),
          email: customer.email,
          phone: customer.phone,
          address: customer.address,
        })),
      })
    }),
  )

  /**
   * A customer needs *a* name, not any particular one of the three: a company on its own is a
   * customer, and so is a person with no company. Only having none of them is refused, because
   * such a customer could not be told from any other.
   */
  const NAME_REQUIRED = {
    error: 'missing_name',
    message: 'Enter a company name, or a first and last name.',
  } as const

  app.post(
    '/api/customers',
    workspaceGuard(async ({ workspace }, c) => {
      const fields = customerFrom(await body(c))
      if (!hasName(fields)) {
        return c.json(NAME_REQUIRED, 400)
      }
      const customer = await createCustomer(workspace.id, fields)
      return c.json({ id: customer.id }, 201)
    }),
  )

  app.put(
    '/api/customers/:id',
    workspaceGuard(async ({ workspace }, c) => {
      const fields = customerFrom(await body(c))
      if (!hasName(fields)) {
        return c.json(NAME_REQUIRED, 400)
      }
      const saved = await updateCustomer(workspace.id, pathId(c), fields)
      return saved
        ? c.json({ saved: true })
        : c.json({ error: 'not_found', message: 'No such customer.' }, 404)
    }),
  )

  app.delete(
    '/api/customers/:id',
    workspaceGuard(async ({ workspace }, c) => {
      const { outcome, quoteCount } = await deleteCustomer(workspace.id, pathId(c))
      if (outcome === 'not_found') {
        return c.json({ error: 'not_found', message: 'No such customer.' }, 404)
      }
      if (outcome === 'in_use') {
        return c.json(
          {
            error: 'customer_in_use',
            message:
              quoteCount === 1
                ? 'A quote is addressed to this customer. Delete it first.'
                : `${quoteCount} quotes are addressed to this customer. Delete them first.`,
          },
          409,
        )
      }
      return c.json({ deleted: true })
    }),
  )

  app.get(
    '/api/quotes/:id',
    workspaceGuard(async ({ workspace, apiKey }, c) => {
      // Absent means the open revision, which is what opening a quote should land on. A number
      // that names no revision falls back there too rather than 404ing the whole quote.
      const revision = number(c.req.query('revision') ?? null)
      const quote = await getQuote(workspace.id, pathId(c), revision, apiKey)
      return quote ? c.json(quote) : c.json({ error: 'not_found', message: 'No such quote.' }, 404)
    }),
  )

  /**
   * Revise a quote: lock what is there and open a copy of it as the next revision.
   *
   * The copy and the lock happen together, and the schema refuses a second open revision, so two
   * people revising at once cannot fork the quote — one of them gets the new revision and the
   * other is told there is no open revision left to revise.
   */
  app.post(
    '/api/quotes/:id/revisions',
    workspaceGuard(async ({ workspace }, c) => {
      const revision = await createRevision(workspace.id, pathId(c))
      if (typeof revision === 'string') {
        return c.json({ error: 'not_found', message: 'No such quote.' }, 404)
      }
      // The revision before this one is superseded; a payment form still open on it must close.
      await expireQuoteSessions(pathId(c))
      return c.json({ id: revision.id, number: revision.number }, 201)
    }),
  )

  /**
   * Add a part by uploading its CAD file (`addUploadedPart`).
   *
   * `multipart/form-data`, because a file is what this takes. The part waits on the file's
   * inspection (`inspecting`); the quote's stream follows it, and makes the file's parts once it is
   * read (`reconcile`). The crib and the rule sets arrive as JSON, the structured fields in a
   * multipart body; rule sets that are not JSON are refused as malformed.
   */
  app.post(
    '/api/quotes/:id/parts',
    workspaceGuard(async (auth, c) => {
      let form: FormData
      try {
        form = await c.req.formData()
      } catch (_error) {
        return c.json({ error: 'invalid_upload', message: 'Choose a CAD file to upload.' }, 400)
      }
      const file = form.get('file')
      if (!(file instanceof File)) {
        return c.json({ error: 'missing_file', message: 'Choose a CAD file to upload.' }, 400)
      }
      const part = await addUploadedPart(auth, pathId(c), file, {
        name: text(form.get('name')),
        finish: text(form.get('finish')),
        length: number(form.get('length')),
        width: number(form.get('width')),
        height: number(form.get('height')),
        inputs: {
          materialId: form.get('materialId'),
          machineProfileId: form.get('machineProfileId'),
          estimateProfileId: form.get('estimateProfileId'),
          processId: form.get('processId'),
          toolCrib: jsonField(form.get('toolCrib')),
          ...(form.has('dfmRuleSetIds')
            ? { dfmRuleSetIds: jsonField(form.get('dfmRuleSetIds')) }
            : {}),
          ...(form.has('stockProfileId') ? { stockProfileId: form.get('stockProfileId') } : {}),
          ...(form.has('stock') ? { stock: jsonField(form.get('stock')) } : {}),
        },
      })
      return 'status' in part
        ? c.json({ error: part.error, message: part.message }, part.status)
        : c.json(part, 201)
    }),
  )

  /**
   * A part write refused, phrased for what was actually wrong. `not_found` is a part that is not
   * this workspace's; `locked` is a superseded revision, which is read-only and plainly exists.
   */
  const estimateFailure = (
    c: Context,
    failure: 'not_found' | 'locked' | 'not_in_plan' | 'not_in_estimate',
  ) =>
    failure === 'not_in_plan' || failure === 'not_in_estimate'
      ? stageRefusal(c, failure)
      : partFailure(c, failure)

  /** Rename a part. Blank names are refused: a nameless line item is worse than a filename. */
  app.patch(
    '/api/parts/:id',
    workspaceGuard(async ({ workspace }, c) => {
      const name = text((await body(c)).name)
      if (!name) {
        return c.json({ error: 'missing_name', message: 'Give the part a name.' }, 400)
      }
      const result = await renamePart(workspace.id, pathId(c), name)
      return result === true ? c.json({ name }) : estimateFailure(c, result)
    }),
  )

  /**
   * Pick the colour one of a part's setup or frame rows is drawn in (`{ row, color }`: a setup's
   * id, or a frame's), or with `color: null` give it back its own. Saved at once: the plan is
   * untouched.
   */
  app.put(
    '/api/parts/:id/row-color',
    workspaceGuard(async ({ workspace }, c) => {
      const sent = await body(c)
      const from: unknown = sent.from
      if (
        !isRow(sent.row) ||
        (sent.color !== null && !isColor(sent.color)) ||
        (from !== undefined && !isRow(from))
      ) {
        return c.json(
          { error: 'invalid_color', message: 'A colour is a row and a colour, or none.' },
          400,
        )
      }
      const result = await setRowColor(
        workspace.id,
        pathId(c),
        sent.row,
        sent.color ?? null,
        isRow(from) ? from : undefined,
      )
      return Array.isArray(result) ? c.json({ rowColors: result }) : estimateFailure(c, result)
    }),
  )

  /**
   * A direction's colour, as tabs of the previous release still pick it (`{ direction, color }`):
   * taken, so they say nothing failed, and saved nowhere — answering the part's stored direction
   * colours as that release read the answer. Checked as that release's write was: the workspace's
   * part, on an open revision. Removed with `parts.directionColors` by the contract release.
   */
  app.put(
    '/api/parts/:id/direction-color',
    workspaceGuard(async ({ workspace }, c) => {
      const sent = await body(c)
      if (!isDirection(sent.direction) || (sent.color !== null && !isColor(sent.color))) {
        return c.json(
          { error: 'invalid_color', message: 'A colour is a direction and a colour, or none.' },
          400,
        )
      }
      const result = await storedDirectionColors(workspace.id, pathId(c))
      return Array.isArray(result)
        ? c.json({ directionColors: result })
        : estimateFailure(c, result)
    }),
  )

  /**
   * Remove a part from its quote, `{ unsend }`. The quote's status follows from the parts that are
   * left. 409 `only_unmade_left` where only parts counted 0 would be left in its assembly. On a
   * sent quote this needs `{ unsend: true }` (409 `would_unsend`).
   */
  app.delete(
    '/api/parts/:id',
    workspaceGuard(async ({ workspace, apiKey }, c) => {
      const result = await deletePart(
        workspace.id,
        apiKey,
        pathId(c),
        (await body(c)).unsend === true,
      )
      if (result === 'would_unsend') {
        return c.json(
          {
            error: 'would_unsend',
            message:
              'This quote was sent. Deleting a part changes the offer, so it will be unsent.',
          },
          409,
        )
      }
      if (typeof result === 'object') {
        return c.json(result, 409)
      }
      return result === true ? c.body(null, 204) : estimateFailure(c, result)
    }),
  )

  /**
   * The part's rendered thumbnail.
   *
   * Proxied for the same reason the report is — the API key is the credential, and the Engine
   * API's CORS is per-key — but cached quite differently. A report is read once when a part page
   * opens; a thumbnail is read by every row of every list, so it is answered with a long-lived
   * `Cache-Control` and served from the browser's own cache after the first time.
   *
   * `immutable` because the picture is of a particular uploaded part, and a part's geometry is
   * what it is: re-analysing it produces a new report, not a different shape. A part replaced by
   * a new upload is a new `enginePartId`, so it is a different URL.
   *
   * `private`, because it is one organization's part and no shared cache should hold it.
   */
  app.get(
    '/api/parts/:id/thumbnail',
    workspaceGuard(async ({ workspace, apiKey }, c) => {
      const part = await findWorkspacePart(workspace.id, pathId(c))
      if (!part?.enginePartId) {
        return c.json({ error: 'not_found', message: 'No such part.' }, 404)
      }
      const cacheControl = `private, max-age=${THUMBNAIL_TTL_SECONDS}, immutable`
      // Our own copy first: a part's picture is what it is, so a stored one is as good as a fresh
      // fetch and stays good past the fifteen days Engine keeps the render. On a hit there is also
      // nothing left to measure — a stored thumbnail means the part was seen before.
      const stored = await readPartArtifact(part.id, 'thumbnail')
      if (stored) {
        return c.body(stored.body, 200, {
          'content-type': stored.contentType,
          'cache-control': cacheControl,
        })
      }
      try {
        const thumbnail = await getPartThumbnail(apiKey, part.enginePartId)
        if (!thumbnail) {
          return c.json({ error: 'not_analyzed', message: 'This part has no thumbnail yet.' }, 404)
        }
        // Keep a durable copy so the next read comes from us, and this part outlives Engine's window.
        void storePartArtifact(
          workspace.id,
          part.id,
          'thumbnail',
          new Uint8Array(thumbnail.body),
          thumbnail.contentType,
        ).catch((err: unknown) =>
          log.error('Storing the thumbnail artifact failed', { partId: part.id, ...failure(err) }),
        )
        /*
          A part with a picture has a mesh, and a part with a mesh has a size. The render and the
          display mesh come out of the same tessellation, so a thumbnail arriving is proof that
          there is something to measure — which makes this the one trigger that fires for every
          part in a list rather than only for the part somebody opened.

          Queued, not performed here: the row is waiting on these bytes to draw a picture.
        */
        captureDimensions(part, apiKey)
        return c.body(thumbnail.body, 200, {
          'content-type': thumbnail.contentType,
          'cache-control': cacheControl,
        })
      } catch (err) {
        const status = err instanceof UploadError ? err.status : 502
        return c.json(
          {
            error: 'thumbnail_unavailable',
            message: err instanceof Error ? err.message : 'Could not read the thumbnail.',
          },
          isClientError(status) ? status : 502,
        )
      }
    }),
  )

  /**
   * The part's uploaded CAD file, on any revision. Customer CAD: workspace-scoped, never cached,
   * and sent as bytes because the stored type came from the uploader's browser.
   */
  app.get(
    '/api/parts/:id/source',
    workspaceGuard(async ({ workspace }, c) => {
      const source = await readPartSource(workspace.id, pathId(c))
      if (source === 'not_found') {
        return c.json({ error: 'not_found', message: 'No such part.' }, 404)
      }
      if (source === 'no_copy') {
        return c.json(
          { error: 'no_source', message: 'No copy of this part’s CAD file is stored.' },
          404,
        )
      }
      c.header('Content-Type', 'application/octet-stream')
      c.header('Content-Disposition', 'attachment')
      c.header('X-Content-Type-Options', 'nosniff')
      c.header('Cache-Control', 'private, no-store')
      return c.body(source)
    }),
  )

  /**
   * Where to fetch the part's display mesh.
   *
   * The shape alone, without the analysis. Tessellation finishes long before planning does, so
   * this is what lets the viewer draw a part somebody opened seconds after uploading it — the
   * model is there to look at while its machining times are still being worked out.
   *
   * Answers a URL rather than the bytes — a GLB is megabytes, and object storage serves it better
   * than this app can. Engine's live one while Engine has the mesh, since a copy may be of a mesh
   * Engine has since replaced (`meshChanged`), with a copy stored in the background for later; our
   * own durable copy's once Engine no longer has it or can't be reached, so a part outlives the
   * fifteen days Engine keeps the mesh.
   */
  app.get(
    '/api/parts/:id/mesh',
    workspaceGuard(async ({ workspace, apiKey }, c) => {
      const part = await findWorkspacePart(workspace.id, pathId(c))
      if (!part) {
        return c.json({ error: 'not_found', message: 'No such part.' }, 404)
      }
      if (!part.enginePartId) {
        return c.json({ error: 'no_model', message: 'This part has no CAD file.' }, 404)
      }
      if (!modelAsked(part)) {
        return c.json({ error: 'not_meshed', message: 'This part has no display mesh yet.' }, 404)
      }
      let refused: unknown = null
      try {
        const mesh = await getPartMesh(apiKey, part.enginePartId)
        if (mesh) {
          /*
            A mesh to draw is a mesh to measure, and this is the first moment either is possible —
            long before the machining times land. Queued rather than performed here: the browser is
            waiting on this response to draw the part, and the size is small print under its name.
          */
          captureDimensions(part, apiKey)
          // Store a durable copy so the part outlives Engine's window.
          void capturePartMeshes(workspace.id, part, apiKey, mesh).catch((err: unknown) =>
            log.error('Capturing the display mesh failed', { partId: part.id, ...failure(err) }),
          )
          return c.json({ meshGlbUrl: mesh.meshGlbUrl })
        }
      } catch (err) {
        refused = err
      }
      // Engine has no mesh, or couldn't be reached: our stored copy, where we hold one.
      const durable = await durableArtifactUrl(part.id, 'glb')
      if (durable) {
        captureDimensions(part, apiKey)
        return c.json({ meshGlbUrl: durable })
      }
      if (refused === null) {
        return c.json({ error: 'not_meshed', message: 'This part has no display mesh yet.' }, 404)
      }
      const status = refused instanceof UploadError ? refused.status : 502
      return c.json(
        { error: 'mesh_unavailable', message: 'Could not read this part’s mesh.' },
        isContentfulStatus(status) ? status : 502,
      )
    }),
  )

  /**
   * The part's analysis report, for the viewer.
   *
   * Proxied rather than fetched from the browser: the API key is the credential and the Engine
   * API's CORS is per-key, so a browser calling it directly would need every deployment's origin
   * registered against every customer's key. The mesh URLs inside are presigned and short-lived —
   * the browser does fetch *those* directly, which is the point of a claim check.
   *
   * The report JSON is stored as it passes through, and served from that store when Engine no
   * longer has it — the metadata (features, regions, timings) then outlives Engine's fifteen days.
   * A stored report's mesh and thumbnail URLs are rewritten to this app's durable copies wherever
   * it holds them, so the viewer keeps working once Engine's own presigned links have expired.
   */
  app.get(
    '/api/parts/:id/report',
    workspaceGuard(async ({ workspace, apiKey }, c) => {
      const part = await findWorkspacePart(workspace.id, pathId(c))
      if (!part) {
        return c.json({ error: 'not_found', message: 'No such part.' }, 404)
      }
      if (!part.enginePartId) {
        return c.json({ error: 'no_model', message: 'This part has no CAD file.' }, 404)
      }
      if (!modelAsked(part)) {
        return c.json(
          { error: 'not_analyzed', message: 'This part has not finished analysis yet.' },
          404,
        )
      }
      // Our stored copy, parsed, for a report Engine no longer has or cannot be reached for.
      const stored = async (): Promise<Record<string, unknown> | null> => {
        const artifact = await readPartArtifact(part.id, 'report')
        if (!artifact) {
          return null
        }
        try {
          const parsed: unknown = JSON.parse(new TextDecoder().decode(artifact.body))
          return isObject(parsed) ? parsed : null
        } catch (_error) {
          return null
        }
      }
      const respond = async (report: Record<string, unknown>) =>
        c.json(await withDurableUrls(part.id, report))
      /*
        Store the report and the meshes it names, so a later read can rewrite to durable copies.
        A report naming another mesh than the stored one's replaces the copies, and is stored only
        once they are: else the next read, finding the new report stored, would keep the old mesh.
      */
      const keep = async (report: PartResponse) => {
        const replace = meshChanged(await stored(), report)
        const held = await capturePartMeshes(workspace.id, part, apiKey, report, replace).catch(
          (err: unknown) => {
            log.error('Capturing the report meshes failed', { partId: part.id, ...failure(err) })
            return false
          },
        )
        if (held || !replace) {
          await storePartArtifact(
            workspace.id,
            part.id,
            'report',
            jsonBytes(report),
            'application/json',
          )
        }
      }
      try {
        const report = await getPartReport(apiKey, part.enginePartId)
        if (report) {
          void keep(report).catch((err: unknown) =>
            log.error('Storing the report artifact failed', { partId: part.id, ...failure(err) }),
          )
          // Engine's own links: live, and of the mesh this report describes.
          return c.json(report)
        }
        const fallback = await stored()
        return fallback
          ? await respond(fallback)
          : c.json(
              { error: 'not_analyzed', message: 'This part has not finished analysis yet.' },
              404,
            )
      } catch (err) {
        const fallback = await stored()
        if (fallback) {
          return respond(fallback)
        }
        const status = err instanceof UploadError ? err.status : 502
        return c.json(
          {
            error: 'report_unavailable',
            message: err instanceof Error ? err.message : 'Could not read the part.',
            // Named separately from the message so the browser can wait it out rather than print
            // it. Toolpath's own wording — "Retry in 7 seconds" — is a number that stops being
            // true the moment it is rendered.
            retryAfter: err instanceof UploadError ? err.retryAfter : null,
          },
          isClientError(status) ? status : 502,
        )
      }
    }),
  )

  /**
   * A part's estimate: the edits, and a cached copy of the analysis they were made against.
   *
   * The three failure shapes are kept apart because they ask for different things. `not_found` is
   * a part that is not this workspace's. `locked` is a superseded revision, which is read-only.
   * `analysis_unavailable` is Toolpath saying the times are not ready — it carries the step and
   * the job's state, so the page can wait rather than only complain.
   */
  app.get(
    '/api/parts/:id/estimate',
    workspaceGuard(async ({ workspace, apiKey }, c) => {
      const estimate = await getPartEstimate(workspace.id, pathId(c), apiKey)
      return typeof estimate === 'string' ? estimateFailure(c, estimate) : c.json(estimate)
    }),
  )

  /**
   * Save a part's estimate edits, or (`estimateProfileId`) the estimate profile it is priced at in
   * place of its quote's: one of the workspace's, or null to follow the quote's again.
   */
  app.put(
    '/api/parts/:id/estimate',
    workspaceGuard(async ({ workspace }, c) => {
      const input = await body(c)
      const given = input.estimateProfileId
      const estimateProfileId = bodyId(given)
      if (
        given != null &&
        (!estimateProfileId || !(await estimateProfiles.find(workspace.id, estimateProfileId)))
      ) {
        return c.json(
          { error: 'missing_estimate_profile', message: 'Choose an estimate profile.' },
          400,
        )
      }
      const feedOverride = normalizeFeedOverride(number(input.feedOverride))
      if (input.feedOverride != null && feedOverride === null) {
        return c.json({ error: 'invalid_feed_override', message: FEED_OVERRIDE_MESSAGE }, 400)
      }
      const saved = await savePartEstimate(workspace.id, pathId(c), {
        ...(input.feedOverride === undefined ? {} : { feedOverride }),
        ...(given !== undefined ? { estimateProfileId } : {}),
        // Each field is optional and replaced wholesale: the browser holds the whole edit
        // document, so a reset line arrives as a missing key rather than as an instruction.
        ...(isObject(input.patches) ? { patches: input.patches } : {}),
        ...(Array.isArray(input.userLines) ? { userLines: input.userLines } : {}),
      })
      if (saved === 'sent_default_line_items') {
        return sentDefaultLineItems(c)
      }
      return typeof saved === 'string' ? estimateFailure(c, saved) : c.json(saved)
    }),
  )

  /**
   * Price a part stuck planning without its machining times (`{ source: 'blank' | 'previous',
   * unsend }`): blank, or from the last times it had. Times that arrive later are not saved. On a sent
   * quote this needs `{ unsend: true }` (409 `would_unsend`). Answers the part's estimate.
   */
  app.post(
    '/api/parts/:id/estimate-without-plan',
    workspaceGuard(async ({ workspace }, c) => {
      const input = await body(c)
      const source = input.source === 'previous' ? 'previous' : 'blank'
      const result = await estimateWithoutTimes(
        workspace.id,
        pathId(c),
        source,
        input.unsend === true,
      )
      switch (result) {
        case 'not_found':
        case 'locked':
          return partFailure(c, result)
        case 'not_stuck':
          return c.json(
            {
              error: 'not_stuck',
              message: 'This part is no longer waiting on its machining times.',
            },
            409,
          )
        case 'no_previous':
          return c.json(
            { error: 'no_previous', message: 'This part has no earlier estimate to use.' },
            409,
          )
        case 'would_unsend':
          return c.json(
            {
              error: 'would_unsend',
              message:
                'Estimating this part changes what this sent quote offers, so it would be unsent.',
            },
            409,
          )
        default:
          break
      }
      return c.json(result)
    }),
  )

  /**
   * How the customer may order from this quote's link, `{ payBy: { card, purchaseOrder } }`.
   * Refused 400 `invalid_pay_by` where neither is allowed, or where card alone is asked of a
   * business that cannot take payment: the link's page would offer nothing.
   */
  app.put(
    '/api/quotes/:id/pay-by',
    workspaceGuard(async ({ workspace }, c) => {
      const input = await body(c)
      const payBy = parsePayBy(input.payBy)
      if (!payBy || !leavesAWayToOrder(payBy, await workspaceTakesPayment(workspace.id))) {
        return c.json(
          {
            error: 'invalid_pay_by',
            message: 'The customer needs one way to order: by card or by purchase order.',
          },
          400,
        )
      }
      const result = await updateQuotePayBy(workspace.id, pathId(c), payBy, text(input.revisionId))
      return revisionWrite(c, result, { payBy })
    }),
  )

  /** The customer note — what the quote document says beyond its line items. */
  app.put(
    '/api/quotes/:id/document',
    workspaceGuard(async ({ workspace }, c) => {
      const input = await body(c)
      const result = await updateQuoteDocument(
        workspace.id,
        pathId(c),
        { customerNote: text(input.customerNote) },
        text(input.revisionId),
      )
      return revisionWrite(c, result, { saved: true })
    }),
  )

  /**
   * How this quote presents its prices.
   *
   * Validated rather than stored as sent: the quantities drive a table of money, so a stray
   * string or a negative discount is worth refusing here instead of rendering as `$NaN`.
   */
  /**
   * The charges this quote carries beyond its parts — shipping, fees, a one-off tooling charge.
   *
   * The whole list on every write, because that is how it is edited: adding a row, renaming one
   * and deleting one are the same request, and there is no order-of-arrival in which two of them
   * leave the quote saying something neither person asked for.
   *
   * Each row is rebuilt from the fields this app knows rather than stored as it arrived — the
   * column is schemaless, and a document that prints money is not the place to find out what else
   * a client decided to put in it.
   */
  app.put(
    '/api/quotes/:id/line-items',
    workspaceGuard(async ({ workspace }, c) => {
      const input = await body(c)
      if (!Array.isArray(input.lineItems)) {
        return c.json({ error: 'invalid_line_items', message: 'Send a list of charges.' }, 400)
      }
      if (input.lineItems.length > MAX_LINE_ITEMS + MAX_PROFILE_LINE_ITEMS) {
        return c.json(
          {
            error: 'too_many_line_items',
            message: 'This quote has too many additional charges.',
          },
          400,
        )
      }
      const lineItems = input.lineItems.map(lineItem)
      const defaults = lineItems.filter((item) => isProfileLineKey(item.id))
      if (
        defaults.length > MAX_PROFILE_LINE_ITEMS ||
        lineItems.length - defaults.length > MAX_LINE_ITEMS
      ) {
        return c.json(
          {
            error: 'too_many_line_items',
            message: `A quote takes at most ${MAX_LINE_ITEMS} manually added charges.`,
          },
          400,
        )
      }
      const result = await updateQuoteLineItems(
        workspace.id,
        pathId(c),
        lineItems,
        text(input.revisionId),
        input.estimateProfileId === undefined ? undefined : bodyId(input.estimateProfileId),
        number(input.jobDefaultsVersion) ?? undefined,
      )
      if (result === 'profile_changed') {
        return c.json(
          {
            error: 'profile_changed',
            message: 'The estimate defaults changed. Reload the quote before editing charges.',
          },
          409,
        )
      }
      return revisionWrite(c, result, { lineItems })
    }),
  )

  /** Address this quote to a different customer. */
  app.put(
    '/api/quotes/:id/customer',
    workspaceGuard(async ({ workspace }, c) => {
      const customerId = text((await body(c)).customerId)
      if (!customerId) {
        return c.json({ error: 'missing_customer', message: 'Choose a customer.' }, 400)
      }
      const saved = await setQuoteCustomer(workspace.id, pathId(c), customerId)
      return saved
        ? c.json({ customerId })
        : c.json({ error: 'not_found', message: 'No such quote or customer.' }, 404)
    }),
  )

  /** The quote's reference, set or cleared. Unique per workspace, so a clash is reported as one. */
  app.put(
    '/api/quotes/:id/reference',
    workspaceGuard(async ({ workspace }, c) => {
      const reference = text((await body(c)).reference)
      const result = await setQuoteReference(workspace.id, pathId(c), reference)
      if (result === 'duplicate') {
        return c.json(duplicateReference(reference), 409)
      }
      return result === 'saved'
        ? c.json({ reference })
        : c.json({ error: 'not_found', message: 'No such quote.' }, 404)
    }),
  )

  /**
   * The due date, set or cleared.
   *
   * A date input sends `2026-10-01`, which `new Date` reads as UTC midnight — a calendar day, not
   * an instant — and that is what the column holds. Formatting it back out in UTC is what stops
   * it rendering as the day before for anybody west of Greenwich.
   */
  app.put(
    '/api/quotes/:id/due',
    workspaceGuard(async ({ workspace }, c) => {
      const dueAt = date((await body(c)).dueAt)
      const saved = await setQuoteDueDate(workspace.id, pathId(c), dueAt)
      return saved
        ? c.json({ dueAt: dueAt?.toISOString() ?? null })
        : c.json({ error: 'not_found', message: 'No such quote.' }, 404)
    }),
  )

  /**
   * The expiry date, set or cleared — a calendar day, read and stored as the due date is. Past it,
   * the customer's link takes neither payment nor a purchase order.
   */
  app.put(
    '/api/quotes/:id/expires',
    workspaceGuard(async ({ workspace }, c) => {
      const expiresAt = date((await body(c)).expiresAt)
      const saved = await setQuoteExpiry(workspace.id, pathId(c), expiresAt)
      return saved
        ? c.json({ expiresAt: expiresAt?.toISOString() ?? null })
        : c.json({ error: 'not_found', message: 'No such quote.' }, 404)
    }),
  )

  app.delete(
    '/api/quotes/:id',
    workspaceGuard(async ({ workspace }, c) => {
      if (!(await findWorkspaceQuote(workspace.id, pathId(c)))) {
        return c.json({ error: 'not_found', message: 'No such quote.' }, 404)
      }
      // Before the rows that name them go: a form still open on this quote must stop taking money
      // that nothing would then record.
      await expireQuoteSessions(pathId(c))
      const deleted = await deleteQuote(workspace.id, pathId(c))
      if (deleted === 'ordered') {
        return c.json(
          {
            error: 'quote_ordered',
            message:
              'The customer has ordered this quote, so it can’t be deleted: its payment is the record of the order.',
          },
          409,
        )
      }
      return deleted === 'deleted'
        ? c.body(null, 204)
        : c.json({ error: 'not_found', message: 'No such quote.' }, 404)
    }),
  )

  /**
   * Set the estimate profile a quote is priced at — its rates, and the email template it is sent
   * with — on the revision being edited.
   */
  app.put(
    '/api/quotes/:id/estimate-profile',
    workspaceGuard(async ({ workspace }, c) => {
      const input = await body(c)
      const estimateProfileId = bodyId(input.estimateProfileId)
      if (!estimateProfileId) {
        return c.json(
          { error: 'missing_estimate_profile', message: 'Choose an estimate profile.' },
          400,
        )
      }
      const profileItems =
        input.defaultLineItems === undefined
          ? undefined
          : parseProfileLineItems(input.defaultLineItems)
      if (profileItems === null) {
        return c.json(
          {
            error: 'invalid_default_line_items',
            message: 'Enter a name, a valid amount and a scope for every line item.',
          },
          400,
        )
      }
      const result = await updateQuoteEstimateProfile(
        workspace.id,
        pathId(c),
        estimateProfileId,
        text(input.revisionId),
        profileItems,
      )
      if (result === 'sent_default_line_items') {
        return sentDefaultLineItems(c)
      }
      if (result === 'unknown_estimate_profile') {
        return unknownEstimateProfile(c)
      }
      return revisionWrite(c, result, { estimateProfileId })
    }),
  )

  /**
   * The payment link for the open revision — made the first time it is asked for, the same after.
   *
   * Answers the token and the address customers open, built from `APP_URL` (null while it is
   * unset: a browser's own address says nothing of where a customer can reach the app). Refused,
   * with the reason, on a quote whose parts
   * are not all signed off or whose machining times cannot be read — a link is a price the shop
   * stands behind, and there is not one yet.
   *
   * Made whether or not the shop can take payment: where it cannot, the page the link opens takes
   * a purchase order instead.
   */
  app.post(
    '/api/quotes/:id/payment-link',
    workspaceGuard(async ({ workspace, apiKey }, c) => {
      const result = await createPaymentLink(workspace.id, pathId(c), apiKey)
      if (typeof result !== 'string') {
        // The address customers open, built here from `APP_URL` and nowhere else; null without it.
        return c.json({ ...result, url: paymentUrl(result.token) })
      }
      if (result === 'not_found') {
        return c.json({ error: 'not_found', message: 'No such quote.' }, 404)
      }
      return paymentLinkRefusal(c, result)
    }),
  )

  /** The stages the menu offers, which is also what the route will accept. */
  const STAGES: ReadonlyArray<QuoteStage> = ['open', 'estimated', 'sent', 'won', 'lost']
  const isQuoteStage = (value: unknown): value is QuoteStage =>
    STAGES.some((stage) => stage === value)

  app.put(
    '/api/quotes/:id/stage',
    workspaceGuard(async ({ workspace }, c) => {
      const input = await body(c)
      const stage = text(input.stage)
      if (!isQuoteStage(stage)) {
        return c.json({ error: 'invalid_stage', message: 'Unknown stage.' }, 400)
      }
      // The revision the page is showing, so a page left open on one revision never moves the
      // next. A caller that lists only the open revision names none and moves whichever is open.
      const revisionId = text(input.revisionId) ?? undefined
      // Won keeps the options the customer chose with it, named here or the only ones there are.
      const saved =
        stage === 'won'
          ? await markQuoteWon(
              workspace.id,
              pathId(c),
              parsePaySelection(input.selection),
              revisionId,
            )
          : await setQuoteStage(workspace.id, pathId(c), stage, revisionId)
      if (saved === 'not_found' || saved === 'superseded') {
        return revisionWrite(c, saved, {})
      }
      if (saved === 'ordered') {
        return revisionOrdered(c)
      }
      if (typeof saved === 'object') {
        return c.json(saved, 409)
      }
      if (saved === 'not_priced') {
        return c.json(
          {
            error: 'not_priced',
            message:
              'Every part needs machining times from its own plan first — confirm any edited plan, and wait for Toolpath.',
          },
          409,
        )
      }
      // A lost quote's payment form must stop offering it, and so must a won one's: the order was
      // taken some other way.
      if (stage === 'lost' || stage === 'won') {
        await expireQuoteSessions(pathId(c))
      }
      return c.json({ saved: true })
    }),
  )
}
