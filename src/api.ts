import type { ProfileLineItem } from './estimate/profile-line-items'
import type { FeatureSheets } from '@toolpath/dfm/model'
import type { PayBy } from './quotes/pay-by'
import type { Workholding, MachineProcess, PlanDirection } from '@toolpath/plan'
import type { FixedStock, ProcessSettings, ToolCrib } from '@toolpath/quoting/inputs'
import type { Units } from '@toolpath/quoting/units'
import type { Axis2 } from '@toolpath/viewer'
import type {
  ArtifactState,
  PartPipeline,
  PartStage,
  PartState,
  QuoteStatus,
} from '@toolpath/quoting'
import type {
  PlanDraft,
  StockProfileInput,
  StockProfileSummary,
  StockState,
} from './plan/plan-draft'
import type { EnginePlanWithLibraries } from './plan/plan-tool-library'
import type { DirectionColor, RowColor } from './common/direction-colors'
import type { TiltAnswer } from './common/part-directions'
import type { CalculationRun, PlaybackArtifacts } from './common/playback-artifacts'
import { attachmentName } from './common/download'
import { readEvents } from './common/sse'
import type {
  ImplicitToolLibrarySettings,
  MaterialToolSettings,
} from './common/implicit-tool-libraries'
import type { DfmRuleSetFields } from './common/dfm-rule-sets'
import type { DfmSummary, PartDfm } from './common/dfm-flags'
import type { PaySelection } from './pay/pay-order'
import type { ChosenLine, PayCharge } from './pay/pay-total'
import type { ChosenExpedite, LeadTime } from './quotes/lead-time'
import type { CustomerLine, DeliveryMode, PartOffer, ProfileDeliveries } from './quotes/offer'
import type { PackingSlipLayout } from './quotes/packing-slip-layout'
import { appFetch } from './session'
import { isObject } from './common/is-record'
import type { TagInput, TagListing, TagSummary } from './common/tags'
import { quoteFilterParams, type QuoteFilters } from './quotes/quote-filters'
import type { QuoteTemplateConfig } from './quote-templates/model'

export interface QuoteTemplateSummary {
  id: string
  name: string
  isDefault: boolean
  config: QuoteTemplateConfig
}

export interface QuoteTemplateInput {
  name: string
  isDefault: boolean
  config: QuoteTemplateConfig
}

export interface BrandSettings {
  senderEmail: string | null
  hasLogo: boolean
  logoMime: string | null
}

export { QUOTE_STATUSES, type QuoteStatus } from '@toolpath/quoting'

/** An assembly's defaults for the setups made in its parts' plans. */
export interface AssemblyDefaults {
  machineProfileId: string | null
  toolCrib: ToolCrib
  workholding: Workholding | null
}

export interface PartSummary {
  id: string
  /**
   * What its calculated results — plan, estimate, checks, saved folders — are of: an opaque token
   * the server moves with them (`resultsVersionOf`). Pages read them again when it moves.
   */
  resultsVersion: string
  /** Stock write version, including writes that leave the derived state unchanged. */
  stockVersion: number
  /** Toolpath is analyzing directions added to the part, whose features are not in its report yet. */
  directionsPending: boolean
  /** The directions asked for and not settled yet, exactly as sent. */
  directionsAsked: Array<PlanDirection>
  /** How many of those analyses have ended: the part's report changed with each. */
  directionsVersion: number
  /** The colours releases before row colours picked for the part's directions: a fallback. */
  directionColors: Array<DirectionColor>
  /** The colours picked for the part's setup and frame rows. */
  rowColors: Array<RowColor>
  /** Toolpath has planned the part's setups, their times still to come: the Plan page shows them. */
  planned: boolean
  name: string
  material: string | null
  finish: string | null
  size: string | null
  /** The bounding box as raw mm, so the row can show it in the reader's chosen units. */
  sizeMm: { length: number; width: number; height: number } | null
  /** The machine this part runs on, or null when it has none. */
  machineProfileName: string | null
  /** The estimate profile it is priced at — its own, else its quote's — or null for the built-in rates. */
  estimateProfileName: string | null
  /** What it is quoted with, for the parts list's dropdowns; null when there is none. */
  materialId: string | null
  machineProfileId: string | null
  /** Its tool crib, so a dropdown can send the part's inputs whole. */
  toolCrib: ToolCrib
  /** The stage it was moved to: Plan Part, Review Plan, Estimate or Quote (`@toolpath/quoting`, part-stage). */
  stage: PartStage
  /**
   * Where it stands (`@toolpath/quoting`, part-state): at Toolpath, and in being signed off. Pages
   * show and allow what this says (`src/quotes/part-state-view.ts`), and nothing else.
   */
  state: PartState
  /** Whether its plan, and its estimate, are of its inputs as they stand (`@toolpath/quoting`, artifact-state). */
  plan: ArtifactState
  estimate: ArtifactState
  /** Left off the quote: not priced, not counted toward its status, not on the document. */
  noQuote: boolean
  /** The uploaded file it is one shape of, whose stage, approval and No quote are the part's. */
  assemblyId: string
  /** Its assembly's name and quantity, in assemblies: what the quote document groups it under. */
  assemblyName: string
  assemblyQuantity: number
  /**
   * What the setups made in its assembly's parts' plans start with: the machine (null for
   * none), the tool crib and the workholding (null for a vise). Set with
   * `PUT /api/assemblies/:id/defaults`.
   */
  assemblyDefaults: AssemblyDefaults
  /** How many of the file's bodies are its shape, the shop's count in their place, and the count. */
  shapeCount: number
  /** Its shape's bodies used as stock by parts of the assembly: off its default count. */
  stockBodiesTaken: number
  /**
   * Cut from a body of its file whose part (its shape's) has no size yet: its material can't be
   * priced, so it is not priced, and its assembly can't be approved, sent or ordered until then.
   */
  stockSizePending: boolean
  /**
   * The assembly's part its material is priced from, where it is cut from a body of its file: that
   * body's shape's part. Null for a part priced from its policy.
   */
  stockShapePartId: string | null
  /** The body of its file its stock is (`BodyStock`), or null for a stock policy. */
  stockBodyIndex: number | null
  countOverride: number | null
  /**
   * Not marked a part by the shop: a body of its file, not quoted, counted 0 (`partMarked` tells it
   * from a part marked and counted 0).
   */
  unmarked: boolean
  /**
   * Its assembly's bodies not quoted: the shapes of its file with no part, and its parts not marked.
   * The same on every part of the assembly; above 0 the assembly keeps its own pages
   * (`assemblySplit`), where they are marked.
   */
  assemblyBodiesUnmarked: number
  /** Its count per assembly (`countPerAssembly`); 0 is a part not made. */
  count: number
  /** Flagged for a look. The note is read with the revision's flags, where a list shows it. */
  flagged: boolean
  /** What its DFM flags come to, or null for a part never checked. */
  dfm: DfmSummary | null
  /** What Toolpath calls this part and the analysis queued for it, when it came from an upload. */
  enginePartId: string | null
  analysisJobId: string | null
  sourceFilename: string | null
}

export interface RevisionSummary {
  id: string
  number: number
  /** Closed to editing: every revision but the newest, and any the customer has paid for. */
  locked: boolean
  createdAt: string
}

/** A customer as every page shows them. */
export interface Customer {
  id: string
  firstName: string | null
  lastName: string | null
  companyName: string | null
  /** The one line that stands for them — the company, or the person when there is none. */
  name: string
  /** The person to address, or null when only a company is known. */
  contact: string | null
  email: string | null
  phone: string | null
  address: string | null
}

export interface QuoteSummary {
  id: string
  /** Null when the shop has not numbered this quote. */
  reference: string | null
  customer: Customer
  status: QuoteStatus
  /** The revision its parts are on — the open one, or the one chosen — or null with none. */
  revisionId: string | null
  partCount: number
  parts: Array<PartSummary>
  createdAt: string
  dueAt: string | null
  /** The last day the offer stands, or null when it has no end. */
  expiresAt: string | null
  tags: Array<TagSummary>
}

export interface QuoteDetail extends QuoteSummary {
  /** Who the quote is from, as it appears on the document. */
  fromName: string | null
  fromAddress: string | null
  /** A note to the customer, belonging to this revision. */
  customerNote: string | null
  /** How this revision presents its prices, or null when the shop has not chosen. */
  pricing: Record<string, unknown> | null
  /** Charges quoted for the order rather than for a part on it: shipping, fees, tooling. */
  lineItems: Array<unknown>
  jobDefaultsVersion?: number
  /** The lead time this revision offers, and the faster ones on sale, or null when none is quoted. */
  leadTime: LeadTime | null
  /** Every revision, oldest first — what the revision picker lists. */
  revisions: Array<RevisionSummary>
  /** The one being looked at; its parts are the `parts` above. */
  revision: RevisionSummary
  sentAt: string | null
  /** Whether this deployment can take payment at all — its Stripe keys are set. */
  paymentsEnabled: boolean
  /** Whether this business can take payment now: hosted, it has also set itself up with Stripe. */
  paymentsReady: boolean
  /** How the customer may order from this revision's link. */
  payBy: PayBy
  /** The secret in this revision's payment link, or null until somebody has asked for one. */
  payToken: string | null
  /** The payment recorded against this revision, with what was chosen, or null while it is unpaid. */
  payment: PaymentSummary | null
  /** The purchase order a customer uploaded for this revision, or null when there is none. */
  purchaseOrder: PurchaseOrderSummary | null
  /** The estimate profile this revision is priced at, or null for the built-in rates. */
  estimateProfile: { id: string; name: string } | null
  /** How many of its parts are priced at a profile of their own, other than {@link estimateProfile}. */
  partsOnOtherProfile: number
  /**
   * The email template it is sent with — its estimate profile's — or null for the workspace's
   * default.
   */
  templateId: string | null
}

export interface QuoteListPage {
  quotes: Array<QuoteSummary>
  total: number
  page: number
  pageCount: number
  pageSize: number
}

export interface CustomerFields {
  firstName: string | null
  lastName: string | null
  companyName: string | null
  email: string | null
  phone: string | null
  address: string | null
}

