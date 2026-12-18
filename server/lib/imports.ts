import { log } from '../log'
import { MAX_ASSEMBLY_COUNT } from '@toolpath/quoting'
import { In, type EntityManager } from 'typeorm'
import { QuoteTag } from '../data/entities/quote-tag'
import { isCadFile } from '../../src/common/cad-files'
import { importInputs } from '../../src/import/import-inputs'
import { getDb } from '../data/db'
import { Customer } from '../data/entities/customer'
import { PartArtifact } from '../data/entities/part-artifact'
import { Tag } from '../data/entities/tag'
import { bodyId, date, duplicateReference, number, quoteCustomerFrom, text } from '../routes/http'
import { parsePartInputs } from '../routes/part-inputs'
import { NO_UPLOAD, TOO_LARGE } from '../routes/quote-files'
import type { RequestWorkspace } from './authorize'
import { prepareUploadedPart, storeUploadedSource, type PartUploadRefusal } from './part-upload'
import { listExplicitToolLibraries } from './explicit-tool-libraries'
import { processes } from './processes'
import {
  dfmRuleSets,
  estimateProfiles,
  implicitToolLibraries,
  machineProfiles,
  materials,
} from './profiles'
import { addQuoteFile, MAX_QUOTE_FILE_BYTES } from './quote-files'
import { isRefusal } from './refusal'
import {
  addPart,
  createQuote,
  quoteEditable,
  type CustomerFields,
  type NewPart,
  type NewQuote,
} from './quote-writes'
import { addQuoteTags } from './tags'
import { isRecord } from '../../src/common/is-record'

/*
  Files sent from outside the app — a script, curl, a mail service — into a quote: `POST
  /api/imports` with a key, and a keyless import once a signed-in browser claims it
  (`pending-imports.ts`). CAD files become parts as an upload makes them; anything else is kept on
  the quote as a file. Options (`ImportOptions`) can change any of that; without them, those
  defaults.
*/

export interface ImportedFile {
  name: string
  kind: 'part' | 'file'
  /** Why it was not imported, in the words the upload would have used. */
  error?: string
}

export interface ImportResult {
  quoteId: string
  files: Array<ImportedFile>
}

/** Why an import was refused before anything went in, as the routes answer it. */
export type ImportRefusal = PartUploadRefusal

export const MISSING_FROM: ImportRefusal = {
  status: 400,
  error: 'missing_from',
  message: 'Say who the files are from: a From header or an address.',
}

const MISSING_CUSTOMER: ImportRefusal = {
  status: 400,
  error: 'missing_customer',
  message: 'Choose a customer or enter a new one.',
}

const invalid = (message: string): ImportRefusal => ({
  status: 400,
  error: 'invalid_options',
  message,
})

/** A From header's display name and address: `"Ada Lovelace" <ada@shop.example>`, or a bare address. */
export const parseFrom = (from: string): { name: string; address: string } => {
  // The address is in the last angle brackets, at the end; the display name is what comes before
  // them, on one line.
  const match = /<([^<>]*)>\s*$/.exec(from)
  const name = match ? from.slice(0, match.index) : ''
  return match && !/[\n\r\u2028\u2029]/.test(name)
    ? {
        name: name
          .trim()
          .replace(/^"(.*)"$/, '$1')
          .trim(),
        address: match[1]!.trim(),
      }
    : { name: '', address: from.trim() }
}

/**
 * Whoever the files are from: as a new customer would be made of them — named by the person when
 * the header names one, else by the address — and the workspace's customer with that address, in
 * any case, when there is one.
 */
