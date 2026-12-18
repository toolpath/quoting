import { CircleNotchIcon } from '@phosphor-icons/react'
import {
  Button,
  Checkbox,
  cn,
  HelpPopover,
  Input,
  TextArea,
  Toast,
  Tooltip,
  Tour,
  FormField,
} from '@toolpath/ui'
import { useEffect, useMemo, useRef, useState, type FC, type ReactNode } from 'react'
import { createTemplate, previewEmailTemplate, previewPdfTemplate, updateTemplate } from '../api'
import { DocsLink } from '../docs/docs-link'
import { Loading } from '../common/loading'
import { failed, succeeded } from '../common/toast-message'
import { HelpMenu } from '../common/top-bar'
import { tourAnchor, useTours, withDocsLinks } from '../common/tours'
import { templateChatPrompt, useTokenAutocomplete } from '../quote-templates/editor'
import {
  defaultTemplateConfig,
  diagnoseTemplateFooter,
  diagnoseTemplateText,
  parseTemplateBody,
  type TemplateDiagnostic,
} from '../quote-templates/model'
import type { QuoteTemplateInput, QuoteTemplateSummary } from '../api'
import { useFormatToolbar } from './format-toolbar'

const initialValue = (template: QuoteTemplateSummary | null): QuoteTemplateInput => ({
  name: template?.name ?? 'New quote template',
  isDefault: template?.isDefault ?? false,
  config: template?.config ?? defaultTemplateConfig(),
})

const byId = (id: string) => () => document.getElementById(id)

/**
 * The editor's tour, down the form and across to the preview. Its own, from its own Help menu: the
 * editor covers the window, Help with it. Problems is left out while there are none.
 */
const EDITOR_TOUR = withDocsLinks([
  {
    id: 'subject',
    anchor: byId('template-subject'),
    title: 'Subject',
    body: 'Words in {{ }} fill in from each quote. Type {{ in the subject, body or footer to pick one.',
    side: 'right',
    docs: 'settings/email-templates#values',
  },
  {
    id: 'body',
    anchor: byId('template-body'),
    title: 'Body',
    body: '{{logo}} places your logo and {{quotePricing}} the price table.',
    side: 'right',
    docs: 'settings/email-templates#body',
  },
  {
    id: 'problems',
    anchor: tourAnchor('template-problems'),
    title: 'Problems',
    body: 'Save and the preview wait until each is fixed. “Did you mean” offers the closest real name.',
    side: 'right',
  },
  {
    id: 'sample',
    anchor: tourAnchor('template-sample'),
    title: 'Quantity options',
    body: 'Previews a part offered at several quantities. It has no total, so a line naming {{grandTotal}} drops out.',
    side: 'bottom',
    docs: 'settings/email-templates#preview',
  },
  {
    id: 'chat',
    anchor: tourAnchor('template-chat-prompt'),
    title: 'Copy chat prompt',
    body: 'Copies this draft and the template rules for an AI chat. Paste its replies into the fields.',
    side: 'top',
    docs: 'settings/email-templates',
  },
])

// Maps diagnostics to absolute character ranges inside the body for the highlight layer.
const diagnosticRanges = (
  body: string,
  diagnostics: Array<TemplateDiagnostic>,
): Array<{ start: number; end: number }> => {
  const lineStarts: Array<number> = [0]
  for (let at = 0; at < body.length; at += 1) {
    if (body[at] === '\n') {
      lineStarts.push(at + 1)
    }
  }
  return diagnostics
    .map((diagnostic) => {
      const lineStart = lineStarts[diagnostic.line - 1] ?? 0
      const position = lineStart + diagnostic.column
      // A formatting mark says how long it is; a token problem is found by its braces.
      if (diagnostic.length !== undefined && diagnostic.length !== 0) {
        return { start: position, end: position + diagnostic.length }
      }
      const lineEndAt = body.indexOf('\n', lineStart)
      const lineEnd = lineEndAt === -1 ? body.length : lineEndAt
      const opener = body.lastIndexOf('{{', position)
      const start = opener >= lineStart ? opener : position
      const nextOpen = body.indexOf('{{', start + 2)
      const limit = nextOpen !== -1 && nextOpen < lineEnd ? nextOpen : lineEnd
      const close = body.indexOf('}}', start)
      return { start, end: close !== -1 && close < limit ? close + 2 : limit }
    })
    .filter((range) => range.end > range.start && range.start < body.length)
}

