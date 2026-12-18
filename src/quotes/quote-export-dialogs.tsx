import { Button, Checkbox, Combobox, Dialog, Input, Toggle, FormField } from '@toolpath/ui'
import { useState, type FC } from 'react'
import {
  ApiError,
  exportQuoteEmail,
  exportQuotePdf,
  sendQuoteEmail,
  type QuoteDetail,
  type QuoteTemplateSummary,
} from '../api'
import { download } from '../common/download'
import { fileStem } from '../quote-templates/model'
import { Loading } from '../common/loading'
import { Modal } from '../common/modal'
import { Note } from '../common/note'
import { TemplateListModal } from '../templates/template-manager'
import { useObjectUrl, usePackingSlip, useQuoteExport } from './use-quote-export'
import {
  PACKING_SLIP_LAYOUT_NAMES,
  parsePackingSlipLayout,
  type PackingSlipLayout,
} from './packing-slip-layout'
import { SendQuoteDialog } from './send-quote-dialog'
import { itemWord } from './assembly-rows'
import { TICKED_BOX } from './options/styles'

const filename = (quote: QuoteDetail, extension: string): string =>
  `${fileStem(quote.reference)}.${extension}`

const TemplatePicker: FC<{
  templates: Array<QuoteTemplateSummary>
  selected: string
  busy: boolean
  onChange: (id: string) => void
}> = ({ templates, selected, busy, onChange }) => (
  <div className="w-full min-w-0 sm:w-72 sm:max-w-full">
    <FormField label="Template">
      <Combobox<QuoteTemplateSummary>
        items={templates}
        value={templates.find((template) => template.id === selected) ?? null}
        onValueChange={(template) => {
          if (template) {
            onChange(template.id)
          }
        }}
        itemToStringLabel={(template) =>
          `${template.name}${template.isDefault ? ' (default)' : ''}`
        }
        itemToStringValue={(template) => template.name}
        isItemEqualToValue={(a, b) => a.id === b.id}
        disabled={busy || templates.length === 0}
        size="md"
        variant="secondary"
      >
        <Combobox.Button placeholder="Choose a template" />
        <Combobox.Input placeholder="Search templates…" />
        <Combobox.Popover>
          <Combobox.List>
            {(template: QuoteTemplateSummary) => (
              <Combobox.Item key={template.id} value={template}>
                {template.name}
                {template.isDefault ? ' (default)' : ''}
              </Combobox.Item>
            )}
          </Combobox.List>
          <Combobox.Empty>No templates found.</Combobox.Empty>
        </Combobox.Popover>
      </Combobox>
    </FormField>
  </div>
)

const PreviewPlaceholder: FC<{ busy: boolean; error: string | null }> = ({ busy, error }) => (
  <div
    role={error ? 'alert' : undefined}
    className="flex min-h-[50vh] flex-1 items-center justify-center rounded-xl border border-gray-100 bg-gray-50 p-6 text-center text-sm text-gray-300 lg:min-h-0 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-400"
  >
    {error ?? (busy ? <Loading /> : 'Choose a template to preview.')}
  </div>
)

const TemplateControls: FC<{
  templates: Array<QuoteTemplateSummary>
  selected: string
  busy: boolean
  onSelect: (id: string) => void
  onManage: () => void
}> = ({ templates, selected, busy, onSelect, onManage }) => (
  <div className="flex shrink-0 flex-wrap items-end gap-3">
    <TemplatePicker templates={templates} selected={selected} busy={busy} onChange={onSelect} />
    <Button type="button" variant="secondary" onClick={onManage} disabled={busy}>
      Manage templates
    </Button>
  </div>
)

/** In a preview's header, beside its title: the way back to the quote it covers. */
const CloseButton: FC<{ label: string; onClose: () => void }> = ({ label, onClose }) => (
  <Button type="button" variant="secondary" onClick={onClose}>
    {label}
  </Button>
)