export const senderOf = async (
  workspaceId: string,
  from: string,
): Promise<{ sender: CustomerFields; customerId: string | null }> => {
  const { name, address } = parseFrom(from)
  await getDb()
  const known = await Customer.createQueryBuilder('customer')
    .where('customer.workspaceId = :workspaceId', { workspaceId })
    .andWhere('LOWER(customer.email) = LOWER(:address)', { address })
    .orderBy('customer.createdAt', 'ASC')
    .getOne()
  const [firstName = '', ...rest] = name.split(/\s+/).filter(Boolean)
  return {
    sender: {
      firstName: firstName || null,
      lastName: rest.join(' ') || null,
      companyName: name ? null : address,
      email: address || null,
      phone: null,
      address: null,
    },
    customerId: known?.id ?? null,
  }
}

/** One file as it is to be imported. */
interface PlannedFile {
  /** Its place among the files sent. */
  index: number
  kind: 'part' | 'file'
  /** A part's name; null for the filename's. */
  name: string | null
  /** What a part is quoted with, as `parsePartInputs` reads it. */
  inputs: Record<string, unknown>
  /** Its assembly's quantity; by default 1. */
  quantity?: number
}

/** An import, checked: where the files go and how each goes in. */
export interface ImportPlan {
  /** An editable quote of the workspace's, or the new quote to open. */
  into: { quoteId: string } | NewQuote
  /** The workspace's tags the quote is given. */
  tagIds: Array<string>
  removeTagIds: Array<string>
  /** Those included, in the order sent. */
  files: Array<PlannedFile>
}

/** One file's choices. */
interface FileChoice {
  include?: boolean
  kind?: 'part' | 'file'
  name?: string
  materialId?: string
  machineProfileId?: string
  estimateProfileId?: string
  /** The process it starts from: left out, the workspace's default; null, none. */
  processId?: string | null
  /** How many of it are quoted, its assembly's quantity. */
  quantity?: number
}

/**
 * How an import goes in, as `planImport` takes it: from the importer's JSON (`optionsFromJson`) or
 * a keyed send's fields (`optionsFromForm`). Anything not chosen is the default.
 */
export interface ImportOptions {
  /**
   * An editable quote of the workspace's to import into, instead of a new one; as sent, checked
   * later.
   */
  quoteId?: string
  /** A new quote's customer: one on file or a new one's fields; by default the sender. */
  customer?: Pick<NewQuote, 'customerId' | 'customer'>
  /** What a new customer made of the sender is given besides, where it is not null. */
  sender?: Pick<CustomerFields, 'companyName' | 'phone' | 'address'>
  /** A new quote's own fields. */
  quote?: Pick<NewQuote, 'reference' | 'dueAt' | 'estimateProfileId' | 'customerNote'>
  /** The workspace's tags the quote is given. */
  tagIds?: Array<string>
  removeTagIds?: Array<string>
  /** Each file's choices, by its place among those sent. */
  files?: Map<number, FileChoice>
}

/**
 * The importer's options, `{ quoteId?, customer?, reference?, dueAt?, estimateProfileId?, tagIds?,
 * removeTagIds?, files? }`, each optional.
 * `quoteId` is an editable quote of the workspace's; without it a new quote, for `customer` (`{ customerId
 * }` or a new customer's fields, as `POST /api/quotes` takes them) or else whoever the files are
 * from, with `reference` and `dueAt`. `files` is `[{ index, include?, kind?, name?, processId?,
 * materialId?, machineProfileId?, estimateProfileId? }]`, a file each by its place among those sent:
 * left out (`include: false`), kept as a file or made a part (`kind`, a CAD file only; by default by
 * its extension), and a part's name, process (omitted for the workspace's default, null for none),
 * material, machine and estimate profile (omitted to follow its quote's).
 * `estimateProfileId` selects the new quote's estimate profile, defaulting to the workspace's first. `tagIds`
 * are the workspace's tags the quote is given. `removeTagIds` removes tags from an existing quote.
 */