const highlightSpans = (body: string, diagnostics: Array<TemplateDiagnostic>): Array<ReactNode> => {
  const ranges = diagnosticRanges(body, diagnostics).sort((a, b) => a.start - b.start)
  const nodes: Array<ReactNode> = []
  let cursor = 0
  ranges.forEach((range, at) => {
    // Ranges can overlap (a bad link inside a bad link); draw each character once.
    const start = Math.max(range.start, cursor)
    if (start > cursor) {
      nodes.push(body.slice(cursor, start))
    }
    nodes.push(
      <span
        key={at}
        className="rounded-sm bg-danger/15 underline decoration-danger decoration-wavy decoration-2 underline-offset-2"
      >
        {body.slice(start, Math.max(start, Math.min(range.end, body.length)))}
      </span>,
    )
    cursor = Math.max(cursor, Math.min(range.end, body.length))
  })
  if (cursor < body.length) {
    nodes.push(body.slice(cursor))
  }
  return nodes
}

/** A text field with its formatting toolbar inside one border, the toolbar above the text. */
const FormattedBox = ({
  toolbar,
  panel,
  className,
  children,
}: {
  toolbar: ReactNode
  /** The link bar under the toolbar, or the color picker's dialog, while one is open. */
  panel: ReactNode
  className?: string
  children: ReactNode
}) => (
  <div
    className={cn(
      'flex flex-col overflow-hidden rounded-lg border border-gray-100 focus-within:border-gray-300 dark:border-zinc-700 dark:focus-within:border-zinc-500',
      className,
    )}
  >
    {toolbar}
    {panel}
    {children}
  </div>
)