export const ExportPdfModal: FC<{
  quote: QuoteDetail
  beforeExport: () => Promise<void>
  onClose: () => void
}> = ({ quote, beforeExport, onClose }) => {
  const exportState = useQuoteExport({ quote, beforeExport, load: exportQuotePdf })
  const {
    templates,
    loadError,
    selected,
    setTemplateId,
    managingTemplates,
    setManagingTemplates,
    closeTemplateManager,
    result: preview,
    error,
    busy,
  } = exportState
  const previewUrl = useObjectUrl(preview)

  if (managingTemplates) {
    return <TemplateListModal initialPreview="pdf" onClose={closeTemplateManager} />
  }

  return (
    <Modal
      title="Export PDF"
      headerAction={<CloseButton label="Close PDF" onClose={onClose} />}
      submitLabel="Download PDF"
      error={error ?? loadError}
      busy={busy}
      submitDisabled={!previewUrl}
      pane
      onSubmit={() => {
        if (preview) {
          download(preview, filename(quote, 'pdf'))
          onClose()
        }
      }}
      onClose={onClose}
    >
      <TemplateControls
        templates={templates}
        selected={selected}
        busy={busy}
        onSelect={setTemplateId}
        onManage={() => setManagingTemplates(true)}
      />
      {previewUrl ? (
        <iframe
          title="Quote PDF preview"
          src={previewUrl}
          className="min-h-[50vh] w-full flex-1 rounded-xl border border-gray-100 bg-white lg:min-h-0 dark:border-zinc-700"
        />
      ) : (
        <PreviewPlaceholder busy={busy} error={error ?? loadError} />
      )}
    </Modal>
  )
}

/**
 * A won quote's packing slip, previewed as its PDF: what the customer chose, without prices. The
 * shop picks a page for each shipment or every item together, and the preview follows.
 */
export const PackingSlipModal: FC<{ quote: QuoteDetail; onClose: () => void }> = ({
  quote,
  onClose,
}) => {
  const [layout, setLayout] = useState<PackingSlipLayout>('shipments')
  const { slip, error, busy } = usePackingSlip(quote.id, quote.revision.id, layout)
  const previewUrl = useObjectUrl(slip?.blob ?? null)

  return (
    <Modal
      title="Packing slip"
      headerAction={<CloseButton label="Close packing slip" onClose={onClose} />}
      submitLabel="Download packing slip"
      error={error}
      busy={busy}
      submitDisabled={!previewUrl}
      pane
      onSubmit={() => {
        if (slip) {
          download(slip.blob, slip.filename)
          onClose()
        }
      }}
      onClose={onClose}
    >
      <span>
        <Toggle
          value={layout}
          onValueChange={(value) => {
            const picked = parsePackingSlipLayout(value)
            if (picked) {
              setLayout(picked)
            }
          }}
          size="lg"
        >
          <Toggle.Item value="shipments">{PACKING_SLIP_LAYOUT_NAMES.shipments}</Toggle.Item>
          <Toggle.Item value="together">{PACKING_SLIP_LAYOUT_NAMES.together}</Toggle.Item>
        </Toggle>
      </span>
      {previewUrl ? (
        <iframe
          title="Packing slip preview"
          src={previewUrl}
          className="min-h-[50vh] w-full flex-1 rounded-xl border border-gray-100 bg-white lg:min-h-0 dark:border-zinc-700"
        />
      ) : (
        <PreviewPlaceholder busy={busy} error={error} />
      )}
    </Modal>
  )
}

/** A value the email is sent with, shown as its field: read, never typed. */
const SentWith: FC<{ label: string; name: string; value: string }> = ({ label, name, value }) => (
  <FormField label={label}>
    <Input id={name} name={name} variant="secondary" readOnly value={value} />
  </FormField>
)

/** The read-only box that shows the message as it is sent; the template is where it changes. */
const MESSAGE_BOX =
  'block w-full resize-y rounded-md border border-gray-100 bg-white px-3 py-2 text-sm text-gray-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-info/75 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100'

