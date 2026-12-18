import type { Context, Hono } from 'hono'
import {
  type QuotePresentationModel,
  type QuoteTemplateConfig,
  templateUsesToken,
} from '../../src/quote-templates/model'
import { config as appConfig } from '../config'
import { getDb } from '../data/db'
import type { QuoteRevision } from '../data/entities/quote-revision'
import { EmailError, getMailer } from '../lib/email'
import { logoDataUrl } from '../lib/workspace-logo'
import { buildPackingSlip } from '../lib/packing-slip'
import { createPaymentLink, paymentUrl, type PaymentLinkFailure } from '../lib/payments'
import { buildQuotePresentation } from '../lib/quote-presentation'
import {
  loadQuoteThumbnails,
  thumbnailCidUrls,
  thumbnailDataUrls,
  thumbnailPartIds,
  type QuoteThumbnail,
} from '../lib/quote-thumbnails'
import { setQuoteStage } from '../lib/quote-writes'
import { isRevisionOrdered } from '../lib/revision-holds'
import { findWorkspaceTemplate } from '../lib/templates'
import { packingSlipFilename, renderPackingSlipPdf } from '../templates/packing-slip'
import { parsePackingSlipLayout } from '../../src/quotes/packing-slip-layout'
import {
  quotePdfFilename,
  renderedSubject,
  renderQuoteEmail,
  renderQuotePdf,
} from '../../src/quote-templates/server'
import { UUID } from '../lib/uuid'
import { body, workspaceGuard, pathId, text } from './http'
import { paymentLinkRefusal } from './payment-link-refusal'
import { failure, log } from '../log'

const EMAIL = /^[^\s@]+@[^\s@][^\s.@]*\.[^\s@]+$/

const emailOutput = async (
  config: QuoteTemplateConfig,
  model: QuotePresentationModel,
  logoUrl?: string,
  thumbnailUrls?: Record<string, string>,
) => {
  const rendered = await renderQuoteEmail({
    config,
    model,
    ...(logoUrl === undefined ? {} : { logoUrl }),
    ...(thumbnailUrls === undefined ? {} : { thumbnailUrls }),
  })
  return {
    subject: renderedSubject(config.subject, model),
    html: rendered.html,
    text: rendered.text,
  }
}

/** A revision's payment link if it already has one. Drafts show it but never make one. */
const existingPaymentUrl = (revision: QuoteRevision): string | null =>
  revision.payToken ? paymentUrl(revision.payToken) : null

type EmailLinkFailure = 'no_app_url' | PaymentLinkFailure

/**
 * The payment link a sent email carries: the revision's link, made now if it has none, where its
 * template asks for one or the quote has a choice to make ("To accept, choose your options and pay
 * online at …"); null otherwise. A shop that takes no payments gets the link too — its page takes
 * a purchase order. A template that asks for the link is refused rather than sent with a blank
 * where the link should be; a quote with a choice and no address to give says to reply instead.
 */
const sentPaymentUrl = async (
  template: QuoteTemplateConfig,
  offersChoice: boolean,
  workspaceId: string,
  quoteId: string,
  apiKey: string,
  revisionId: string,
): Promise<{ url: string | null } | { failure: EmailLinkFailure }> => {
  const asksForLink = templateUsesToken(template, 'paymentLink')
  if (!asksForLink && !offersChoice) {
    return { url: null }
  }
  if (!appConfig.server.appUrl) {
    return asksForLink ? { failure: 'no_app_url' } : { url: null }
  }
  const link = await createPaymentLink(workspaceId, quoteId, apiKey, revisionId)
  if (typeof link !== 'string') {
    return { url: paymentUrl(link.token) }
  }
  return asksForLink ? { failure: link } : { url: null }
}

const emailLinkRefusal = (c: Context, failure: EmailLinkFailure): Response => {
  switch (failure) {
    case 'no_app_url':
      return c.json(
        {
          error: 'payment_link_unavailable',
          message:
            'This template includes a payment link, but APP_URL is not set, so the link has no address.',
        },
        409,
      )
    case 'not_found':
      return c.json(
        {
          error: 'superseded_revision',
          message: 'This revision is locked. Open the latest one.',
        },
        409,
      )
    case 'not_priced':
    case 'not_ready':
      return paymentLinkRefusal(c, failure)
  }
}

