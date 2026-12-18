import { sameJson } from '@toolpath/plan'
import type {
  CustomerFields,
  ImportFileOption,
  ImportOptions,
  PendingImportView,
  QuoteSummary,
} from '../api'
import type { TagSummary } from '../common/tags'
import { EMPTY_CUSTOMER } from '../quotes/customer-fields'
import type { PartChoice } from './import-inputs'

/** One file in the importer: whether it goes in, as what, and a part's inputs and estimate profile. */
export interface FileChoice {
  include: boolean
  kind: 'part' | 'file'
  name: string
  /**
   * The process it starts from: null for the workspace's default, which the server puts; blank for
   * none. Its material and machine are the process's where none is chosen over it.
   */
  processId: string | null
  /**
   * Null for the default — the process's, else the workspace's — which the importer shows as it
   * loads.
   */
  materialId: string | null
  machineProfileId: string | null
  /** Blank follows the quote's estimate profile. */
  estimateProfileId: string
}

/** What the importer holds: a new quote and who it is for, or an existing quote; and the files. */
export interface ImportForm {
  into: 'new' | 'existing'
  quote: QuoteSummary | null
  /** A new customer's fields, else `customerId`, a customer on file. */
  creatingCustomer: boolean
  customerId: string | null
  customer: CustomerFields
  reference: string
  dueAt: string
  /** A new quote's: the org's first once its profiles load, as the New quote modal opens. */
  estimateProfileId: string | null
  /** Put on the quote, new or existing. */
  tags: Array<TagSummary>
  files: Array<FileChoice>
}

/** A part's name by default: its filename's, without the extension, as the server names it. */
export const partName = (filename: string): string => filename.replace(/\.[^.]+$/, '')

/** The sender as a new customer's fields. */
const senderFields = (view: PendingImportView): CustomerFields => ({
  ...EMPTY_CUSTOMER,
  ...view.sender,
})

/** The importer as it opens: everything the import does without options. */
export const initialForm = (view: PendingImportView): ImportForm => ({
  into: 'new',
  quote: null,
  creatingCustomer: view.customerId === null,
  customerId: view.customerId,
  customer: senderFields(view),
  reference: '',
  dueAt: '',
  estimateProfileId: null,
  tags: [],
  files: view.files.map((file) => ({
    include: true,
    kind: file.kind,
    name: partName(file.name),
    processId: null,
    materialId: null,
    machineProfileId: null,
    estimateProfileId: '',
  })),
})

/** A file's process, material and machine as the importer sends them: only what is chosen. */
export const partChoice = ({
  processId,
  materialId,
  machineProfileId,
}: FileChoice): PartChoice => ({
  ...(processId !== null ? { processId: processId || null } : {}),
  ...(materialId ? { materialId } : {}),
  ...(machineProfileId ? { machineProfileId } : {}),
})

/**
 * The options that import what the form shows: only what differs from the defaults, so a form left
 * as it opened sends none. A sentence instead where it has something still to choose.
 */
export const importOptions = (
  view: PendingImportView,
  form: ImportForm,
): ImportOptions | string => {
  const files = form.files.flatMap((choice, index): Array<ImportFileOption> => {
    const file = view.files[index]
    if (file === undefined) {
      throw new Error('An import choice has no file')
    }
    const name = choice.name.trim()
    const option: Omit<ImportFileOption, 'index'> = {
      ...(choice.include ? {} : { include: false }),
      ...(choice.kind === file.kind ? {} : { kind: choice.kind }),
      ...(choice.kind === 'part' && name && name !== partName(file.name) ? { name } : {}),
      ...(choice.kind === 'part' ? partChoice(choice) : {}),
      ...(choice.kind === 'part' && choice.estimateProfileId
        ? { estimateProfileId: choice.estimateProfileId }
        : {}),
    }
    return Object.keys(option).length > 0 ? [{ index, ...option }] : []
  })
  const forEither = {
    ...(form.tags.length > 0 ? { tagIds: form.tags.map((tag) => tag.id) } : {}),
    ...(files.length > 0 ? { files } : {}),
  }
  if (form.into === 'existing') {
    if (!form.quote) {
      return 'Choose a quote.'
    }
    const quote = form.quote
    const removeTagIds = quote.tags
      .filter((tag) => !form.tags.some((selected) => selected.id === tag.id))
      .map((tag) => tag.id)
    const tagIds = form.tags
      .filter((tag) => !quote.tags.some((existing) => existing.id === tag.id))
      .map((tag) => tag.id)
    return {
      quoteId: quote.id,
      ...(files.length > 0 ? { files } : {}),
      ...(tagIds.length > 0 ? { tagIds } : {}),
      ...(removeTagIds.length > 0 ? { removeTagIds } : {}),
    }
  }
  let customer: NonNullable<ImportOptions['customer']>
  if (form.creatingCustomer) {
    customer = form.customer
  } else if (form.customerId) {
    customer = { customerId: form.customerId }
  } else {
    return 'Choose a customer.'
  }
  const byDefault = view.customerId ? { customerId: view.customerId } : senderFields(view)
  const reference = form.reference.trim()
  return {
    ...(sameJson(customer, byDefault) ? {} : { customer }),
    ...(reference ? { reference } : {}),
    ...(form.dueAt ? { dueAt: form.dueAt } : {}),
    ...(form.estimateProfileId ? { estimateProfileId: form.estimateProfileId } : {}),
    ...forEither,
  }
}