const BodyEditor = ({
  value,
  diagnostics,
  busy,
  onBodyChange,
}: {
  value: string
  diagnostics: Array<TemplateDiagnostic>
  busy: boolean
  onBodyChange: (next: string) => void
}) => {
  const { editorProps, suggestions } = useTokenAutocomplete<HTMLTextAreaElement>({
    id: 'template-body',
    value,
    body: true,
    disabled: busy,
    onChange: onBodyChange,
  })
  const { toolbar, panel, onShortcut } = useFormatToolbar({
    id: 'template-body',
    editor: editorProps.ref,
    value,
    disabled: busy,
    onChange: onBodyChange,
  })
  const [scrollTop, setScrollTop] = useState(0)

  return (
    <div className="flex h-full min-h-0 flex-col">
      <FormattedBox toolbar={toolbar} panel={panel} className="min-h-0 flex-1">
        <div className="relative min-h-0 flex-1 overflow-hidden">
          <div
            aria-hidden
            className="pointer-events-none absolute inset-0 overflow-hidden text-transparent"
          >
            <div
              className="whitespace-pre-wrap break-words px-3 py-2 font-mono text-sm leading-5"
              style={{ transform: `translateY(-${scrollTop}px)` }}
            >
              {highlightSpans(value, diagnostics)}
            </div>
          </div>
          <textarea
            {...editorProps}
            id="template-body"
            onKeyDown={(event) => {
              if (!onShortcut(event)) {
                editorProps.onKeyDown(event)
              }
            }}
            value={value}
            disabled={busy}
            spellCheck={false}
            aria-label="Template body"
            onScroll={(event) => setScrollTop(event.currentTarget.scrollTop)}
            className="relative block h-full w-full resize-none overflow-y-auto whitespace-pre-wrap break-words bg-transparent px-3 py-2 font-mono text-sm leading-5 outline-none"
          />
        </div>
      </FormattedBox>
      {suggestions}
      {diagnostics.length > 0 ? (
        <ul data-tour="template-problems" className="mt-2 space-y-1">
          {diagnostics.map((diagnostic, at) => (
            <li key={at} className="text-xs text-danger">
              Line {diagnostic.line}: {diagnostic.message}
              {diagnostic.suggestion ? ` Did you mean ${diagnostic.suggestion}?` : ''}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  )
}

const TokenInput = ({
  id,
  name,
  value,
  busy,
  onChange,
}: {
  id: string
  name: string
  value: string
  busy: boolean
  onChange: (next: string) => void
}) => {
  const { editorProps, suggestions } = useTokenAutocomplete<HTMLInputElement>({
    id,
    value,
    body: false,
    disabled: busy,
    onChange,
  })
  return (
    <>
      <Input
        id={id}
        name={name}
        variant="secondary"
        value={value}
        disabled={busy}
        {...editorProps}
      />
      {suggestions}
    </>
  )
}

const TokenFooter = ({
  value,
  busy,
  onChange,
}: {
  value: string
  busy: boolean
  onChange: (next: string) => void
}) => {
  const { editorProps, suggestions } = useTokenAutocomplete<HTMLTextAreaElement>({
    id: 'template-footer',
    value,
    body: false,
    disabled: busy,
    onChange,
  })
  const { toolbar, panel, onShortcut } = useFormatToolbar({
    id: 'template-footer',
    editor: editorProps.ref,
    value,
    disabled: busy,
    inlineOnly: true,
    onChange,
  })
  return (
    <>
      <FormattedBox toolbar={toolbar} panel={panel}>
        <TextArea
          id="template-footer"
          name="footer"
          variant="secondary"
          className="rounded-none border-0 bg-transparent ring-0 focus-within:ring-0 dark:bg-transparent"
          rows={1}
          value={value}
          disabled={busy}
          {...editorProps}
          onKeyDown={(event) => {
            if (!onShortcut(event)) {
              editorProps.onKeyDown(event)
            }
          }}
        />
      </FormattedBox>
      {suggestions}
    </>
  )
}

export const TemplateEditModal: FC<{
  template: QuoteTemplateSummary | null
  initialPreview?: 'email' | 'pdf'
  onClose: () => void
  onSaved: () => void
}> = ({ template, initialPreview = 'email', onClose, onSaved }) => {
  const [value, setValue] = useState(() => initialValue(template))
  const [previewKind, setPreviewKind] = useState<'email' | 'pdf'>(initialPreview)
  const [previewScenario, setPreviewScenario] = useState<'single' | 'byQuantity'>('single')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [preview, setPreview] = useState<{
    kind: 'email' | 'pdf'
    scenario: 'single' | 'byQuantity'
    html?: string
    url?: string
    subject?: string
  } | null>(null)
  const previewUrlRef = useRef<string | null>(null)
  const [previewError, setPreviewError] = useState<string | null>(null)
  const [previewBusy, setPreviewBusy] = useState(true)
  const toasts = Toast.useToastManager()
  const tours = useTours().enabled
  /** The tour's step while it runs. */
  const [tourStep, setTourStep] = useState<number | null>(null)
  const tourButton = useRef<HTMLButtonElement>(null)

  const bodyParsed = useMemo(() => parseTemplateBody(value.config.body), [value.config.body])
  const subjectDiags = useMemo(
    () => diagnoseTemplateText(value.config.subject),
    [value.config.subject],
  )
  const footerDiags = useMemo(
    () => diagnoseTemplateFooter(value.config.footer),
    [value.config.footer],
  )
  const problems = bodyParsed.diagnostics.length + subjectDiags.length + footerDiags.length

  useEffect(
    () => () => {
      if (previewUrlRef.current) {
        URL.revokeObjectURL(previewUrlRef.current)
      }
    },
    [],
  )

  /*
    Each change to what is previewed starts the preview over: reset while rendering, as it changes,
    and rendered afresh by the effect below. Null at first, so the first render starts it too.
  */
  const previewInputs = { previewKind, previewScenario, config: value.config, problems }
  const [previewFor, setPreviewFor] = useState<typeof previewInputs | null>(null)
  if (
    previewFor?.previewKind !== previewInputs.previewKind ||
    previewFor.previewScenario !== previewInputs.previewScenario ||
    previewFor.config !== previewInputs.config ||
    previewFor.problems !== previewInputs.problems
  ) {
    setPreviewFor(previewInputs)
    if (problems > 0) {
      setPreviewBusy(false)
      setPreviewError('Fix the template tokens to update the preview.')
    } else {
      setPreview(null)
      setPreviewError(null)
      setPreviewBusy(true)
    }
  }

  useEffect(() => {
    if (problems > 0) {
      return
    }
    let cancelled = false
    if (previewUrlRef.current) {
      URL.revokeObjectURL(previewUrlRef.current)
      previewUrlRef.current = null
    }
    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          if (previewKind === 'email') {
            const rendered = await previewEmailTemplate(value.config, previewScenario)
            if (!cancelled) {
              setPreview({
                kind: 'email',
                scenario: previewScenario,
                html: rendered.html,
                subject: rendered.subject,
              })
            }
          } else {
            const blob = await previewPdfTemplate(value.config, previewScenario)
            if (!cancelled) {
              const url = URL.createObjectURL(blob)
              previewUrlRef.current = url
              setPreview({ kind: 'pdf', scenario: previewScenario, url })
            }
          }
        } catch (err) {
          if (!cancelled) {
            setPreviewError(err instanceof Error ? err.message : 'Could not render the preview.')
          }
        } finally {
          if (!cancelled) {
            setPreviewBusy(false)
          }
        }
      })()
    }, 300)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [previewKind, previewScenario, value.config, problems])

  const patchConfig = (fields: Partial<QuoteTemplateInput['config']>) =>
    setValue((current) => ({ ...current, config: { ...current.config, ...fields } }))

  const submit = async () => {
    if (!value.name.trim()) {
      setError('Give the template a name.')
      return
    }
    setBusy(true)
    setError(null)
    try {
      const input = { ...value, name: value.name.trim() }
      if (template) {
        await updateTemplate(template.id, input)
      } else {
        await createTemplate(input)
      }
      onSaved()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save the template.')
      setBusy(false)
    }
  }

  const copyChatPrompt = async () => {
    try {
      await navigator.clipboard.writeText(templateChatPrompt(value))
      toasts.add(succeeded('Chat prompt copied', 'Paste it into a chat to design this template.'))
    } catch (_error) {
      toasts.add(failed('Could not copy chat prompt', 'Check clipboard access and try again.'))
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-white dark:bg-zinc-900" role="presentation">
      <form
        onSubmit={(event) => {
          event.preventDefault()
          if (problems === 0) {
            void submit()
          }
        }}
        role="dialog"
        aria-modal="true"
        aria-label={template ? 'Edit template' : 'New template'}
        className="flex h-dvh min-h-0 w-full flex-col overflow-hidden"
      >
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-gray-100 px-6 py-3 dark:border-zinc-800">
          <h2 className="text-lg font-bold text-gray-600 dark:text-zinc-50">
            {template ? 'Edit template' : 'New template'}
          </h2>
          <div className="flex items-center gap-2">
            <span className="text-xs text-gray-300 dark:text-zinc-400">Email and PDF</span>
            {tours ? (
              <HelpMenu
                ref={tourButton}
                onStart={() => setTourStep(0)}
                page="settings/email-templates"
              />
            ) : null}
          </div>
        </div>
        {error ? (
          <p role="alert" className="shrink-0 px-6 py-2 text-sm text-danger">
            {error}
          </p>
        ) : null}
        <div className="grid min-h-0 flex-1 overflow-y-auto lg:grid-cols-[minmax(24rem,0.45fr)_minmax(0,0.55fr)] lg:overflow-hidden">
          <div className="order-2 flex min-h-0 flex-col gap-2 overflow-y-auto px-5 py-3 lg:order-1">
            <div>
              <FormField label="Template name">
                <Input
                  id="template-name"
                  name="name"
                  variant="secondary"
                  required
                  value={value.name}
                  disabled={busy}
                  onValueChange={(next) => setValue({ ...value, name: next ?? '' })}
                />
              </FormField>
            </div>
            <div>
              <div className="mb-1 flex items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-gray-600 dark:text-zinc-100">
                  Email options
                </h3>
                <label
                  htmlFor="template-default"
                  className="flex items-center gap-2 text-xs text-gray dark:text-zinc-300"
                >
                  <Checkbox
                    id="template-default"
                    name="default-template"
                    checked={value.isDefault}
                    disabled={busy || template?.isDefault === true}
                    onChange={(checked) => setValue({ ...value, isDefault: checked })}
                  />
                  Default template
                </label>
              </div>
              <FormField label="Subject">
                <TokenInput
                  id="template-subject"
                  name="subject"
                  value={value.config.subject}
                  busy={busy}
                  onChange={(subject) => patchConfig({ subject })}
                />
              </FormField>
              {subjectDiags.length > 0 ? (
                <ul data-tour="template-problems" className="mt-2 space-y-1">
                  {subjectDiags.map((diagnostic, at) => (
                    <li key={at} className="text-xs text-danger">
                      {diagnostic.message}
                      {diagnostic.suggestion ? ` Did you mean ${diagnostic.suggestion}?` : ''}
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
            {/* Not a label: the toolbar's buttons sit inside, and the text box names itself. */}
            <div className="flex h-72 min-h-0 shrink-0 flex-col text-sm text-gray lg:h-auto lg:min-h-[13rem] lg:flex-1 lg:shrink dark:text-zinc-300">
              <div className="flex items-center gap-1">
                <label htmlFor="template-body">Body</label>
                <HelpPopover label="About Body">
                  {'{{quotePricing}}'} draws the quoted options, the order’s charges and the total.
                  Without it the options table still prints after your last line, with no total.{' '}
                  {'{{charges}}'} places the charges yourself.{' '}
                  <DocsLink place="settings/email-templates#body" />
                </HelpPopover>
              </div>
              <div className="mt-1 min-h-0 flex-1">
                <BodyEditor
                  value={value.config.body}
                  diagnostics={bodyParsed.diagnostics}
                  busy={busy}
                  onBodyChange={(body) => patchConfig({ body })}
                />
              </div>
            </div>
            {/* Not a Field: its wrapping label would send clicks to the first toolbar button. */}
            <div className="shrink-0 text-sm text-gray dark:text-zinc-300">
              <label htmlFor="template-footer">Footer text</label>
              <div className="mt-1">
                <TokenFooter
                  value={value.config.footer}
                  busy={busy}
                  onChange={(footer) => patchConfig({ footer })}
                />
              </div>
            </div>
            {footerDiags.length > 0 ? (
              <ul data-tour="template-problems" className="space-y-1">
                {footerDiags.map((diagnostic, at) => (
                  <li key={at} className="text-xs text-danger">
                    {diagnostic.message}
                    {diagnostic.suggestion ? ` Did you mean ${diagnostic.suggestion}?` : ''}
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
          <div className="order-1 flex h-[70vh] min-h-0 flex-col bg-gray-50 p-4 lg:order-2 lg:h-full lg:border-l lg:border-gray-100 lg:p-5 dark:border-zinc-800 dark:bg-zinc-950">
            <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-gray-100 bg-white shadow-sm dark:border-zinc-700 dark:bg-zinc-900">
              <div className="flex items-center justify-between gap-2 border-b border-gray-100 px-3 py-2 dark:border-zinc-800">
                <span className="flex items-center gap-1 text-xs font-semibold text-gray-600 dark:text-zinc-100">
                  Live {previewKind.toUpperCase()} preview
                  <HelpPopover label="About the preview" side="bottom" align="start">
                    Preview uses sample values. Exports use the selected quote’s stored values.{' '}
                    <DocsLink place="settings/email-templates#preview" />
                  </HelpPopover>
                  {previewBusy ? (
                    <CircleNotchIcon
                      weight="bold"
                      className="size-3.5 animate-spin text-gray-300 dark:text-zinc-400"
                      aria-hidden
                    />
                  ) : null}
                </span>
                <div className="flex gap-1">
                  <Button
                    type="button"
                    size="sm"
                    variant={previewKind === 'email' ? 'secondary' : 'muted'}
                    onClick={() => setPreviewKind('email')}
                  >
                    Email
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant={previewKind === 'pdf' ? 'secondary' : 'muted'}
                    onClick={() => setPreviewKind('pdf')}
                  >
                    PDF
                  </Button>
                </div>
              </div>
              <div
                data-tour="template-sample"
                className="flex items-center gap-2 border-b border-gray-100 px-3 py-1.5 text-xs dark:border-zinc-800"
              >
                <span className="text-gray-300 dark:text-zinc-400">Sample:</span>
                <Button
                  type="button"
                  size="sm"
                  variant={previewScenario === 'single' ? 'secondary' : 'muted'}
                  onClick={() => setPreviewScenario('single')}
                >
                  Single quantity
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant={previewScenario === 'byQuantity' ? 'secondary' : 'muted'}
                  onClick={() => setPreviewScenario('byQuantity')}
                >
                  Quantity options
                </Button>
              </div>
              {preview?.kind === previewKind &&
              preview.scenario === previewScenario &&
              preview.subject ? (
                <div className="border-b border-gray-100 px-3 py-2 text-xs text-gray dark:border-zinc-800 dark:text-zinc-300">
                  Subject: {preview.subject}
                </div>
              ) : null}
              {preview?.kind === previewKind &&
              preview.scenario === previewScenario &&
              preview.html ? (
                <iframe
                  title="Sample email preview"
                  srcDoc={preview.html}
                  sandbox=""
                  className="min-h-0 w-full flex-1 bg-white"
                />
              ) : preview?.kind === previewKind &&
                preview.scenario === previewScenario &&
                preview.url ? (
                <iframe
                  title="Sample PDF preview"
                  src={preview.url}
                  className="min-h-0 w-full flex-1 bg-white"
                />
              ) : (
                <div className="flex min-h-0 flex-1 items-center justify-center p-4 text-center text-xs text-gray-300 dark:text-zinc-400">
                  {previewError ?? <Loading />}
                </div>
              )}
            </div>
          </div>
        </div>
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-gray-100 px-6 py-3 dark:border-zinc-800">
          <Tooltip tip="Copies the draft and its fields as a prompt for an AI chat">
            <Button
              type="button"
              variant="secondary"
              data-tour="template-chat-prompt"
              onClick={() => void copyChatPrompt()}
            >
              Copy chat prompt
            </Button>
          </Tooltip>
          <div className="flex items-center gap-2">
            <Button type="button" variant="secondary" onClick={onClose}>
              Cancel
            </Button>
            <Button
              type="submit"
              variant="success"
              isLoading={busy}
              disabled={busy || problems > 0}
            >
              {problems > 0
                ? `Save template · ${problems} ${problems === 1 ? 'problem' : 'problems'}`
                : 'Save template'}
            </Button>
          </div>
        </div>
      </form>
      {/* Drawn from inside the editor, so a press on it reaches the dialogs around the editor as
          one inside it, and none of them closes. */}
      <Tour
        open={tourStep !== null}
        steps={EDITOR_TOUR}
        step={tourStep ?? 0}
        onStepChange={setTourStep}
        onClose={() => setTourStep(null)}
        finalFocus={tourButton}
      />
    </div>
  )
}