/**
 * A request that reached the server and was refused, carrying the sentence it refused with.
 *
 * `body` is the whole refusal, because some of them say more than a sentence: an estimate that is
 * not ready reports which pipeline step it needs and whether a job for it is already running, and
 * that is what decides whether the page waits or asks for one.
 */
export class ApiError extends Error {
  readonly status: number
  readonly body: Record<string, unknown> | null

  constructor(message: string, status: number, body: Record<string, unknown> | null = null) {
    super(message)
    this.status = status
    this.body = body
    this.name = 'ApiError'
  }
}

/**
 * The caller's headers, in whatever form they take (a record, pairs or `Headers`), with a JSON
 * content type where `json` and they name none: theirs win.
 */
const headersWith = (headers: HeadersInit | undefined, json: boolean): Headers => {
  const merged = new Headers(headers)
  if (json && !merged.has('content-type')) {
    merged.set('content-type', 'application/json')
  }
  return merged
}

/**
 * Every call to this app's own API.
 *
 * Sent with the browser's credentials (`appFetch`): its session cookie, or the key it signed in
 * with where the app takes pasted keys. Either is what tells the server whose quotes these are.
 */
export const request = async <T>(path: string, init: RequestInit = {}): Promise<T> => {
  let response: Response
  try {
    response = await appFetch(path, {
      ...init,
      // A `FormData` body sets its own multipart type, boundary included; naming a type here
      // would replace it with one that has no boundary and cannot be parsed.
      headers: headersWith(init.headers, Boolean(init.body) && !(init.body instanceof FormData)),
    })
  } catch (error) {
    // Cut off by its asker, who has gone: not the server's to answer for.
    if (init.signal?.aborted) {
      throw error
    }
    throw new ApiError('Could not reach the server. Check your connection and try again.', 0)
  }

  const body: unknown = await response.json().catch(() => null)
  if (!response.ok) {
    const message = isObject(body) ? body.message : undefined
    throw new ApiError(
      typeof message === 'string' ? message : 'Something went wrong. Try again.',
      response.status,
      isObject(body) ? body : null,
    )
  }
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the caller names the shape its route answers with; this app's routes have no runtime schema to check it against
  return body as T
}

/**
 * A file the API answered with, or the error it answered with instead — in the server's words, or
 * the caller's own when the server gave none (a proxy's error page, say).
 */
const requestFile = async (
  path: string,
  init: RequestInit,
  failure = 'Could not create the export.',
): Promise<Response> => {
  const response = await appFetch(path, {
    ...init,
    headers: headersWith(init.headers, true),
  })
  if (!response.ok) {
    const payload: unknown = await response.json().catch(() => null)
    const message = isObject(payload) ? payload.message : undefined
    throw new ApiError(
      typeof message === 'string' ? message : failure,
      response.status,
      isObject(payload) ? payload : null,
    )
  }
  return response
}

const requestBlob = async (path: string, init: RequestInit): Promise<Blob> =>
  (await requestFile(path, init)).blob()

/** Only the parts that say something: page one, no search and the open revision are defaults. */
const query = (params: { page?: number; search?: string; revision?: number | null }): string => {
  const search = new URLSearchParams()
  if (params.page !== undefined && params.page > 1) {
    search.set('page', String(params.page))
  }
  if (params.search) {
    search.set('q', params.search)
  }
  if (params.revision !== undefined && params.revision !== null) {
    search.set('revision', String(params.revision))
  }
  const encoded = search.toString()
  return encoded ? `?${encoded}` : ''
}

export const fetchQuotes = (
  page: number,
  search: string,
  filters: QuoteFilters,
): Promise<QuoteListPage> => {
  const params = new URLSearchParams(query({ page, search }))
  for (const [key, value] of quoteFilterParams(filters)) {
    params.append(key, value)
  }
  const encoded = params.toString()
  return request(`/api/quotes${encoded ? `?${encoded}` : ''}`)
}

/** A quote with every part of its revision: the detail page searches its list itself. */
export const fetchQuote = (id: string, revision: number | null): Promise<QuoteDetail> =>
  request(`/api/quotes/${id}${query({ revision })}`)

/** Lock the open revision and open a copy of it as the next one. */
export const createRevision = (quoteId: string): Promise<{ id: string; number: number }> =>
  request(`/api/quotes/${quoteId}/revisions`, { method: 'POST' })

/** Open a quote for a customer already on file, or for one created alongside it. */
export const createQuote = (
  input: ({ customerId: string } | CustomerFields) & {
    reference: string | null
    dueAt: string | null
    estimateProfileId: string | null
  },
): Promise<{ id: string; reference: string | null }> =>
  request('/api/quotes', { method: 'POST', body: JSON.stringify(input) })

export const fetchCustomers = (): Promise<{ customers: Array<Customer> }> =>
  request('/api/customers')

/** Add a customer to the workspace's own list, outside of opening a quote for them. */
export const createCustomer = (fields: CustomerFields): Promise<{ id: string }> =>
  request('/api/customers', { method: 'POST', body: JSON.stringify(fields) })

/** Refused with 409 while any quote is still addressed to them. */
export const deleteCustomer = (customerId: string): Promise<{ deleted: true }> =>
  request(`/api/customers/${customerId}`, { method: 'DELETE' })

export const saveCustomer = (
  customerId: string,
  fields: CustomerFields,
): Promise<{ saved: true }> =>
  request(`/api/customers/${customerId}`, { method: 'PUT', body: JSON.stringify(fields) })

export const fetchTags = async (): Promise<Array<TagListing>> =>
  (await request<{ tags: Array<TagListing> }>('/api/tags')).tags

/** A name another tag has, in any case, is refused with 409. */
export const createTag = (input: TagInput): Promise<TagSummary> =>
  request('/api/tags', { method: 'POST', body: JSON.stringify(input) })

export const saveTag = (tagId: string, input: TagInput): Promise<{ saved: true }> =>
  request(`/api/tags/${tagId}`, { method: 'PUT', body: JSON.stringify(input) })

export const deleteTag = (tagId: string): Promise<{ deleted: true }> =>
  request(`/api/tags/${tagId}`, { method: 'DELETE' })

/** Every one of the workspace's tags: 409 when the list is out of date. */
export const reorderTags = (ids: Array<string>): Promise<{ saved: true }> =>
  request('/api/tags/order', { method: 'PUT', body: JSON.stringify({ ids }) })

export const setQuoteTag = (
  quoteId: string,
  tagId: string,
  on: boolean,
): Promise<{ tags: Array<TagSummary> }> =>
  request(`/api/quotes/${quoteId}/tags/${tagId}`, { method: on ? 'PUT' : 'DELETE' })

/** A file the shop keeps on a quote: a drawing, an image, anything. The quote's, not a revision's. */
export interface QuoteFileSummary {
  id: string
  filename: string
  sizeBytes: number
  /** What the server read its bytes as, to be previewed as; null for a download only. */
  previewType: 'application/pdf' | 'image/png' | 'image/jpeg' | null
  createdAt: string
  /** The parts it is linked to, on any of the quote's revisions. */
  partIds: Array<string>
}

const quoteFilesPath = (quoteId: string): string => `/api/quotes/${quoteId}/files`

export const fetchQuoteFiles = async (quoteId: string): Promise<Array<QuoteFileSummary>> =>
  (await request<{ files: Array<QuoteFileSummary> }>(quoteFilesPath(quoteId))).files

export const uploadQuoteFile = (
  quoteId: string,
  file: File,
): Promise<{ file: QuoteFileSummary }> => {
  const form = new FormData()
  form.set('file', file)
  return request(quoteFilesPath(quoteId), { method: 'POST', body: form })
}

/** A quote file's bytes, to save. Fetched, not linked, so a refusal shows as a toast. */
export const fetchQuoteFile = async (quoteId: string, fileId: string): Promise<Blob> =>
  (
    await requestFile(
      `${quoteFilesPath(quoteId)}/${fileId}`,
      {},
      'Could not download the file. Try again.',
    )
  ).blob()

/** A previewable quote file's bytes; only for one with a `previewType`. */
export const fetchQuoteFilePreview = async (quoteId: string, fileId: string): Promise<Blob> =>
  (
    await requestFile(
      `${quoteFilesPath(quoteId)}/${fileId}/preview`,
      {},
      'Could not load the preview. Try again.',
    )
  ).blob()

export const deleteQuoteFile = (quoteId: string, fileId: string): Promise<void> =>
  request(`${quoteFilesPath(quoteId)}/${fileId}`, { method: 'DELETE' })

/** Link a quote file to a part of the quote, or unlink it. */
export const setQuoteFilePart = (
  quoteId: string,
  fileId: string,
  partId: string,
  linked: boolean,
): Promise<void> =>
  request(`${quoteFilesPath(quoteId)}/${fileId}/parts/${partId}`, {
    method: linked ? 'PUT' : 'DELETE',
  })

/** Files sent from outside the app — a script, a mail service — imported into a quote. */
export interface ImportResult {
  quoteId: string
  /** Empty when the import was claimed before, by this workspace: nothing went in again. */
  files: Array<{ name: string; kind: 'part' | 'file'; error?: string }>
}

/** One file's choices in an import, by its place among those sent; each left out is the default. */
export interface ImportFileOption {
  index: number
  include?: boolean
  /** A CAD file is a part by default and anything else a file; only a CAD file can be a part. */
  kind?: 'part' | 'file'
  /** A part's name; by default its filename's. */
  name?: string
  materialId?: string
  machineProfileId?: string
  /** Its own estimate profile; omitted to follow its quote's. */
  estimateProfileId?: string
  /** The process it starts from: omitted, the workspace's default; null, none. */
  processId?: string | null
}

/**
 * How an import goes in (`planImport` on the server). Nothing chosen is what an import does
 * without options: a new quote for the sender, every file, CAD files as parts on the defaults.
 */
export interface ImportOptions {
  /** An editable quote to import into, instead of a new one. */
  quoteId?: string
  /** A new quote's: a customer on file, or a new one's fields; by default the sender. */
  customer?: { customerId: string } | CustomerFields
  reference?: string | null
  dueAt?: string | null
  /** A new quote's; by default the org's first. */
  estimateProfileId?: string
  /** The org's tags the quote is given. */
  tagIds?: Array<string>
  /** Tags to remove from an existing quote. */
  removeTagIds?: Array<string>
  files?: Array<ImportFileOption>
}