export const optionsFromJson = (
  options: unknown,
  files: ReadonlyArray<{ name: string }>,
): ImportOptions | ImportRefusal => {
  if (!isRecord(options)) {
    return invalid('Send the options as a JSON object.')
  }
  const sent = options.files ?? []
  if (!Array.isArray(sent)) {
    return invalid('Send the files’ choices as a list.')
  }
  const choices = new Map<number, FileChoice>()
  for (const choice of sent) {
    const index = isRecord(choice) ? choice.index : undefined
    if (
      !isRecord(choice) ||
      typeof index !== 'number' ||
      !Number.isInteger(index) ||
      index < 0 ||
      index >= files.length ||
      choices.has(index)
    ) {
      return invalid('Name each file once, by its index among those sent.')
    }
    if (
      (choice.include !== undefined && typeof choice.include !== 'boolean') ||
      (choice.kind !== undefined && choice.kind !== 'part' && choice.kind !== 'file') ||
      ['name', 'materialId', 'machineProfileId', 'estimateProfileId'].some(
        (key) => choice[key] !== undefined && typeof choice[key] !== 'string',
      ) ||
      (choice.processId !== undefined &&
        choice.processId !== null &&
        (typeof choice.processId !== 'string' || choice.processId === ''))
    ) {
      return invalid(`Check the choices for ${files[index]!.name}.`)
    }
    const {
      include,
      kind,
      name,
      materialId,
      machineProfileId,
      estimateProfileId,
      processId: sent,
    } = choice as FileChoice
    // Ids as Postgres prints them, so one sent in capitals still names the process.
    const processId = typeof sent === 'string' ? sent.toLowerCase() : sent
    choices.set(index, {
      ...(include === undefined ? {} : { include }),
      ...(kind === undefined ? {} : { kind }),
      ...(name === undefined ? {} : { name }),
      ...(materialId === undefined ? {} : { materialId }),
      ...(machineProfileId === undefined ? {} : { machineProfileId }),
      ...(estimateProfileId === undefined ? {} : { estimateProfileId }),
      ...(processId === undefined ? {} : { processId }),
    })
  }
  const tagIds = options.tagIds ?? []
  const removeTagIds = options.removeTagIds ?? []
  if (
    !Array.isArray(tagIds) ||
    !tagIds.every((tagId: unknown): tagId is string => typeof tagId === 'string') ||
    !Array.isArray(removeTagIds) ||
    !removeTagIds.every((tagId: unknown): tagId is string => typeof tagId === 'string')
  ) {
    return invalid('Send the tags as a list of their ids.')
  }
  if (options.estimateProfileId !== undefined && typeof options.estimateProfileId !== 'string') {
    return invalid('Send the estimate profile as its id.')
  }
  if (options.quoteId !== undefined) {
    if (
      ['customer', 'reference', 'dueAt', 'estimateProfileId'].some(
        (key) => options[key] !== undefined,
      )
    ) {
      return invalid(
        'A customer, reference, due date and estimate profile are for a new quote, not an existing one.',
      )
    }
    return { quoteId: text(options.quoteId) ?? '', tagIds, removeTagIds, files: choices }
  }
  if (removeTagIds.length > 0) {
    return invalid('Tags can only be removed from an existing quote.')
  }
  const quote = {
    reference: text(options.reference),
    dueAt: date(options.dueAt),
    estimateProfileId: text(options.estimateProfileId),
  }
  if (options.customer === undefined) {
    return { quote, tagIds, files: choices }
  }
  const customer = isRecord(options.customer) ? quoteCustomerFrom(options.customer) : null
  return customer ? { customer, quote, tagIds, files: choices } : MISSING_CUSTOMER
}

/** The text fields a keyed send may have besides `from`; `tag` as often as it likes. */
const KEYED_FIELDS = new Set([
  'quoteId',
  'reference',
  'dueAt',
  'company',
  'phone',
  'address',
  'tag',
  'estimateProfile',
  'customerNote',
])

/** A new quote's fields, which a send naming a quote can't have. */
const NEW_QUOTE_FIELDS = ['reference', 'dueAt', 'estimateProfile', 'customerNote']