const noChange = () => undefined

/** Why the quote cannot be emailed now, in a few words with no full stop; null when it can. */
const whyNotSendable = (quote: QuoteDetail, canSend: boolean): string | null => {
  if (quote.payment) {
    return 'Paid revisions can’t be sent'
  }
  if (quote.revision.locked) {
    return 'Read-only revision'
  }
  return canSend ? null : `Sign off every ${itemWord(quote.parts)} first`
}

export const ExportEmailModal: FC<{
  quote: QuoteDetail
  canSend: boolean
  beforeExport: () => Promise<void>
  onPreviewPdf: () => void
  onSent: () => void
  onClose: () => void
}> = ({ quote, canSend, beforeExport, onPreviewPdf, onSent, onClose }) => {
  // The email is written from the template its estimate profile sends with, else the default.
  const {
    loadError,
    selected,
    result: rendered,
    error,
    setError,
    busy,
  } = useQuoteExport({ quote, beforeExport, load: exportQuoteEmail })
  const [sending, setSending] = useState(false)
  const [sentWithoutStamp, setSentWithoutStamp] = useState(false)
  const { confirm } = Dialog.useDialog()

  const sendEmail = async () => {
    const recipient = quote.customer.email
    if (
      !rendered ||
      !selected ||
      !recipient ||
      whyNotSendable(quote, canSend) !== null ||
      sending ||
      sentWithoutStamp
    ) {
      return
    }
    if (!(await confirm(<SendQuoteDialog reference={quote.reference} email={recipient} />))) {
      return
    }
    setSending(true)
    setError(null)
    try {
      await sendQuoteEmail(quote.id, quote.revision.id, selected)
      onSent()
    } catch (err) {
      if (err instanceof ApiError && err.body?.sent === true) {
        setSentWithoutStamp(true)
      }
      setError(err instanceof Error ? err.message : 'Could not send the quote email.')
    } finally {
      setSending(false)
    }
  }

  const notSendable = whyNotSendable(quote, canSend)

  return (
    <Modal
      title={quote.reference ? `Email quote ${quote.reference}` : 'Email quote'}
      submitLabel={sending ? 'Sending…' : 'Send email'}
      error={error ?? loadError}
      busy={busy || sending}
      submitDisabled={
        !rendered || !selected || !quote.customer.email || notSendable !== null || sentWithoutStamp
      }
      size="lg"
      footerAction={
        <Button type="button" variant="secondary" onClick={onPreviewPdf}>
          Preview PDF
        </Button>
      }
      onSubmit={() => void sendEmail()}
      onClose={onClose}
    >
      <div className="flex flex-col gap-4">
        <SentWith
          label="To"
          name="email-to"
          value={quote.customer.email ?? 'Add a customer email address to send'}
        />
        {notSendable ? (
          <p className="text-sm text-gray-600 dark:text-zinc-100">{notSendable}</p>
        ) : null}
        {rendered?.delivers === false ? (
          <Note kind="hint" docs="troubleshooting#email-not-delivered">
            Email isn’t set up on this server, so nothing is delivered: export the PDF and send it
            yourself.
          </Note>
        ) : null}
        <SentWith label="Subject" name="email-subject" value={rendered?.subject ?? ''} />
        <FormField label="Message">
          <textarea
            name="email-message"
            readOnly
            rows={6}
            value={rendered?.text.trim() ?? (busy ? 'Writing the email…' : '')}
            className={MESSAGE_BOX}
          />
        </FormField>
        <div className="flex items-center gap-2 self-start text-sm text-gray-600 dark:text-zinc-100">
          <Checkbox
            name="mark-sent"
            aria-label="Mark the quote as sent"
            size="sm"
            checked
            className={TICKED_BOX}
            disabled
            onChange={noChange}
          />
          Mark the quote as sent
        </div>
      </div>
    </Modal>
  )
}