/** Files sent without a key, waiting at `/import/:id`, as the importer shows them. */
export interface PendingImportView {
  id: string
  from: string
  createdAt: string
  files: Array<{
    index: number
    name: string
    size: number
    contentType: string
    kind: 'part' | 'file'
  }>
  /** The sender as a new customer would be made of them. */
  sender: Pick<CustomerFields, 'email' | 'firstName' | 'lastName' | 'companyName'>
  /** The workspace's customer with the sender's address, or null. */
  customerId: string | null
}

/** A pending import, or, claimed by this workspace already, the quote it went into. */
export const fetchImport = (id: string): Promise<PendingImportView | { claimedQuoteId: string }> =>
  request(`/api/imports/${encodeURIComponent(id)}`)

/** Claim files sent without a key (`/import/:id`) into a quote, as the options say. */
export const claimImport = (id: string, options: ImportOptions): Promise<ImportResult> =>
  request(`/api/imports/${encodeURIComponent(id)}/claim`, {
    method: 'POST',
    body: JSON.stringify(options),
  })

/**
 * Upload a CAD file as a part.
 *
 * `FormData` rather than JSON, and deliberately without a `content-type` header: the browser sets
 * `multipart/form-data` along with the boundary it generated, and naming the type by hand omits
 * that boundary and makes the body unparseable.
 */
export const uploadPart = (
  quoteId: string,
  file: File,
  /** `estimateProfileId` is its own, or blank — unsent — to follow its quote's. */
  fields: { name: string; estimateProfileId?: string } & PartInputs,
): Promise<{ id: string; engineFileId: string; inspectJobId: string }> => {
  const form = new FormData()
  form.set('file', file)
  const { toolCrib, machiningStock, dfmRuleSetIds, ...rest } = fields
  // Typed as the callers may send them: a field left undefined is not sent.
  for (const [key, value] of Object.entries<string | undefined>(rest)) {
    if (value !== '' && value !== undefined) {
      form.set(key, value)
    }
  }
  // The structured fields, sent as JSON; no rule sets, unsent, is every set.
  form.set('toolCrib', JSON.stringify(toolCrib))
  if (dfmRuleSetIds && dfmRuleSetIds.length > 0) {
    form.set('dfmRuleSetIds', JSON.stringify(dfmRuleSetIds))
  }
  if (machiningStock) {
    form.set('stock', JSON.stringify(machiningStock))
  }
  return jobWrite(request(`/api/quotes/${quoteId}/parts`, { method: 'POST', body: form }))
}

/** What a part is quoted with: a material, a machine, a tool crib and the DFM rule sets checking it. */
export interface PartInputs {
  materialId: string
  machineProfileId: string
  toolCrib: ToolCrib
  /** Sorted; none is every set. */
  dfmRuleSetIds?: Array<string>
  stockProfileId?: string
  machiningStock?: FixedStock
  /** The process it was started from, at upload: provenance only. Absent: none. */
  processId?: string
}

/*
  The writes that edit a revision rather than the quote take the revision they mean.

  A page holds the version it loaded, and the server writes whichever version is open. Those are
  the same revision right up until somebody creates a new one — after which a stale tab's edits
  would land on a revision nobody in front of it has seen. Naming it makes that a 409 the page can
  report instead of a change that quietly happened somewhere else.
*/

/** Set the estimate profile a quote is priced at, on the revision being edited. */
export const saveQuoteEstimateProfile = (
  quoteId: string,
  estimateProfileId: string,
  revisionId: string,
  defaultLineItems?: Array<ProfileLineItem>,
): Promise<{ estimateProfileId: string }> =>
  request(`/api/quotes/${quoteId}/estimate-profile`, {
    method: 'PUT',
    body: JSON.stringify({ estimateProfileId, revisionId, defaultLineItems }),
  })

/**
 * Set the charges this quote carries beyond its parts.
 *
 * The whole list every time, which is what makes adding, renaming and deleting one write rather
 * than three endpoints. Answers with what was stored, validated — so a price the server rounded
 * is the price the document then shows.
 */
export const saveQuoteLineItems = (
  quoteId: string,
  lineItems: Array<{ id: string; name: string; quantity: number; unitPrice: number }>,
  revisionId: string,
  estimateProfileId: string | null,
  jobDefaultsVersion: number,
): Promise<{ lineItems: Array<unknown> }> =>
  request(`/api/quotes/${quoteId}/line-items`, {
    method: 'PUT',
    body: JSON.stringify({ lineItems, revisionId, estimateProfileId, jobDefaultsVersion }),
  })

/** Set how the customer may order from the quote's link: by card, by purchase order, or either. */
export const saveQuotePayBy = (
  quoteId: string,
  payBy: PayBy,
  revisionId: string | null,
): Promise<{ payBy: PayBy }> =>
  request(`/api/quotes/${quoteId}/pay-by`, {
    method: 'PUT',
    body: JSON.stringify({ payBy, revisionId }),
  })

export const saveQuoteDocument = (
  quoteId: string,
  fields: { customerNote: string | null },
  revisionId: string,
): Promise<{ saved: true }> =>
  request(`/api/quotes/${quoteId}/document`, {
    method: 'PUT',
    body: JSON.stringify({ ...fields, revisionId }),
  })

/**
 * Delete a quote and everything under it.
 *
 * The customer survives it — they are shared with their other quotes, and deleting one job says
 * nothing about the company that asked for it.
 */
export const deleteQuote = (quoteId: string): Promise<void> =>
  request(`/api/quotes/${quoteId}`, { method: 'DELETE' })

/** Rename a part. The name is the line item on the quote, so blank is refused. */
export const renamePart = (partId: string, name: string): Promise<{ name: string }> =>
  request(`/api/parts/${partId}`, { method: 'PATCH', body: JSON.stringify({ name }) })

/**
 * Pick the colour one of a part's setup or frame rows is drawn in (a setup's id, or a frame's), or
 * with null give it back its own: saved at once, the plan untouched. Answers every row colour the
 * part now has.
 */
export const setRowColor = (
  partId: string,
  row: string,
  color: number | null,
  /** A row whose colour this one takes — an empty frame turned — cleared in the same write. */
  from?: string,
): Promise<{ rowColors: Array<RowColor> }> =>
  request(`/api/parts/${partId}/row-color`, {
    method: 'PUT',
    body: JSON.stringify({ row, color, ...(from === undefined ? {} : { from }) }),
  })
/**
 * Remove a part from its quote, with its estimate. On a sent quote it answers `would_unsend`
 * until sent again with `unsend` (`withUnsendRetry`); 409 `only_unmade_left` where only parts
 * counted 0 would be left.
 *
 * Nothing is deleted at Toolpath: the analysed part there may be shared with a newer revision,
 * and is not this app's to destroy.
 */
export const deletePart = (
  partId: string,
  { unsend = false }: { unsend?: boolean } = {},
): Promise<null> =>
  request(`/api/parts/${partId}`, { method: 'DELETE', body: JSON.stringify({ unsend }) })

/*
  An assembly's own writes (`server/routes/assemblies.ts`): its parts move, are approved, are
  quoted and are left off together. Each answers nothing, or why not.
*/

/**
 * Rename an assembly: the name its line goes under once it is split. On a sent quote it answers
 * `would_unsend` until sent again with `unsend` (`withUnsendRetry`).
 */
export const renameAssembly = (
  assemblyId: string,
  name: string,
  { unsend = false }: { unsend?: boolean } = {},
): Promise<null> =>
  request(`/api/assemblies/${assemblyId}`, {
    method: 'PATCH',
    body: JSON.stringify({ name, unsend }),
  })

/**
 * Delete an assembly with its parts and their estimates. On a sent quote it answers `would_unsend`
 * until sent again with `unsend` (`withUnsendRetry`). Nothing is deleted at Toolpath.
 */
export const deleteAssembly = (
  assemblyId: string,
  { unsend = false }: { unsend?: boolean } = {},
): Promise<null> =>
  request(`/api/assemblies/${assemblyId}`, { method: 'DELETE', body: JSON.stringify({ unsend }) })

/**
 * Move an assembly to a stage — any stage, up or down; out of Quote, its approval taken back.
 * Nothing is sent. 409 `not_a_move` for the stage it is in, `analysis_unavailable` for a move its
 * parts refuse.
 */
export const moveAssemblyStage = (assemblyId: string, stage: PartStage): Promise<null> =>
  request(`/api/assemblies/${assemblyId}/stage`, {
    method: 'PUT',
    body: JSON.stringify({ stage }),
  })

/**
 * Approve an assembly's estimate, moving it to Quote, or take the approval back. 409
 * `plan_changed` while a part's estimate is not of its inputs as they stand.
 */
export const setAssemblyApproval = (assemblyId: string, approved: boolean): Promise<null> =>
  request(`/api/assemblies/${assemblyId}/approval`, {
    method: 'PUT',
    body: JSON.stringify({ approved }),
  })

/** Set how many assemblies are quoted: in Estimate only (409 `not_in_estimate`). */
export const setAssemblyQuantity = (assemblyId: string, quantity: number): Promise<null> =>
  request(`/api/assemblies/${assemblyId}/quantity`, {
    method: 'PUT',
    body: JSON.stringify({ quantity }),
  })

/** Leave an assembly off the quote, or put it back on. Its parts and their work are kept. */
export const setAssemblyNoQuote = (assemblyId: string, noQuote: boolean): Promise<null> =>
  request(`/api/assemblies/${assemblyId}/no-quote`, {
    method: 'PUT',
    body: JSON.stringify({ noQuote }),
  })

/**
 * Set what the setups made in an assembly's parts' plans start with. 400
 * `unknown_machine`, `invalid_workholding` or a crib's refusal (`unknown_tool_library`,
 * `too_many_tool_libraries`), with the `field` it is about where it has one.
 */
export const setAssemblyDefaults = (
  assemblyId: string,
  defaults: AssemblyDefaults,
): Promise<null> =>
  request(`/api/assemblies/${assemblyId}/defaults`, {
    method: 'PUT',
    body: JSON.stringify(defaults),
  })

/**
 * Set a part's count per assembly; 0 leaves it not made. On a sent quote it answers `would_unsend`
 * until sent again with `unsend` (`withUnsendRetry`).
 */