/** A file's own fields, after its field's name: `bracket.quantity`. */
const FILE_FIELDS = new Set(['quantity', 'material', 'machine'])

/** A send to `POST /api/imports` as read: its files, and its text fields by name. */
export interface ImportForm {
  /** In the order sent. */
  files: Array<File>
  /** Each file's field's name, in the same order. */
  fileFields: Array<string>
  /** Every text field but `tag`, each sent once. */
  fields: Map<string, string>
  /** Each `tag`, in the order sent. */
  tags: Array<string>
}

const invalidField = (message: string): ImportRefusal => ({
  status: 400,
  error: 'invalid_field',
  message,
})

/** Read a send: refused for a text field it doesn't take, or one sent twice. */
export const readImportForm = (form: FormData): ImportForm | ImportRefusal => {
  const read: ImportForm = { files: [], fileFields: [], fields: new Map(), tags: [] }
  for (const [name, value] of form.entries()) {
    if (value instanceof File) {
      read.files.push(value)
      read.fileFields.push(name)
      continue
    }
    if (name === 'tag') {
      read.tags.push(value)
      continue
    }
    if (
      name !== 'from' &&
      !KEYED_FIELDS.has(name) &&
      !FILE_FIELDS.has(name.slice(name.lastIndexOf('.') + 1))
    ) {
      return { status: 400, error: 'unknown_field', message: `There is no field “${name}”.` }
    }
    if (read.fields.has(name)) {
      return invalidField(`Send “${name}” once.`)
    }
    read.fields.set(name, value)
  }
  return read
}

/** The id of the one of `named` called `name`, in any case; or how many there are instead. */
const idNamed = (
  named: ReadonlyArray<{ id: string; name: string }>,
  name: string,
): { id: string } | 'none' | 'several' => {
  const found = named.filter((each) => each.name.toLowerCase() === name.trim().toLowerCase())
  if (found.length === 1) {
    return { id: found[0]!.id }
  }
  return found.length === 0 ? 'none' : 'several'
}

const unknownName = (
  error: string,
  what: string,
  name: string,
  found: 'none' | 'several',
  file?: File,
): ImportRefusal => ({
  status: 400,
  error,
  message: `${file ? `${file.name}: ` : ''}${found === 'none' ? 'No' : 'More than one'} ${what} is called “${name}”.`,
})

/**
 * A keyed send's options (`readImportForm`), every name looked up among the workspace's own:
 * `quoteId`; or a new quote's `reference`, `dueAt`, `estimateProfile` and `customerNote`, its
 * customer the sender, given `company`, `phone` and `address` when one is made of them; each `tag`;
 * and a file's `<field>.quantity`, `.material` and `.machine`, which make it a part.
 */
