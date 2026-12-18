import { quotePdfFilename, renderQuotePdf } from '../../src/quote-templates/server'
import { logoDataUrl } from './workspace-logo'
import { findRevisionByToken, paymentUrl } from './payments'
import { buildQuotePresentation, type PresentationFailure } from './quote-presentation'
import { loadQuoteThumbnails, thumbnailDataUrls, thumbnailPartIds } from './quote-thumbnails'
import { templateForRevision } from './templates'

export interface QuotePdf {
  filename: string
  bytes: Uint8Array<ArrayBuffer>
}

/**
 * The quote a payment link names, as the PDF the shop would send for it.
 *
 * The same document the shop's export draws: the revision's own template, the same presentation,
 * and the link itself where the template prints one. Drawn only when every part is signed off, as
 * a sent quote is — `not_ready` otherwise. There is no key here, so part pictures come only from
 * what is already stored; a part without one shows its name, as it does in any export.
 */
export const payQuotePdf = async (token: string): Promise<QuotePdf | PresentationFailure> => {
  const revision = await findRevisionByToken(token)
  if (!revision) {
    return 'not_found'
  }
  const { workspaceId } = revision.quote
  const [template, presentation] = await Promise.all([
    templateForRevision(workspaceId, revision),
    buildQuotePresentation(workspaceId, revision.quoteId, revision.id),
  ])
  if (typeof presentation === 'string') {
    return presentation
  }
  const model = { ...presentation.model, paymentUrl: paymentUrl(token) }
  const thumbnails = await loadQuoteThumbnails(workspaceId, null, thumbnailPartIds(model))
  const logo = logoDataUrl(presentation.workspace)
  const pdf = await renderQuotePdf({
    config: template,
    model,
    ...(logo === undefined ? {} : { logoDataUrl: logo }),
    thumbnailUrls: thumbnailDataUrls(thumbnails),
  })
  return { filename: quotePdfFilename(model.reference), bytes: new Uint8Array(pdf) }
}