export const setPartCount = (
  partId: string,
  count: number,
  { unsend = false }: { unsend?: boolean } = {},
): Promise<null> =>
  request(`/api/parts/${partId}/count`, {
    method: 'PUT',
    body: JSON.stringify({ count, unsend }),
  })

/**
 * Mark a shape of an assembly's file a part, in Plan Part only: one with no part has it made and
 * sent its first run (billed); one unmarked is marked again. Refused by its `error`: `not_in_plan`,
 * `locked`, `would_unsend` (asked by `withUnsendRetry`), `not_made` or `not_found`.
 */
export const markShape = (
  assemblyId: string,
  shapeIndex: number,
  { unsend = false }: { unsend?: boolean } = {},
): Promise<null> =>
  jobWrite(
    request(`/api/assemblies/${assemblyId}/shapes/${shapeIndex}/mark`, {
      method: 'POST',
      body: JSON.stringify({ unsend }),
    }),
  )

/**
 * Unmark a shape's part, in Plan Part only: a body again, not quoted, its inputs and plan kept for
 * when it is marked again. Refused as `markShape` is.
 */
export const unmarkShape = (
  assemblyId: string,
  shapeIndex: number,
  { unsend = false }: { unsend?: boolean } = {},
): Promise<null> =>
  jobWrite(
    request(`/api/assemblies/${assemblyId}/shapes/${shapeIndex}/unmark`, {
      method: 'POST',
      body: JSON.stringify({ unsend }),
    }),
  )

/**
 * Mark every shape of an assembly's file a part, in Plan Part only, a shape Toolpath made no part of
 * passed over. Refused as `markShape` is.
 */
export const markAllShapes = (
  assemblyId: string,
  { unsend = false }: { unsend?: boolean } = {},
): Promise<null> =>
  jobWrite(
    request(`/api/assemblies/${assemblyId}/shapes/mark-all`, {
      method: 'POST',
      body: JSON.stringify({ unsend }),
    }),
  )

/** One body of an assembly's file, as a stock body is chosen from. */
export interface AssemblyBody {
  index: number
  /** Its shape's name, as its part is named: every body of a shape shares it. */
  name: string
  /** Which of the file's shapes it is, as the parts number them. */
  shapeIndex: number | null
  /** The part of its shape, if the assembly has one. */
  partId: string | null
  /**
   * Its shape marked a part by the shop: it has a part, not flagged `unmarked`. A shape not marked
   * is a body, not quoted, though it may still be another part's stock.
   */
  marked: boolean
  /** Toolpath made a part of its shape, or it has one: it can be marked. */
  made: boolean
  /** The part made from this very body, which can't be its own stock. */
  ownPartId: string | null
  /** The part cut from it: one at most (a body is stock for one part), or none. */
  stockFor: Array<string>
  /** Where each copy of it sits in the file (mm), in the file's order: at least one. */
  placements: Array<Axis2>
  /** Where its shape's display mesh stands: drawn from
   * `/api/assemblies/:id/shapes/:shapeIndex/mesh` once `ready`. */
  meshStatus: MeshStatus | null
  /** The job its shape's display mesh was asked as: a mesh asked again is another mesh. */
  meshJobId: string | null
}

/**
 * Where a shape's display mesh stands: asked and not landed, landed, failed, or none to be had (the
 * file was not meshed); null for a shape never asked.
 */
export type MeshStatus = 'pending' | 'ready' | 'failed' | 'none'

/** The bodies of an assembly's file, read fresh from Toolpath; none for a part of no file. */
export const fetchAssemblyBodies = async (
  assemblyId: string,
  signal?: AbortSignal,
): Promise<Array<AssemblyBody>> =>
  (
    await request<{ bodies: Array<AssemblyBody> }>(`/api/assemblies/${assemblyId}/bodies`, {
      signal: signal ?? null,
    })
  ).bodies

/** Where a shape's display mesh is served, once its `meshStatus` is `ready`: its identity here. */
export const shapeMeshPath = (assemblyId: string, shapeIndex: number): string =>
  `/api/assemblies/${assemblyId}/shapes/${shapeIndex}/mesh`

/**
 * A shape's display mesh as Toolpath gives it: a presigned GLB, good for fifteen minutes, with the
 * counts and face spans the viewer draws and picks it by (`displayMeshModel`).
 */
export interface ShapeMesh {
  meshGlbUrl: string
  meshPointCount: number
  meshTriangleCount: number
  faceTriangleCounts: Array<number> | null
}

/** A shape's display mesh, from its path (`shapeMeshPath`). */
export const fetchShapeMesh = (path: string, signal?: AbortSignal): Promise<ShapeMesh> =>
  request(path, { signal: signal ?? null })

/** A part's uploaded CAD file. Fetched, not linked, so a refusal shows as a toast. */
export const fetchPartSource = async (partId: string): Promise<Blob> =>
  (
    await requestFile(
      `/api/parts/${partId}/source`,
      {},
      'Could not download the CAD file. Try again.',
    )
  ).blob()

/** Address a quote to a different customer. */
export const setQuoteCustomer = (
  quoteId: string,
  customerId: string,
): Promise<{ customerId: string }> =>
  request(`/api/quotes/${quoteId}/customer`, {
    method: 'PUT',
    body: JSON.stringify({ customerId }),
  })

/** Set or clear a quote's reference. `null` leaves it unnumbered. */
export const setQuoteReference = (
  quoteId: string,
  reference: string | null,
): Promise<{ reference: string | null }> =>
  request(`/api/quotes/${quoteId}/reference`, {
    method: 'PUT',
    body: JSON.stringify({ reference }),
  })

/** Set or clear a quote's due date. `null` clears it. */
export const setQuoteDueDate = (
  quoteId: string,
  dueAt: string | null,
): Promise<{ dueAt: string | null }> =>
  request(`/api/quotes/${quoteId}/due`, { method: 'PUT', body: JSON.stringify({ dueAt }) })

/** Set or clear the last day a quote's offer stands. `null` clears it: the offer has no end. */
export const setQuoteExpiry = (
  quoteId: string,
  expiresAt: string | null,
): Promise<{ expiresAt: string | null }> =>
  request(`/api/quotes/${quoteId}/expires`, {
    method: 'PUT',
    body: JSON.stringify({ expiresAt }),
  })

/**
 * Move a quote's stage. Won by hand also keeps the option the customer chose of every part
 * (`selection`); without one, where a line has more than one option, the server answers 409
 * `choice_needed` with what is offered ({@link wonChoiceNeeded}).
 */
export const setQuoteStage = (
  quoteId: string,
  stage: 'open' | 'estimated' | 'sent' | 'won' | 'lost',
  /** The revision on screen, refused as superseded once another is open; null moves the open one. */
  revisionId: string | null,
  selection?: PaySelection,
): Promise<{ saved: true }> =>
  request(`/api/quotes/${quoteId}/stage`, {
    method: 'PUT',
    body: JSON.stringify({ stage, revisionId, selection }),
  })

/** What a quote offers, sent back when marking it won needs the customer's choice named. */
export interface WonChoice {
  currency: string
  lines: Array<CustomerLine>
}

/** The offer a refused Won carries, or null for any other failure. */
export const wonChoiceNeeded = (error: unknown): WonChoice | null => {
  if (!(error instanceof ApiError) || error.body?.error !== 'choice_needed') {
    return null
  }
  const { currency, lines } = error.body
  return typeof currency === 'string' && Array.isArray(lines)
    ? // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the server's choice_needed answer carries its customer lines; there is no runtime schema for them
      { currency, lines: lines as Array<CustomerLine> }
    : null
}

// ---- Part estimates ----

/*
  A workspace's settings — its machines, materials, tool libraries and estimate profiles.

  Numbers arrive as numbers: the columns behind them are `numeric` and the driver hands those
  back as strings, which the server parses once so nothing here has to remember to.
*/

/** A machine a shop runs parts on: how fast its spindle turns, and how long it changes tools in. */
export interface MachineProfileSummary {
  id: string
  name: string
  /** The spindle's top speed, in revolutions per minute. */
  maxRpm: number
  /** How long the machine takes to change tools, added to each action that needs one. */
  toolChangeSeconds: number
  /** The processes it runs (`MACHINE_PROCESSES`: 3 axis and 3+2), each once, at least one. */
  processes: Array<MachineProcess>
  /** How far it tilts for 3+2, degrees, above 0 and at most 180; null where it does not run 3+2. */
  maxTiltDeg: number | null
}

/**
 * A machine as its editor saves it. Without `processes` and `maxTiltDeg` a new machine runs 3 axis
 * and 3+2 tilting 90° and a saved one keeps its own; either left out is then the saved one's. An
 * empty or unknown list is 400 `invalid_processes`; with 3+2 on, a tilt not above 0 and at most 180
 * is 400 `invalid_tilt`; with it off, the tilt is stored as null.
 */
export type MachineProfileInput = Omit<MachineProfileSummary, 'id' | 'processes' | 'maxTiltDeg'> &
  Partial<Pick<MachineProfileSummary, 'processes' | 'maxTiltDeg'>>

/** How a quote is priced: the shop's rates. What its stock costs is its material's. */
export interface EstimateProfileSummary {
  id: string
  name: string
  machiningRatePerHour: number
  feedOverride: number
  /** A part's one-time NRE, whatever the quantity. */
  nre: number
  setupCost: number
  /** The email template its quotes are sent with, or null for the workspace's default. */
  templateId: string | null
  /** Its delivery options: what new quotes start with, and what a quote's checklist offers. */
  deliveries: ProfileDeliveries
  defaultLineItems?: Array<ProfileLineItem>
}

/**
 * A material a shop quotes in: the family it machines as — an ISO 513 class, which names the
 * kernel's feeds-and-speeds chart — and what its stock costs and weighs.
 */
export interface MaterialSummary {
  id: string
  name: string
  /** The ISO 513 class (a {@link MaterialClass} code) it machines as. */
  family: string
  /** Price per kilogram, in the workspace's currency. Material is bought by weight. */
  pricePerKg: number
  /** Kilograms per cubic metre — 2700 for 6061 — which is what turns a part's size into kilograms. */
  density: number
  /** The system its price and density are entered in; both stay canonical. */
  units: Units
}