export const optionsFromForm = async (
  workspaceId: string,
  { files, fileFields, fields, tags }: ImportForm,
): Promise<ImportOptions | ImportRefusal> => {
  const quoteId = fields.get('quoteId')
  const conflicting = NEW_QUOTE_FIELDS.filter((name) => fields.has(name))
  if (quoteId !== undefined && conflicting.length > 0) {
    return invalidField(
      `A quoteId adds to that quote: send ${conflicting.join(', ')} only for a new one.`,
    )
  }
  const dueAt = date(fields.get('dueAt'))
  if (text(fields.get('dueAt')) !== null && dueAt === null) {
    return invalidField('Send dueAt as an ISO date, or date and time.')
  }

  const choices = new Map<number, FileChoice>()
  let profiles: Awaited<ReturnType<typeof partProfiles>> | null = null
  for (const [name, value] of fields) {
    const dot = name.lastIndexOf('.')
    if (dot < 0) {
      continue
    }
    const field = name.slice(0, dot)
    const indices = fileFields.flatMap((each, index) => (each === field ? [index] : []))
    if (indices.length !== 1) {
      return invalidField(
        indices.length === 0
          ? `No file was sent as “${field}”, which “${name}” is for.`
          : `Several files were sent as “${field}”: give each its own field to send “${name}”.`,
      )
    }
    const index = indices[0]!
    // Each file is read with its field, so `fileFields` and `files` line up (`readImportForm`).
    const file = files[index]!
    // A file's own field makes it a part, so one that is not a CAD file is refused (`planImport`).
    const choice = choices.get(index) ?? { kind: 'part' }
    choices.set(index, choice)
    if (name.endsWith('.quantity')) {
      const quantity = number(value)
      if (
        quantity === null ||
        !Number.isInteger(quantity) ||
        quantity < 1 ||
        quantity > MAX_ASSEMBLY_COUNT
      ) {
        return {
          status: 400,
          error: 'invalid_quantity',
          message: `${file.name}: Give a quantity of at least 1 and at most 1,000,000.`,
        }
      }
      choice.quantity = quantity
      continue
    }
    profiles ??= await partProfiles(workspaceId)
    const isMaterial = name.endsWith('.material')
    const named = idNamed(
      isMaterial ? profiles.profiles.materials : profiles.profiles.machines,
      value,
    )
    if (named === 'none' || named === 'several') {
      return isMaterial
        ? unknownName('unknown_material', 'material', value, named, file)
        : unknownName('unknown_machine', 'machine', value, named, file)
    }
    if (isMaterial) {
      choice.materialId = named.id
    } else {
      choice.machineProfileId = named.id
    }
  }

  const tagIds: Array<string> = []
  if (tags.length > 0) {
    await getDb()
    const workspaceTags = await Tag.find({
      where: { workspaceId },
      select: { id: true, name: true },
    })
    for (const tag of tags) {
      const named = idNamed(workspaceTags, tag)
      if (named === 'none' || named === 'several') {
        return unknownName('unknown_tag', 'tag', tag, named)
      }
      tagIds.push(named.id)
    }
  }

  const profileName = fields.get('estimateProfile')
  let estimateProfileId: string | null = null
  if (profileName !== undefined) {
    const named = idNamed(await estimateProfiles.list(workspaceId), profileName)
    if (named === 'none' || named === 'several') {
      return unknownName('unknown_estimate_profile', 'estimate profile', profileName, named)
    }
    estimateProfileId = named.id
  }

  return {
    ...(quoteId === undefined ? {} : { quoteId }),
    sender: {
      companyName: text(fields.get('company')),
      phone: text(fields.get('phone')),
      address: text(fields.get('address')),
    },
    quote: {
      reference: text(fields.get('reference')),
      dueAt,
      estimateProfileId,
      customerNote: text(fields.get('customerNote')),
    },
    tagIds,
    files: choices,
  }
}

/** Where the files go: the quote named, or a new one for the customer chosen or the sender. */
const planQuote = async (
  workspaceId: string,
  from: string | null,
  options: ImportOptions,
): Promise<ImportPlan['into'] | ImportRefusal> => {
  if (options.quoteId !== undefined) {
    const quoteId = bodyId(options.quoteId)
    const editable = quoteId ? await quoteEditable(workspaceId, quoteId) : 'not_found'
    if (!quoteId || editable === 'not_found') {
      return { status: 404, error: 'not_found', message: 'No such quote.' }
    }
    if (editable === 'ordered') {
      return {
        status: 409,
        error: 'revision_ordered',
        message: 'The customer has ordered this revision. Create a new revision to change it.',
      }
    }
    return { quoteId }
  }
  const estimateProfileId = options.quote?.estimateProfileId
  if (estimateProfileId) {
    const id = bodyId(estimateProfileId)
    if (!id || !(await estimateProfiles.find(workspaceId, id))) {
      return {
        status: 400,
        error: 'unknown_estimate_profile',
        message: 'No such estimate profile.',
      }
    }
  }
  let customer = options.customer
  if (!customer) {
    if (!from) {
      return MISSING_FROM
    }
    const { sender, customerId } = await senderOf(workspaceId, from)
    const given = options.sender
    customer = customerId
      ? { customerId }
      : {
          customer: {
            ...sender,
            companyName: given?.companyName ?? sender.companyName,
            phone: given?.phone ?? sender.phone,
            address: given?.address ?? sender.address,
          },
        }
  }
  return { ...customer, ...options.quote }
}

