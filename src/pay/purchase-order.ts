/**
 * The rules a purchase order file has to meet, shared by the page that picks one and the server
 * that keeps it. The page's check is a courtesy — it saves an upload that would be refused; the
 * server's is the one that counts, and it reads the file's own bytes.
 */

/** The largest purchase order kept. A scanned order of several pages fits; a mistake does not. */
export const MAX_PURCHASE_ORDER_BYTES = 10 * 1024 * 1024

export const PURCHASE_ORDER_TOO_LARGE = 'Choose a PDF no larger than 10 MB.'

export const PURCHASE_ORDER_NOT_PDF = 'Choose a PDF file.'

/** What is wrong with a chosen file, as a sentence to show — or null when it can be sent. */
export const purchaseOrderProblem = (file: {
  name: string
  type: string
  size: number
}): string | null => {
  const namedPdf = /\.pdf$/i.test(file.name)
  if (file.type !== 'application/pdf' && !namedPdf) {
    return PURCHASE_ORDER_NOT_PDF
  }
  if (file.size === 0) {
    return 'That file is empty. Choose another.'
  }
  if (file.size > MAX_PURCHASE_ORDER_BYTES) {
    return PURCHASE_ORDER_TOO_LARGE
  }
  return null
}

export const PURCHASE_ORDER_ONLY_ONE = 'Upload one PDF. A quote takes a single purchase order.'

/**
 * The one file to send out of those chosen or dropped, or the sentence that says why there is not
 * one. A picker hands over a single file; a drop can carry several, and a quote takes one.
 */
export const purchaseOrderFrom = <F extends { name: string; type: string; size: number }>(
  files: ArrayLike<F>,
): { file: F } | { problem: string } => {
  if (files.length !== 1) {
    return { problem: files.length === 0 ? PURCHASE_ORDER_NOT_PDF : PURCHASE_ORDER_ONLY_ONE }
  }
  const file = files[0]!
  const problem = purchaseOrderProblem(file)
  return problem ? { problem } : { file }
}

/** Whether something being dragged over the page is a file, rather than text or a link. */
export const carriesFiles = (types: ReadonlyArray<string>): boolean => types.includes('Files')