export type MaterialInput = Omit<MaterialSummary, 'id'>

export type EstimateProfileInput = Omit<EstimateProfileSummary, 'id' | 'feedOverride'> & {
  feedOverride?: number
}

/** A process a delete would take with it (409 `used_by_processes`), as its confirmation lists it. */
export interface UsingProcess {
  id: string
  name: string
  isDefault: boolean
}

/**
 * A delete that may be refused 409 `used_by_processes`: sent again with
 * `{ deleteProcesses: [ids] }`, the processes the person confirmed deleting too
 * (`withProcessesRetry`). The server deletes them only while they are all that use it.
 */
const deleteWithProcesses = (path: string, deleteProcesses: ReadonlyArray<string>): Promise<void> =>
  request(path, {
    method: 'DELETE',
    ...(deleteProcesses.length > 0 ? { body: JSON.stringify({ deleteProcesses }) } : {}),
  })

/** The four requests one kind of profile is edited through. */
const profileApi = <Summary, Input>(path: string) => ({
  list: async (): Promise<Array<Summary>> =>
    (await request<{ profiles: Array<Summary> }>(path)).profiles,
  create: (input: Input): Promise<Summary> =>
    request(path, { method: 'POST', body: JSON.stringify(input) }),
  update: (id: string, input: Input): Promise<Summary> =>
    request(`${path}/${id}`, { method: 'PATCH', body: JSON.stringify(input) }),
  remove: (id: string, deleteProcesses: ReadonlyArray<string> = []): Promise<void> =>
    deleteWithProcesses(`${path}/${id}`, deleteProcesses),
})

export type ProfileApi<Summary, Input> = ReturnType<typeof profileApi<Summary, Input>>

export const estimateProfileApi = profileApi<EstimateProfileSummary, EstimateProfileInput>(
  '/api/estimate-profiles',
)

export type { StockProfileInput, StockProfileSummary } from './plan/plan-draft'
export const stockProfileApi = profileApi<StockProfileSummary, StockProfileInput>(
  '/api/stock-profiles',
)

/** How a shop's tools are synthesized: which families, sized in which systems, within which bounds. */
export interface ImplicitToolLibrarySummary {
  id: string
  name: string
  settings: ImplicitToolLibrarySettings
  /**
   * The workspace's fallback library: planned last behind uploaded libraries, and what a crib
   * starts on where none is meant for the material. One per workspace; editable, not deletable.
   */
  isFallback: boolean
  /** The material families it is meant for — ISO 513 classes. Empty is every material. */
  materialFamilies: Array<string>
  /** Its own tool list per material family; a family with none uses `settings`. */
  materialSettings: MaterialToolSettings
}

export type ImplicitToolLibraryInput = Omit<ImplicitToolLibrarySummary, 'id' | 'isFallback'>

export const implicitToolLibraryApi = profileApi<
  ImplicitToolLibrarySummary,
  ImplicitToolLibraryInput
>('/api/implicit-tool-libraries')

/**
 * A shop's own tools: an uploaded Fusion tool library, its tools read, not edited, here. Every file
 * uploaded for it is a numbered version, never changed; a crib names a version by its id.
 */
export interface ExplicitToolLibrarySummary {
  id: string
  name: string
  /** Deleted by the shop: offered nowhere, but still in effect for a crib that names a version of it. */
  deleted: boolean
  /** The version uploaded last: what a crib adding the library takes. */
  latest: {
    id: string
    number: number
    /** The file it was uploaded from. */
    filename: string
    /** Bytes stored, minified. */
    sizeBytes: number
    toolCount: number
    createdAt: string
  }
  /** Every version, by number: what a crib entry naming an older one reads as. */
  versions: Array<ExplicitToolLibraryVersionSummary>
}

/** One version of an uploaded library, as a crib entry names it. */
export interface ExplicitToolLibraryVersionSummary {
  id: string
  number: number
  toolCount: number
}

const EXPLICIT_TOOL_LIBRARIES = '/api/explicit-tool-libraries'

/** A Fusion library file as an upload sends it: multipart, the browser naming its boundary. */
const libraryForm = (file: File, name?: string): FormData => {
  const form = new FormData()
  if (name !== undefined) {
    form.set('name', name)
  }
  form.set('file', file)
  return form
}