/**
 * What an imported part's defaults are filled from (`fillDefaults`), as the upload dialog's are:
 * the profiles, and the processes a part may start from.
 */
const partProfiles = async (workspaceId: string) => {
  const [materialList, machines, libraries, explicitLibraries, ruleSets, processList] =
    await Promise.all([
      materials.list(workspaceId),
      machineProfiles.list(workspaceId),
      implicitToolLibraries.list(workspaceId),
      listExplicitToolLibraries(workspaceId),
      dfmRuleSets.list(workspaceId),
      processes.list(workspaceId),
    ])
  return {
    profiles: { materials: materialList, machines, libraries, explicitLibraries, ruleSets },
    processes: processList,
  }
}

/** The tags named, if each is one of the workspace's. */
const workspaceTagIds = async (
  workspaceId: string,
  tagIds: ReadonlyArray<string>,
): Promise<Array<string> | null> => {
  const unique = [...new Set(tagIds)]
  if (unique.length === 0) {
    return []
  }
  if (unique.some((tagId) => bodyId(tagId) === null)) {
    return null
  }
  await getDb()
  const found = await Tag.count({ where: { workspaceId, id: In(unique) } })
  return found === unique.length ? unique : null
}

/**
 * Check an import's options against its files and the workspace, before anything is claimed or
 * made: the quote, its tags, and each file left out, kept as a file or made a part (a CAD file only; by
 * default by its extension), a part's material and machine checked as the upload checks them.
 */
export const planImport = async (
  { workspace }: RequestWorkspace,
  {
    from,
    files,
    options,
  }: { from: string | null; files: ReadonlyArray<{ name: string }>; options: ImportOptions },
): Promise<ImportPlan | ImportRefusal> => {
  const into = await planQuote(workspace.id, from, options)
  if ('status' in into) {
    return into
  }
  const tagIds = await workspaceTagIds(workspace.id, options.tagIds ?? [])
  const removeTagIds = await workspaceTagIds(workspace.id, options.removeTagIds ?? [])
  if (tagIds === null || removeTagIds === null) {
    return { status: 400, error: 'unknown_tag', message: 'No such tag.' }
  }

  const planned: Array<PlannedFile> = []
  let profiles: Awaited<ReturnType<typeof partProfiles>> | null = null
  for (const [index, file] of files.entries()) {
    const choice: FileChoice = options.files?.get(index) ?? {}
    if (choice.include === false) {
      continue
    }
    const kind = choice.kind ?? (isCadFile(file) ? 'part' : 'file')
    if (kind === 'file') {
      planned.push({ index, kind, name: null, inputs: {} })
      continue
    }
    if (!isCadFile(file)) {
      return {
        status: 400,
        error: 'not_cad_file',
        message: `${file.name} is not a CAD file, so it can’t be a part.`,
      }
    }
    profiles ??= await partProfiles(workspace.id)
    const { materialId, machineProfileId, estimateProfileId, processId } = choice
    const inputs = importInputs(choice, profiles.profiles, profiles.processes)
    const partInputs = { ...inputs, ...(estimateProfileId ? { estimateProfileId } : {}) }
    // Check chosen profiles now, so a wrong one refuses the import rather than the part;
    // the defaults are as an import without options takes them.
    if (materialId || machineProfileId || estimateProfileId || processId) {
      const valid = await parsePartInputs(partInputs, workspace.id)
      if (isRefusal(valid)) {
        return { status: 400, error: valid.refused, message: `${file.name}: ${valid.message}` }
      }
    }
    planned.push({
      index,
      kind,
      name: text(choice.name),
      inputs: partInputs,
      ...(choice.quantity === undefined ? {} : { quantity: choice.quantity }),
    })
  }
  if (planned.length === 0) {
    return { status: 400, error: 'no_files', message: 'Choose at least one file to import.' }
  }
  return { into, tagIds, removeTagIds, files: planned }
}