export const registerQuoteExports = (app: Hono): void => {
  app.post(
    '/api/quotes/:id/pdf',
    workspaceGuard(async ({ workspace, apiKey }, c) => {
      const input = await body(c)
      const revisionId = text(input.revisionId)
      const templateId = text(input.templateId)
      if (!revisionId || !UUID.test(revisionId) || !templateId || !UUID.test(templateId)) {
        return c.json({ error: 'invalid_export', message: 'Choose a template and revision.' }, 400)
      }
      const template = await findWorkspaceTemplate(workspace.id, templateId)
      const presentation = await buildQuotePresentation(workspace.id, pathId(c), revisionId, true)
      if (!template || presentation === 'not_found') {
        return c.json({ error: 'not_found', message: 'No such quote or template.' }, 404)
      }
      if (presentation === 'not_ready') {
        return c.json(
          {
            error: 'not_ready',
            message: 'Wait for at least one part to receive machining times before exporting.',
          },
          409,
        )
      }
      const { workspace: brand } = presentation
      const model = { ...presentation.model, paymentUrl: existingPaymentUrl(presentation.revision) }
      const thumbnails = await loadQuoteThumbnails(workspace.id, apiKey, thumbnailPartIds(model))
      const logo = logoDataUrl(brand)
      const pdf = await renderQuotePdf({
        config: template.config,
        model,
        ...(logo === undefined ? {} : { logoDataUrl: logo }),
        thumbnailUrls: thumbnailDataUrls(thumbnails),
      })
      c.header('Content-Type', 'application/pdf')
      c.header('Cache-Control', 'no-store')
      c.header('Content-Disposition', 'attachment; filename="quote.pdf"')
      return c.body(new Uint8Array(pdf))
    }),
  )

  app.post(
    '/api/quotes/:id/packing-slip',
    workspaceGuard(async ({ workspace }, c) => {
      const input = await body(c)
      const revisionId = text(input.revisionId)
      if (!revisionId || !UUID.test(revisionId)) {
        return c.json({ error: 'invalid_export', message: 'Choose a revision.' }, 400)
      }
      const layout = parsePackingSlipLayout(input.layout)
      if (!layout) {
        return c.json({ error: 'invalid_export', message: 'Choose a packing slip layout.' }, 400)
      }
      const built = await buildPackingSlip(workspace.id, pathId(c), revisionId)
      if (built === 'not_found') {
        return c.json({ error: 'not_found', message: 'No such quote.' }, 404)
      }
      if (built === 'not_won') {
        return c.json(
          { error: 'not_won', message: 'Mark the quote won before exporting a packing slip.' },
          409,
        )
      }
      if (built === 'no_choice') {
        return c.json(
          {
            error: 'no_choice',
            message:
              'This quote was marked won before the chosen options were recorded. Mark it Sent, then Won again, to record them.',
          },
          409,
        )
      }
      const logo = logoDataUrl(built.workspace)
      const pdf = await renderPackingSlipPdf({
        slip: built.slip,
        layout,
        ...(logo === undefined ? {} : { logoDataUrl: logo }),
      })
      c.header('Content-Type', 'application/pdf')
      c.header('Cache-Control', 'no-store')
      c.header(
        'Content-Disposition',
        `attachment; filename="${packingSlipFilename(built.slip.reference)}"`,
      )
      return c.body(new Uint8Array(pdf))
    }),
  )

  app.post(
    '/api/quotes/:id/email-export',
    workspaceGuard(async ({ workspace, apiKey }, c) => {
      const input = await body(c)
      const revisionId = text(input.revisionId)
      const templateId = text(input.templateId)
      if (!revisionId || !UUID.test(revisionId) || !templateId || !UUID.test(templateId)) {
        return c.json({ error: 'invalid_export', message: 'Choose a template and revision.' }, 400)
      }
      const template = await findWorkspaceTemplate(workspace.id, templateId)
      const presentation = await buildQuotePresentation(workspace.id, pathId(c), revisionId, true)
      if (!template || presentation === 'not_found') {
        return c.json({ error: 'not_found', message: 'No such quote or template.' }, 404)
      }
      if (presentation === 'not_ready') {
        return c.json(
          {
            error: 'not_ready',
            message: 'Wait for at least one part to receive machining times before exporting.',
          },
          409,
        )
      }
      const { workspace: brand } = presentation
      const model = { ...presentation.model, paymentUrl: existingPaymentUrl(presentation.revision) }
      const thumbnails = await loadQuoteThumbnails(workspace.id, apiKey, thumbnailPartIds(model))
      const rendered = await emailOutput(
        template.config,
        model,
        logoDataUrl(brand),
        thumbnailDataUrls(thumbnails),
      )
      c.header('Cache-Control', 'no-store')
      // Whether a send reaches anyone, so the dialog says so before it is pressed.
      return c.json({ ...rendered, delivers: getMailer().delivers })
    }),
  )

  app.post(
    '/api/quotes/:id/email-send',
    workspaceGuard(async ({ workspace, apiKey }, c) => {
      const input = await body(c)
      const revisionId = text(input.revisionId)
      const templateId = text(input.templateId)
      if (!revisionId || !UUID.test(revisionId) || !templateId || !UUID.test(templateId)) {
        return c.json({ error: 'invalid_send', message: 'Choose a template and revision.' }, 400)
      }
      // A mailer that only logs delivers nothing, so no link is made nor anything rendered for it.
      const mailer = getMailer()
      if (!mailer.delivers) {
        return c.json(
          {
            error: 'email_not_set_up',
            message: 'Email isn’t set up on this server, so nothing was sent.',
          },
          409,
        )
      }
      const template = await findWorkspaceTemplate(workspace.id, templateId)
      const presentation = await buildQuotePresentation(workspace.id, pathId(c), revisionId)
      if (!template || presentation === 'not_found') {
        return c.json({ error: 'not_found', message: 'No such quote or template.' }, 404)
      }
      if (presentation === 'not_ready') {
        return c.json(
          { error: 'not_ready', message: 'Sign off every part before sending a customer quote.' },
          409,
        )
      }
      if (presentation.revision.lockedAt !== null) {
        return c.json(
          {
            error: 'superseded_revision',
            message: 'This revision is locked. Open the latest one.',
          },
          409,
        )
      }
      if (await isRevisionOrdered((await getDb()).manager, revisionId)) {
        return c.json(
          {
            error: 'revision_ordered',
            message:
              'The customer has ordered this revision. Create a new revision to email an update.',
          },
          409,
        )
      }
      const { workspace: brand } = presentation
      const recipient = presentation.model.recipient.email?.trim()
      if (!recipient) {
        return c.json(
          { error: 'no_recipient', message: 'Add a customer email address before sending.' },
          400,
        )
      }
      if (!EMAIL.test(recipient)) {
        return c.json(
          { error: 'invalid_recipient', message: 'That email address is not valid.' },
          400,
        )
      }
      const link = await sentPaymentUrl(
        template.config,
        // No one total: a line comes in more than one option.
        presentation.model.grandTotal === null,
        workspace.id,
        pathId(c),
        apiKey,
        revisionId,
      )
      if ('failure' in link) {
        return emailLinkRefusal(c, link.failure)
      }
      const model = { ...presentation.model, paymentUrl: link.url }
      const logoUrl = logoDataUrl(brand)
      const logoCidUrl = brand.logoBytes && brand.logoMime ? 'cid:logo@quote' : undefined
      const thumbnails = await loadQuoteThumbnails(workspace.id, apiKey, thumbnailPartIds(model))
      const email = await emailOutput(
        template.config,
        model,
        logoCidUrl,
        thumbnailCidUrls(thumbnails),
      )
      const pdf = await renderQuotePdf({
        config: template.config,
        model,
        ...(logoUrl === undefined ? {} : { logoDataUrl: logoUrl }),
        thumbnailUrls: thumbnailDataUrls(thumbnails),
      })
      if (pdf.byteLength > 15_000_000) {
        return c.json({ error: 'pdf_too_large', message: 'That quote is too large to email.' }, 413)
      }
      const filename = quotePdfFilename(model.reference)
      try {
        await mailer.send({
          to: recipient,
          subject: email.subject,
          html: email.html,
          text: email.text,
          tag: 'quote',
          attachments: [
            {
              filename,
              contentType: 'application/pdf',
              content: Buffer.from(pdf).toString('base64'),
            },
            ...(brand.logoBytes && brand.logoMime && logoCidUrl && email.html.includes(logoCidUrl)
              ? [
                  {
                    filename: brand.logoMime === 'image/jpeg' ? 'logo.jpg' : 'logo.png',
                    contentType: brand.logoMime,
                    content: brand.logoBytes.toString('base64'),
                    contentId: logoCidUrl,
                  },
                ]
              : []),
            ...Object.entries(thumbnails).map(([partId, thumbnail]: [string, QuoteThumbnail]) => ({
              filename: `part-${partId}.png`,
              contentType: thumbnail.contentType,
              content: thumbnail.base64,
              contentId: `cid:part-${partId}@quote`,
            })),
          ],
        })
      } catch (error) {
        if (error instanceof EmailError) {
          return c.json({ error: 'send_failed', message: error.message }, 502)
        }
        throw error
      }
      let stamped: Awaited<ReturnType<typeof setQuoteStage>>
      try {
        stamped = await setQuoteStage(workspace.id, pathId(c), 'sent', revisionId, template.id)
      } catch (error) {
        log.error('An emailed quote could not be marked sent', {
          quoteId: pathId(c),
          ...failure(error),
        })
        return c.json(
          {
            sent: true,
            markedSent: false,
            message:
              'Email sent, but its sent status could not be saved. Refresh the quote before taking further action.',
          },
          500,
        )
      }
      if (stamped !== 'saved') {
        return c.json(
          {
            sent: true,
            markedSent: false,
            message: 'Email sent, but this revision changed before its sent status was saved.',
          },
          409,
        )
      }
      return c.json({ sent: true, markedSent: true })
    }),
  )
}