export const explicitToolLibraryApi = {
  list: async (): Promise<Array<ExplicitToolLibrarySummary>> =>
    (await request<{ profiles: Array<ExplicitToolLibrarySummary> }>(EXPLICIT_TOOL_LIBRARIES))
      .profiles,
  upload: (name: string, file: File): Promise<ExplicitToolLibrarySummary> =>
    request(EXPLICIT_TOOL_LIBRARIES, { method: 'POST', body: libraryForm(file, name) }),
  addVersion: (id: string, file: File): Promise<ExplicitToolLibrarySummary> =>
    request(`${EXPLICIT_TOOL_LIBRARIES}/${id}/versions`, {
      method: 'POST',
      body: libraryForm(file),
    }),
  rename: (id: string, name: string): Promise<ExplicitToolLibrarySummary> =>
    request(`${EXPLICIT_TOOL_LIBRARIES}/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ name }),
    }),
  remove: (id: string, deleteProcesses: ReadonlyArray<string> = []): Promise<void> =>
    deleteWithProcesses(`${EXPLICIT_TOOL_LIBRARIES}/${id}`, deleteProcesses),
}

export const materialApi = profileApi<MaterialSummary, MaterialInput>('/api/materials')

export const machineProfileApi = profileApi<MachineProfileSummary, MachineProfileInput>(
  '/api/machine-profiles',
)

/** A named set of DFM flag rules, each tagged with its materials. See `common/dfm-rules.ts`. */
export interface DfmRuleSetSummary extends DfmRuleSetFields {
  id: string
}

export type DfmRuleSetInput = DfmRuleSetFields

export const dfmRuleSetApi = profileApi<DfmRuleSetSummary, DfmRuleSetInput>('/api/dfm-rule-sets')

/** A process as its dialog saves it: a part's starting settings, named, and whether it is default. */
export interface ProcessInput extends ProcessSettings {
  name: string
  /**
   * What new uploads start with. At most one per workspace; a workspace may have none. Left out of
   * an edit, it stays as saved, so a dialog opened before another process was made the default does
   * not undo that.
   */
  isDefault?: boolean
}

/** The names a process's settings read as in its row; a setting it leaves unset is null or empty. */
export interface ProcessNames {
  material: string | null
  machine: string | null
  /** Its crib's implicit libraries, in its order. */
  implicitLibraries: Array<string>
  /** How many uploaded libraries its crib names. */
  explicitLibraries: number
  stock: string | null
  dfmRuleSets: Array<string>
}

export interface ProcessSummary extends ProcessInput {
  id: string
  isDefault: boolean
  names: ProcessNames
}

export const processApi = profileApi<ProcessSummary, ProcessInput>('/api/processes')

/**
 * Make a process the workspace's default, the one before it no longer, or leave the workspace with
 * none.
 */
export const setProcessDefault = (id: string, isDefault: boolean): Promise<ProcessSummary> =>
  request(`/api/processes/${id}/default`, {
    method: 'PUT',
    body: JSON.stringify({ isDefault }),
  })

export const fetchTemplates = async (): Promise<Array<QuoteTemplateSummary>> =>
  (await request<{ templates: Array<QuoteTemplateSummary> }>('/api/templates')).templates

export const previewEmailTemplate = (
  config: QuoteTemplateInput['config'],
  scenario: 'single' | 'byQuantity' = 'single',
): Promise<{ html: string; subject: string }> =>
  request('/api/templates/preview/email', {
    method: 'POST',
    body: JSON.stringify({ config, scenario }),
  })

export const previewPdfTemplate = (
  config: QuoteTemplateInput['config'],
  scenario: 'single' | 'byQuantity' = 'single',
): Promise<Blob> =>
  requestBlob('/api/templates/preview/pdf', {
    method: 'POST',
    body: JSON.stringify({ config, scenario }),
  })

export const createTemplate = (input: QuoteTemplateInput): Promise<QuoteTemplateSummary> =>
  request('/api/templates', { method: 'POST', body: JSON.stringify(input) })

export const updateTemplate = (
  id: string,
  input: QuoteTemplateInput,
): Promise<QuoteTemplateSummary> =>
  request(`/api/templates/${id}`, { method: 'PATCH', body: JSON.stringify(input) })

export const deleteTemplate = (id: string): Promise<void> =>
  request(`/api/templates/${id}`, { method: 'DELETE' })

export const fetchBrandSettings = (): Promise<BrandSettings> => request('/api/templates/brand')

export const saveBrandSettings = (
  fields: Pick<BrandSettings, 'senderEmail'>,
): Promise<BrandSettings> =>
  request('/api/templates/brand', { method: 'PUT', body: JSON.stringify(fields) })

export const uploadBrandLogo = (logo: File): Promise<{ hasLogo: true; logoMime: string }> => {
  const form = new FormData()
  form.set('logo', logo)
  return request('/api/templates/brand/logo', { method: 'PUT', body: form })
}

export const deleteBrandLogo = (): Promise<void> =>
  request('/api/templates/brand/logo', { method: 'DELETE' })

/** The logo is fetched as bytes because an `<img>` element cannot attach the API-key header. */
export const fetchBrandLogo = async (): Promise<Blob | null> => {
  const response = await appFetch('/api/templates/brand/logo', { cache: 'no-store' })
  return response.ok ? response.blob() : null
}

export const exportQuotePdf = (
  quoteId: string,
  revisionId: string,
  templateId: string,
): Promise<Blob> =>
  requestBlob(`/api/quotes/${quoteId}/pdf`, {
    method: 'POST',
    body: JSON.stringify({ revisionId, templateId }),
  })

/** A won revision's packing slip: the options its customer chose, without prices. */
/** A packing slip's PDF, with the name the server saves it under. */
export interface PackingSlipFile {
  blob: Blob
  filename: string
}

export const exportPackingSlip = async (
  quoteId: string,
  revisionId: string,
  layout: PackingSlipLayout,
): Promise<PackingSlipFile> => {
  const response = await requestFile(`/api/quotes/${quoteId}/packing-slip`, {
    method: 'POST',
    body: JSON.stringify({ revisionId, layout }),
  })
  return {
    blob: await response.blob(),
    filename: attachmentName(response.headers.get('content-disposition'), 'packing-slip.pdf'),
  }
}

export interface EmailExport {
  subject: string
  html: string
  text: string
  /** Whether this server's mailer delivers: false where sending only logs. */
  delivers: boolean
}

export const exportQuoteEmail = (
  quoteId: string,
  revisionId: string,
  templateId: string,
): Promise<EmailExport> =>
  request(`/api/quotes/${quoteId}/email-export`, {
    method: 'POST',
    body: JSON.stringify({ revisionId, templateId }),
  })

export const sendQuoteEmail = (
  quoteId: string,
  revisionId: string,
  templateId: string,
): Promise<{ sent: true; markedSent: true }> =>
  request(`/api/quotes/${quoteId}/email-send`, {
    method: 'POST',
    body: JSON.stringify({ revisionId, templateId }),
  })

/** The stored edit document for one part, plus the cached analysis it was made against. */
export interface EstimateStatePayload {
  artifactRun?: CalculationRun | null
  revisionId?: string
  /** Its stock: a policy, or the body of its file it is cut from (`policy.mode` 'body'). */
  stock: StockState
  /**
   * With a stock body, the size (mm) of the assembly's part of its shape — what the material is
   * priced from (`bodyBlockOf`) — or null where that part is not measured yet.
   */
  stockBodySizeMm?: { length: number; width: number; height: number } | null
  /** How many assemblies are quoted: what a quantity edit changes. */
  assemblyQuantity: number
  /** The part's count per assembly; 0 is a part not made. */
  count: number
  /** The pieces the estimate is priced for: assemblies × count. Never sent back. */
  quantity: number
  patches: Record<string, unknown>
  feedOverride: number | null
  userLines: Array<unknown>
  /** The profile rows already applied to this part. */
  defaultLineItems?: Array<ProfileLineItem>
  baseline: Record<string, unknown> | null
  baselineFetchedAt: string | null
  completedAt: string | null
  locked: boolean
  /**
   * The part's bounding box in millimetres, or null before the analysis has measured one.
   *
   * What the stock line weighs — the block the part is cut from, at its material's density.
   */
  sizeMm: { length: number; width: number; height: number } | null
  /**
   * The estimate profile it is priced at — its own, or else its quote's — or null for the default
   * rates.
   */
  estimateProfile: EstimateProfileSummary | null
  /** Its own estimate profile, in place of its quote's, or null where it follows the quote's. */
  ownEstimateProfileId: string | null
  /** Its saved options, or null until first saved: it then reads its starting offer (`offerOf`). */
  offer: PartOffer | null
  /** Where its assembly's deliveries are set, or null while nobody has been asked. */
  deliveryMode: DeliveryMode | null
  /** What it is cut from, or null when it has none and plans as the kernel's default. */
  material: MaterialSummary | null
  /** The machine it runs on, or null when it has none and takes the default tool change time. */
  machineProfile: MachineProfileSummary | null
  /** How long a tool change takes on each machine its setups run on, by the machine's id. */
  toolChangeSecondsByMachine?: Record<string, number> | undefined
  /** Its tool crib: the tool libraries its tools come from. */
  toolCrib: ToolCrib
  /** The workspace's currency, which every price on the part is in. */
  currency: string
  /** The system its tools come in — its tool crib's — which its page opens in. */
  toolUnits: Units | null
  /** Where the part stands: what the page shows and allows. */
  state: PartState
  /** Its DFM flags as last checked, and whether the rules changed since; null if never checked. */
  dfm: PartDfmView | null
}

/** A part's DFM flags, and whether the shop's rules have changed since they were found. */
export type PartDfmView = PartDfm & { stale: boolean }

/**
 * Check a part's DFM flags again against the rules now, and the time they add. Nothing is planned or
 * billed. Answers the part's estimate as it now stands. A changed price on a sent quote answers 409
 * `would_unsend` unless `unsend` says go ahead.
 */
export const recheckPartDfm = (
  partId: string,
  { unsend = false }: { unsend?: boolean } = {},
): Promise<EstimateStatePayload> =>
  request(`/api/parts/${partId}/dfm/recheck`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ unsend }),
  })

/**
 * Price a part stuck planning without its machining times: `blank`, or from its `previous` times.
 * Times that arrive later are not saved. On a sent quote it answers `would_unsend` until sent
 * again with `unsend` (`withUnsendRetry`).
 */
export const estimateWithoutTimes = (
  partId: string,
  source: 'blank' | 'previous',
  { unsend = false }: { unsend?: boolean } = {},
): Promise<EstimateStatePayload> =>
  request(`/api/parts/${partId}/estimate-without-plan`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ source, unsend }),
  })

export const fetchPartEstimate = (
  partId: string,
  signal?: AbortSignal,
): Promise<EstimateStatePayload> =>
  request(`/api/parts/${partId}/estimate`, { signal: signal ?? null })

/**
 * Save the estimate.
 *
 * Whole fields, not deltas: the browser holds the edit document and sends what it has, because a
 * line reset to its baseline is the *absence* of a patch and a merge could never express that.
 */
export const savePartEstimate = (
  partId: string,
  input: {
    patches?: Record<string, unknown>
    feedOverride?: number | null
    userLines?: Array<unknown>
    /** The part's own estimate profile, or null to follow its quote's. */
    estimateProfileId?: string | null
  },
): Promise<EstimateStatePayload> =>
  request(`/api/parts/${partId}/estimate`, { method: 'PUT', body: JSON.stringify(input) })

/** A part's offer as a save sends it: the offer, and the `revision` it was edited from. */
export interface OfferWrite {
  offer: PartOffer
  /** The stored offer's `revision`, or null where the part had only its starting offer. */
  basedOn: number | null
}

/**
 * Save one part's options. Answers the stored offer; 409 `offer_changed` where another window
 * saved the part first, and `locked` on a revision closed to editing.
 */
export const savePartOffer = (partId: string, write: OfferWrite): Promise<{ offer: PartOffer }> =>
  request(`/api/parts/${partId}/offer`, { method: 'PUT', body: JSON.stringify(write) })

/** Save several parts of one assembly, and its delivery mode, all or nothing. */
export const saveAssemblyOffers = (
  assemblyId: string,
  write: { deliveryMode?: DeliveryMode; offers: Record<string, OfferWrite> },
): Promise<{ deliveryMode: DeliveryMode | null; offers: Record<string, PartOffer> }> =>
  request(`/api/assemblies/${assemblyId}/offers`, { method: 'PUT', body: JSON.stringify(write) })

/**
 * Send a plan Toolpath refused or lost again (billed): the job the quote’s stream follows, or null
 * when its times are of its inputs already and nothing was sent.
 */
export const retryPart = (partId: string): Promise<{ jobId: string } | null> =>
  jobWrite(request(`/api/parts/${partId}/retry`, { method: 'POST' }))

/**
 * The part's analysis report, as `@toolpath/viewer` wants it.
 *
 * Typed `unknown` on purpose: `EnginePart` validates the report itself and throws on a malformed
 * or too-old one, so narrowing it here would only be this app claiming a guarantee it cannot make.
 * Proxied through this server because the API key is the credential and the Engine API's CORS is
 * per-key; the mesh URLs inside are presigned and are fetched by the browser directly.
 */
export const fetchPartReport = (partId: string, signal?: AbortSignal): Promise<unknown> =>
  request(`/api/parts/${partId}/report`, { signal: signal ?? null })

/**
 * Have Toolpath analyze the part from directions it has not analyzed, so a folder can face one:
 * usually one the report's `discoveredDirections` serves, exactly as served, but any unit vector
 * read off the part is taken (spec D-49); a near copy of a direction the part has, not it exactly,
 * is refused (`near_known`). Pending while Toolpath
 * analyzes them — the part's `directionsPending` says when it is done, and its report then has
 * their features — or not, when there was nothing left to analyze.
 */
export const requestDirections = (
  partId: string,
  directions: ReadonlyArray<PlanDirection>,
): Promise<{ directionsPending: boolean }> =>
  request(`/api/parts/${partId}/directions`, {
    method: 'POST',
    body: JSON.stringify({ directions }),
  })

/**
 * Have Toolpath analyze the part for its 3+2 setups' machines, the largest tilt among
 * `machineProfileIds`, so their checklists offer the features of the directions those machines
 * tilt to. The answer names the tilt the server resolved (`maxTiltDeg`), whether the part's report
 * is read for it or more already (`covered`), and whether an analysis was sent for it (`sent`):
 * then the part's `directionsPending` says when it is done, and its report serves that tilt. Not
 * sent and not covered, another analysis is pending first: asked again once it lands.
 */
export const requestTilt = (
  partId: string,
  machineProfileIds: ReadonlyArray<string>,
): Promise<TiltAnswer> =>
  request(`/api/parts/${partId}/tilt`, {
    method: 'POST',
    body: JSON.stringify({ machineProfileIds }),
  })

/** A part as the quote's stream tells it: stage, state, its plan and estimate, size readiness, stock write version, directions and early plan. */
export interface QuotePartEvent {
  partId: string
  stage: PartStage
  state: PartState
  plan: ArtifactState
  estimate: ArtifactState
  sized: boolean
  stockVersion: number
  directionsPending: boolean
  directionsVersion: number
  planned: boolean
  /** What its calculated results are of (`PartSummary.resultsVersion`); null where not known. */
  resultsVersion: string | null
}

/**
 * An assembly as the quote's stream tells it: its stage, approval, quantity and No quote, and each
 * of its parts with its count — a part the page does not hold yet among them.
 */
export interface QuoteAssemblyEvent {
  assemblyId: string
  stage: PartStage
  approved: boolean
  quantity: number
  noQuote: boolean
  /** Each part with its count, and whether the shop has marked it. */
  parts: Array<{ partId: string; count: number; marked: boolean }>
  /** Each shape of its file, with where its display mesh stands: news as one lands. */
  meshes: Array<{ shapeIndex: number; meshStatus: MeshStatus | null }>
}

/** What the quote's stream sends, by the SSE event it came as. */
export type QuoteStreamEvent =
  | { event: 'part'; data: QuotePartEvent }
  | { event: 'assembly'; data: QuoteAssemblyEvent }

/**
 * Follow every part and assembly on these revisions as the server moves them on, until the stream
 * is closed: each once when it opens, then again whenever it changes. A quote's page follows its
 * revision; the dashboard, every quote it lists. Read with `fetch` rather than an `EventSource`,
 * which cannot send the key. `onAlive` hears everything the stream sends, its keepalives too.
 */
export const streamRevisionParts = async (
  revisionIds: ReadonlyArray<string>,
  onEvent: (event: QuoteStreamEvent) => void,
  signal: AbortSignal,
  onAlive: () => void,
): Promise<void> => {
  const response = await appFetch(
    `/api/events?revisions=${revisionIds.map(encodeURIComponent).join(',')}`,
    { headers: { accept: 'text/event-stream' }, signal },
  )
  if (!response.ok || !response.body) {
    throw new ApiError('Could not follow this part’s progress.', response.status)
  }
  await readEvents(
    response.body,
    (event) => {
      if (event.event === 'part') {
        const data: unknown = JSON.parse(event.data)
        // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the server's own event stream sends its part events in this shape; there is no runtime schema for them
        onEvent({ event: 'part', data: data as QuotePartEvent })
      } else if (event.event === 'assembly') {
        const data: unknown = JSON.parse(event.data)
        // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the server's own event stream sends its assembly events in this shape; there is no runtime schema for them
        onEvent({ event: 'assembly', data: data as QuoteAssemblyEvent })
      }
    },
    signal,
    onAlive,
  )
}

const jobWriteListeners = new Set<() => void>()

/**
 * Hear each write from this tab that can send a job succeed; returns the unsubscribe. An open
 * stream finds a new job only at its next look at the parts, but a stream opened after the write
 * follows it from the start, because each such write answers only once its job is sent.
 */
export const onJobWrite = (listener: () => void): (() => void) => {
  jobWriteListeners.add(listener)
  return () => {
    jobWriteListeners.delete(listener)
  }
}

/** A write that can send a job: its answer, after telling `onJobWrite`'s listeners it succeeded. */
const jobWrite = async <T>(write: Promise<T>): Promise<T> => {
  const answer = await write
  for (const listener of jobWriteListeners) {
    listener()
  }
  return answer
}

/**
 * The part's plan as the server plans it: its `setups` and `mayAddSetups` as saved (`stated` where
 * it has a setup), a draft saved before them upgraded (`upgradeDraft`), or — none saved, or
 * `unreadable` — no setups, Toolpath free to add them: the part is then planned with its own
 * machine and crib, and its `mayAddSetups` is false, for the setups a person adds to it.
 */
export const fetchPlanDraft = (partId: string, signal?: AbortSignal): Promise<PlanDraft> =>
  request(`/api/parts/${partId}/plan`, signal ? { signal } : {})

/**
 * Save the part's plan as edited. 400 `invalid_plan` for a plan that can't be read,
 * `unknown_machine` for setups naming a machine that is not the workspace's, and
 * `machine_lacks_process` for setups whose machine can't run their process: each with those
 * `setups` (`{ id, name }`).
 */
export const savePlanDraft = (
  partId: string,
  /** Its setups, done faces and inputs, and the kernel whose tags its pins name. */
  draft: Pick<
    PlanDraft,
    | 'setups'
    | 'mayAddSetups'
    | 'done'
    | 'doneKernel'
    | 'threads'
    | 'inputs'
    | 'holeSplits'
    | 'kernelVersion'
    | 'version'
  >,
  /**
   * `unsend` says yes to unsending a sent quote whose offer the change moves — without it that
   * answers 409 `would_unsend`.
   */
  { unsend = false }: { unsend?: boolean } = {},
): Promise<PlanDraft & { stage: PartStage; blocked?: ApplyBlocked }> =>
  jobWrite(
    request(`/api/parts/${partId}/plan`, {
      method: 'PUT',
      body: JSON.stringify({ ...draft, unsend }),
    }),
  )

/**
 * The part that kept an assembly in Plan Part though an Apply went in — another part's state refused
 * the move — and why, naming it.
 */
export interface ApplyBlocked {
  partId: string
  message: string
}

/** One part's plan as an assembly's Apply sends it. */
export type AssemblyApplyPart = Pick<
  PlanDraft,
  | 'setups'
  | 'mayAddSetups'
  | 'done'
  | 'doneKernel'
  | 'threads'
  | 'inputs'
  | 'holeSplits'
  | 'kernelVersion'
  | 'version'
> & { partId: string }

/**
 * Apply every part of an assembly with edits held, all or nothing, in one write: the assembly moves
 * on to Review Plan once, unless every part applied is counted 0, or another part's state keeps it
 * in Plan Part (`blocked`, the edits applied all the same). Refused, nothing is applied, the
 * assembly stays in Plan Part, and the error's message names the part (its `partId` beside it).
 * `unsend` as {@link savePlanDraft}'s, asked once for every part.
 */
export const applyAssemblyPlans = (
  assemblyId: string,
  parts: ReadonlyArray<AssemblyApplyPart>,
  { unsend = false }: { unsend?: boolean } = {},
): Promise<{
  stage: PartStage
  parts: Array<PlanDraft & { partId: string }>
  blocked?: ApplyBlocked
}> =>
  jobWrite(
    request(`/api/assemblies/${assemblyId}/apply`, {
      method: 'POST',
      body: JSON.stringify({ parts, unsend }),
    }),
  )

/**
 * Have Toolpath plan the part again as its inputs now stand, from the Plan page: the job the
 * quote's stream follows. 409 `unchanged` when its times are of them already, `busy` while a run
 * is on its way.
 */
export const recalculatePartPlan = (partId: string): Promise<{ jobId: string }> =>
  jobWrite(request(`/api/parts/${partId}/plan/recalculate`, { method: 'POST' }))

/** Toolpath's plan for a part — its setups, their directions and features. 404 `not_planned` until it has one. */
export const fetchEnginePlan = (
  partId: string,
  signal?: AbortSignal,
): Promise<EnginePlanWithLibraries> =>
  request(`/api/parts/${partId}/engine-plan`, { signal: signal ?? null })

/**
 * What the Plan page's debug panel reads of a part (`?debug=true`): where it stands, and the
 * stamps that decide it — fingerprints, run, baseline, draft and jobs.
 */
export interface PartDebug {
  stage: PartStage
  pipeline: PartPipeline
  pipelineError: string | null
  state: PartState
  plan: ArtifactState
  estimate: ArtifactState
  planned: boolean
  fingerprints: {
    current: string
    run: string | null
    baseline: string | null
    withoutPlan: boolean | null
    planId: string | null
  }
  draft: { version: number; changed: boolean; kernelVersion: string | null } | null
  jobs: {
    plannedJobId: string | null
    pipelineJobId: string | null
    planJobId: string | null
    analysisJobId: string | null
    directionsJobId: string | null
  }
}

/** The part's debug facts, read fresh. */
export const fetchPartDebug = (partId: string): Promise<PartDebug> =>
  request(`/api/parts/${partId}/debug`)

/** Every feature's sheet, by lower-cased tag: hole labels on the plan page, and the Feature section's details. */
export const fetchFeatureSheets = (
  partId: string,
  signal?: AbortSignal,
): Promise<{ sheets: FeatureSheets }> =>
  request(`/api/parts/${partId}/feature-sheets`, { signal: signal ?? null })

/**
 * One feature's datasheet as Toolpath sent it, or null where it sent none — a feature of a plan made
 * before Toolpath measured its features, or one it refused, among them — what the plan page's
 * feature details and the viewer's Tools read. 404 `not_analyzed` where the part has no analysis
 * to read.
 */
export const fetchFeatureDatasheet = (
  partId: string,
  tag: string,
  init: RequestInit = {},
): Promise<{ datasheet: unknown }> =>
  request(`/api/parts/${partId}/features/${encodeURIComponent(tag)}/datasheet`, init)

/**
 * Where to fetch a part's display mesh.
 *
 * The shape without the analysis, which is what lets the viewer draw a part that is still being
 * planned. A presigned URL rather than the bytes: the browser fetches the GLB from object storage
 * directly, and the link is good for fifteen minutes — far longer than the wait it covers.
 */
export const fetchPartMesh = (
  partId: string,
  signal?: AbortSignal,
): Promise<{ meshGlbUrl: string }> =>
  request(`/api/parts/${partId}/mesh`, { signal: signal ?? null })

/**
 * One action's cut path, as the server relays it from the Engine.
 *
 * `points` is a flat `[x0, y0, z0, x1, …]` in millimetres, in part coordinates — the space the part
 * mesh is drawn in. `sections` tile the path in order — each names the move kind of the points
 * from index `start` to `end`, as Engine names it (see the server's `ActionToolpath`).
 */
export interface ActionToolpath {
  points: Array<number>
  sections: Array<{ start: number; end: number; kind: string }>
}

/**
 * One action's toolpath geometry, to draw over the part — or null when it has none.
 *
 * A 404 is the ordinary "no path" answer: an action that was refused or cuts nothing, or a part whose
 * toolpaths were never calculated. It resolves to null so the viewer simply draws no overlay;
 * anything else propagates as an error.
 */
export const fetchActionToolpath = async (
  partId: string,
  actionId: string,
  run: CalculationRun | null = null,
  signal?: AbortSignal,
): Promise<ActionToolpath | null> => {
  if (!run) {
    return null
  }
  try {
    return await request<ActionToolpath>(
      `/api/parts/${partId}/toolpath?${playbackQuery(run, actionId)}`,
      signal ? { signal } : {},
    )
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) {
      return null
    }
    throw error
  }
}

/**
 * A part's rendered thumbnail, as bytes.
 *
 * Fetched rather than handed to an `<img src>`, which cannot carry the `Authorization` header the
 * key travels in — the alternative would be putting the key in a query string, where it would end
 * up in history and logs.
 *
 * Fetching costs nothing on a second visit: `fetch` uses the browser's HTTP cache like any other
 * request, and the proxy answers with a year-long `Cache-Control`, so the bytes come back without
 * touching the network. Null when the part has no render yet.
 */
const playbackQuery = (run: CalculationRun, actionId: string | null = null): string => {
  const query = new URLSearchParams({ plan: run.planId, run: run.jobId })
  if (actionId !== null) {
    query.set('action', actionId)
  }
  return query.toString()
}

export const fetchPlaybackArtifacts = async (
  partId: string,
  run: CalculationRun,
  signal?: AbortSignal,
): Promise<PlaybackArtifacts | null> => {
  try {
    return await request(`/api/parts/${partId}/playback-artifacts?${playbackQuery(run)}`, {
      signal: signal ?? null,
    })
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) {
      return null
    }
    throw error
  }
}

/** A run's GLB copy, or null where the run has none. */
const glbBytes = async (path: string, signal?: AbortSignal): Promise<ArrayBuffer | null> => {
  try {
    const blob = await requestBlob(path, { signal: signal ?? null })
    return await blob.arrayBuffer()
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) {
      return null
    }
    throw error
  }
}

export const fetchStockMeshBytes = (
  partId: string,
  run: CalculationRun,
  actionId: string | null,
  signal?: AbortSignal,
): Promise<ArrayBuffer | null> =>
  glbBytes(`/api/parts/${partId}/stock-mesh?${playbackQuery(run, actionId)}`, signal)

/** What holds the part in a setup (by Toolpath's `idx`), as a GLB; null where it has none. */
export const fetchFixtureMeshBytes = (
  partId: string,
  run: CalculationRun,
  setupIdx: number,
  signal?: AbortSignal,
): Promise<ArrayBuffer | null> =>
  glbBytes(`/api/parts/${partId}/fixture-mesh?${playbackQuery(run)}&setup=${setupIdx}`, signal)

export const fetchPartThumbnail = async (partId: string): Promise<Blob | null> => {
  const response = await appFetch(`/api/parts/${partId}/thumbnail`)
  return response.ok ? await response.blob() : null
}

// ---- Paying a quote ----

/** A payment as recorded: when, how much, and exactly what for. */
export interface PaymentReceipt {
  paidAt: string
  amount: number
  currency: string
  /** Each line as charged; the server reads lines kept before assemblies as assemblies of one. */
  lines: Array<ChosenLine>
  charges: Array<PayCharge>
  /** The faster lead time paid for, or null for the standard one. */
  expedite: ChosenExpedite | null
}

/** A payment as the shop's invoice shows it: the receipt, and when the money went back if it did. */
export interface PaymentSummary extends PaymentReceipt {
  refundedAt: string | null
}

/**
 * A purchase order as it is reported: that one arrived, what it was called, when — and the
 * quantities the customer chose with it, priced by the server when it arrived.
 */
export interface PurchaseOrderSummary {
  filename: string
  sizeBytes: number
  uploadedAt: string
  currency: string
  lines: Array<ChosenLine>
  charges: Array<PayCharge>
  /** The faster lead time ordered, or null for the standard one. */
  expedite: ChosenExpedite | null
  total: number
  /** When the shop confirmed it, which won the quote and locked the revision; null until then. */
  confirmedAt: string | null
}

/**
 * Where a revision stands with respect to payment. `paid` outranks everything but `refunded`, a
 * payment the shop gave back; `superseded` is a revision revised since its link went out; `closed` one the shop marked lost; `not_ready` one with
 * a part reopened or unpriced since; `unavailable` an app running without Stripe keys.
 */
export type PayState =
  | { status: 'payable' }
  | { status: 'paid'; receipt: PaymentReceipt }
  | { status: 'refunded'; receipt: PaymentReceipt }
  | { status: 'superseded' }
  | { status: 'closed' }
  /** Past the quote's expiry date, with nothing ordered on it: the offer has run out. */
  | { status: 'expired'; expiresAt: string }
  | { status: 'not_ready' }
  | { status: 'unavailable' }

/** The payment page, whole: the quote as the customer reads it, and whether it can be paid. */
export interface PayableQuote {
  reference: string | null
  createdAt: string
  /** The last day the offer stands, or null when it has no end. */
  expiresAt: string | null
  revisionNumber: number
  from: { name: string | null; address: string | null }
  billTo: { name: string; contact: string | null; address: string | null }
  customerNote: string | null
  currency: string
  /** What the customer is offered: one option to choose on every line, priced by the server. */
  lines: Array<CustomerLine>
  charges: Array<PayCharge>
  state: PayState
  /** How the customer may order now, decided by the server: by card, by purchase order, or both. */
  ways: { card: boolean; purchaseOrder: boolean }
  /** What the browser needs to load Stripe.js, or null when this deployment takes no payments. */
  stripe: { publishableKey: string } | null
  /** Whether to show the shop's logo, from {@link payLogoUrl}. */
  logo: boolean
  /** The purchase order uploaded for this revision, or null when there is none. */
  purchaseOrder: PurchaseOrderSummary | null
}

/*
  The customer's side. These carry no key — a payment link is the whole credential — and the
  bearer header a signed-in shop happens to send along is ignored by the server.
*/

export const fetchPayableQuote = (token: string): Promise<PayableQuote> =>
  request(`/api/pay/${encodeURIComponent(token)}`)

/** The shop's logo on the payment page, which is only there when {@link PayableQuote.logo} says. */
export const payLogoUrl = (token: string): string => `/api/pay/${encodeURIComponent(token)}/logo`

/**
 * The quote as a PDF, with the name the server saves it under. Fetched rather than linked to, so a
 * refusal is shown on the page instead of replacing it.
 */
export const fetchPayQuotePdf = async (
  token: string,
): Promise<{ blob: Blob; filename: string }> => {
  const response = await requestFile(
    `/api/pay/${encodeURIComponent(token)}/pdf`,
    {},
    'Could not download the quote. Try again.',
  )
  return {
    blob: await response.blob(),
    filename: attachmentName(response.headers.get('content-disposition'), 'quote.pdf'),
  }
}

/** Whether a pay request was refused because an option chosen is no longer offered (C-6, C-7). */
export const isIncompleteSelection = (error: unknown): boolean =>
  error instanceof ApiError && error.body?.error === 'incomplete_selection'

/**
 * Open a Checkout Session at the option chosen of every part made. The choices go up, never a
 * total: the server prices them, and answers with the amount it will charge alongside the secret
 * the form mounts on.
 */
export const startPayCheckout = (
  token: string,
  selection: PaySelection,
): Promise<{ clientSecret: string; amount: number; currency: string }> =>
  request(`/api/pay/${encodeURIComponent(token)}/checkout`, {
    method: 'POST',
    body: JSON.stringify({ selection }),
  })

/**
 * Report that the form finished, and learn where the quote now stands — and whether a payment
 * was refunded because the quote was already paid, or changed while the form was open.
 */
export const completePayCheckout = (
  token: string,
): Promise<{ state: PayState; refunded: boolean }> =>
  request(`/api/pay/${encodeURIComponent(token)}/complete`, { method: 'POST' })

/**
 * Upload a purchase order, where the shop takes one, with the option chosen of every part made.
 * The choices go up, never a total, as at checkout. One per revision: a second is refused, and the
 * page is told so.
 */
export const uploadPurchaseOrder = (
  token: string,
  file: File,
  selection: PaySelection,
): Promise<{ purchaseOrder: PurchaseOrderSummary }> => {
  const form = new FormData()
  form.set('file', file)
  form.set('selection', JSON.stringify(selection))
  return request(`/api/pay/${encodeURIComponent(token)}/purchase-order`, {
    method: 'POST',
    body: form,
  })
}

/**
 * The shop's side: the link to send. Made on first request, the same thereafter. `url` is the
 * address customers open, built by the server from `APP_URL`; null while that is unset.
 */
export const createPaymentLink = (
  quoteId: string,
): Promise<{ token: string; url: string | null }> =>
  request(`/api/quotes/${quoteId}/payment-link`, { method: 'POST' })

/**
 * Give the customer's payment for a revision back in full. The quote is marked lost, and the
 * revision stays locked as the record of what was bought and returned.
 */
export const refundPayment = (quoteId: string, revisionId: string): Promise<{ refunded: true }> =>
  request(`/api/quotes/${quoteId}/refund`, {
    method: 'POST',
    body: JSON.stringify({ revisionId }),
  })

const purchaseOrderPath = (quoteId: string, revisionId: string): string =>
  `/api/quotes/${quoteId}/purchase-order?revisionId=${encodeURIComponent(revisionId)}`

/** The shop's side: the PDF a customer uploaded for a revision, as bytes to save. */
export const fetchPurchaseOrderFile = (quoteId: string, revisionId: string): Promise<Blob> =>
  requestBlob(purchaseOrderPath(quoteId, revisionId), { method: 'GET' })

/** Remove a revision's purchase order, after which its customer can upload another. */
export const removePurchaseOrder = (quoteId: string, revisionId: string): Promise<void> =>
  request(purchaseOrderPath(quoteId, revisionId), { method: 'DELETE' })

/**
 * Accept a revision's purchase order, as a payment would: the quote is won and the revision is
 * locked at the prices the customer ordered.
 */
export const confirmPurchaseOrder = (
  quoteId: string,
  revisionId: string,
): Promise<{ purchaseOrder: PurchaseOrderSummary }> =>
  request(
    `/api/quotes/${quoteId}/purchase-order/confirm?revisionId=${encodeURIComponent(revisionId)}`,
    { method: 'POST' },
  )

// ---- The business ----

/** What the business form edits: the letterhead, and the country a payment account is opened in. */
export interface BusinessInfo {
  name: string | null
  address: string | null
  email: string | null
  country: string | null
  /** ISO 4217 — the one currency every price the account quotes is in. */
  currency: string
}

/** The business, and where it stands with the account it is paid into, if it has payouts. */
export interface BusinessStatus extends BusinessInfo {
  /** Whether the country can no longer change, because an account was opened in it. */
  countryFixed: boolean
  /**
   * The payments section, as the server's payouts report it, for the app's `BusinessPayments`
   * slot to read. Null without payouts: the deployment's own Stripe keys take the money.
   */
  payouts: unknown
}

export const fetchBusiness = (): Promise<BusinessStatus> => request('/api/account/business')

/** Save the business. With payouts, saving with a country is what opens its payment account. */
export const saveBusiness = (info: BusinessInfo): Promise<BusinessStatus> =>
  request('/api/account/business', { method: 'PUT', body: JSON.stringify(info) })