/** A prepared upload: no quote, part or file row has been written yet. */
export type PreparedImportFile = { index: number; file: File } & (
  | { kind: 'part'; part: NewPart; partId?: string }
  | { kind: 'file'; bytes: Uint8Array }
  | { kind: 'part' | 'file'; error: string; status: ImportRefusal['status'] }
)

/**
 * Read and prepare files before holding a database connection. Engine file creation/inspection is
 * unmetered; analysis cannot start until the app part is committed and somebody reads its quote.
 * If preparation is interrupted it is safe to try again, without any local rows to duplicate.
 */
export const prepareImportFiles = async (
  auth: RequestWorkspace,
  plan: ImportPlan,
  files: ReadonlyArray<File>,
): Promise<Array<PreparedImportFile>> => {
  const prepared: Array<PreparedImportFile> = []
  for (const planned of plan.files) {
    const file = files[planned.index]
    if (file === undefined) {
      throw new Error('An import plan names a file that was not sent')
    }
    const entry = { index: planned.index, file, kind: planned.kind }
    try {
      if (planned.kind === 'part') {
        const part = await prepareUploadedPart(auth, file, {
          name: planned.name,
          finish: null,
          length: null,
          width: null,
          height: null,
          inputs: planned.inputs,
          ...(planned.quantity === undefined ? {} : { quantity: planned.quantity }),
        })
        prepared.push(
          'status' in part
            ? { ...entry, error: part.message, status: part.status }
            : { ...entry, kind: 'part', part: part.part },
        )
      } else if (file.size === 0 || file.size > MAX_QUOTE_FILE_BYTES) {
        prepared.push(
          file.size === 0
            ? { ...entry, error: NO_UPLOAD.message, status: 400 }
            : { ...entry, error: TOO_LARGE.message, status: 413 },
        )
      } else {
        prepared.push({ ...entry, kind: 'file', bytes: new Uint8Array(await file.arrayBuffer()) })
      }
    } catch (error) {
      log.error('Preparing import file failed', {
        errorName: error instanceof Error ? error.name : 'unknown',
      })
      prepared.push({ ...entry, error: 'Something went wrong at our end. Try again.', status: 500 })
    }
  }
  return prepared
}

/** Open the destination quote and tag it, optionally in the pending claim's transaction. */
export const importQuote = async (
  auth: RequestWorkspace,
  plan: ImportPlan,
  manager?: EntityManager,
): Promise<string | ImportRefusal> => {
  let quoteId: string
  if ('quoteId' in plan.into) {
    quoteId = plan.into.quoteId
  } else {
    const quote = await createQuote(auth.workspace.id, plan.into, manager)
    if (quote === 'no_customer') {
      return { status: 400, error: 'missing_customer', message: 'No such customer.' }
    }
    if (quote === 'duplicate_reference') {
      return { status: 409, ...duplicateReference(plan.into.reference ?? null) }
    }
    if (quote === 'unknown_estimate_profile') {
      return {
        status: 400,
        error: 'unknown_estimate_profile',
        message: 'That estimate profile no longer exists.',
      }
    }
    quoteId = quote.id
  }
  if (plan.removeTagIds.length > 0) {
    await (manager ?? (await getDb()).manager).delete(QuoteTag, {
      quoteId,
      tagId: In(plan.removeTagIds),
    })
  }
  await addQuoteTags(quoteId, plan.tagIds, manager)
  return quoteId
}

/**
 * Persist prepared files, parts first so drawings are linked by name. Each helper uses a savepoint
 * when a manager is supplied, so a failed file is reported rather than aborting the transaction.
 */
export const persistImportFiles = async (
  auth: RequestWorkspace,
  quoteId: string,
  files: Array<PreparedImportFile>,
  manager?: EntityManager,
  sourcePrefix?: string,
): Promise<ImportResult> => {
  const errors = new Map<number, string>()
  const partsFirst = [...files].sort(
    (a, b) => Number(b.kind === 'part') - Number(a.kind === 'part'),
  )
  for (const prepared of partsFirst) {
    if ('error' in prepared) {
      errors.set(prepared.index, prepared.error)
      continue
    }
    try {
      if (prepared.kind === 'part') {
        const part = await addPart(auth.workspace.id, quoteId, prepared.part, manager)
        if (part) {
          if (manager && sourcePrefix) {
            // The held source and its manifest commit with the part. Cleanup relocates it after
            // commit, so even a stopped process cannot lose the part's only durable CAD copy.
            await manager.insert(PartArtifact, {
              partId: part.id,
              kind: 'source',
              storageKey: `${sourcePrefix}${prepared.index}`,
              contentType: prepared.file.type || 'application/octet-stream',
              sizeBytes: String(prepared.file.size),
            })
          } else {
            prepared.partId = part.id
          }
        } else {
          errors.set(prepared.index, 'No such quote.')
        }
      } else {
        await addQuoteFile(
          { id: quoteId, workspaceId: auth.workspace.id },
          {
            filename: prepared.file.name,
            bytes: prepared.bytes,
            ...(sourcePrefix ? { storageKey: `${sourcePrefix}${prepared.index}` } : {}),
          },
          manager,
        )
      }
    } catch (error) {
      log.error('Importing file failed', {
        errorName: error instanceof Error ? error.name : 'unknown',
      })
      errors.set(prepared.index, 'Something went wrong at our end. Try again.')
    }
  }
  return {
    quoteId,
    files: files.map(({ index, file, kind }) => {
      const error = errors.get(index)
      return { name: file.name, kind, ...(error ? { error } : {}) }
    }),
  }
}

/** Source copies start only once the transaction containing their parts has committed. */
export const storeImportSources = (workspaceId: string, files: Array<PreparedImportFile>): void => {
  for (const prepared of files) {
    if (!('error' in prepared) && prepared.kind === 'part' && prepared.partId) {
      storeUploadedSource(workspaceId, prepared.partId, prepared.file)
    }
  }
}

/** Import a keyed send, reporting each file's failure without refusing the rest. */
export const importFiles = async (
  auth: RequestWorkspace,
  plan: ImportPlan,
  files: ReadonlyArray<File>,
): Promise<ImportResult | ImportRefusal> => {
  const quoteId = await importQuote(auth, plan)
  if (typeof quoteId !== 'string') {
    return quoteId
  }
  // Keyed sends are not capped at 30 MB. Keep their existing one-file-at-a-time behavior instead
  // of buffering a second copy of every attachment as the bounded pending-claim path does.
  const imported = new Map<number, ImportedFile>()
  const partsFirst = [...plan.files].sort(
    (a, b) => Number(b.kind === 'part') - Number(a.kind === 'part'),
  )
  for (const planned of partsFirst) {
    const prepared = await prepareImportFiles(auth, { ...plan, files: [planned] }, files)
    const result = await persistImportFiles(auth, quoteId, prepared)
    storeImportSources(auth.workspace.id, prepared)
    const [importedFile] = result.files
    if (importedFile === undefined) {
      throw new Error('Persisting an import file returned no result')
    }
    imported.set(planned.index, importedFile)
  }
  return {
    quoteId,
    files: plan.files.map(({ index }) => {
      const importedFile = imported.get(index)
      if (importedFile === undefined) {
        throw new Error('An import file was planned but not persisted')
      }
      return importedFile
    }),
  }
}
