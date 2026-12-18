import { DotsThreeVerticalIcon, PlusIcon, UploadSimpleIcon } from '@phosphor-icons/react'
import { Button, Dialog, IconButton, Input, Menu, FormField } from '@toolpath/ui'
import { useEffect, useRef, useState, type FC } from 'react'
import {
  deleteBrandLogo,
  deleteTemplate,
  fetchBrandLogo,
  fetchBrandSettings,
  fetchTemplates,
  saveBrandSettings,
  uploadBrandLogo,
  type BrandSettings,
  type QuoteTemplateSummary,
} from '../api'
import { reason } from '../common/toast-message'
import { TemplateEditModal } from './template-edit-modal'

/**
 * The workspace's quote templates and the brand kit they use: a section of the Estimates settings
 * tab, and the body of the dialog the export dialogs open to manage templates without leaving the
 * quote.
 */
export const TemplateManager: FC<{ initialPreview?: 'email' | 'pdf' | undefined }> = ({
  initialPreview = 'email',
}) => {
  const [templates, setTemplates] = useState<Array<QuoteTemplateSummary>>([])
  const [brand, setBrand] = useState<BrandSettings | null>(null)
  const [editing, setEditing] = useState<QuoteTemplateSummary | null>(null)
  const [creating, setCreating] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [logoUrl, setLogoUrl] = useState<string | null>(null)
  // No logo, no picture: dropped while rendering rather than in the effect that fetches one.
  if (!brand?.hasLogo && logoUrl !== null) {
    setLogoUrl(null)
  }
  const [logoRevision, setLogoRevision] = useState(0)
  const file = useRef<HTMLInputElement>(null)
  const { confirm } = Dialog.useDialog()

  const reload = async () => {
    try {
      const [nextTemplates, nextBrand] = await Promise.all([fetchTemplates(), fetchBrandSettings()])
      setTemplates(nextTemplates)
      setBrand(nextBrand)
      setError(null)
    } catch (err) {
      setError(reason(err, 'Could not load templates.'))
    }
  }

  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- reload sets state only once its requests answer, never while the effect runs
    void reload()
  }, [])

  useEffect(() => {
    let cancelled = false
    let objectUrl: string | null = null
    if (!brand?.hasLogo) {
      return
    }
    fetchBrandLogo()
      .then((logo) => {
        if (cancelled || !logo) {
          return
        }
        objectUrl = URL.createObjectURL(logo)
        setLogoUrl(objectUrl)
      })
      .catch(() => setLogoUrl(null))
    return () => {
      cancelled = true
      if (objectUrl) {
        URL.revokeObjectURL(objectUrl)
      }
    }
  }, [brand?.hasLogo, brand?.logoMime, logoRevision])

  const saveBrand = async () => {
    if (!brand) {
      return
    }
    setBusy(true)
    try {
      setBrand(
        await saveBrandSettings({
          senderEmail: brand.senderEmail,
        }),
      )
    } catch (err) {
      setError(reason(err, 'Could not save brand settings.'))
    } finally {
      setBusy(false)
    }
  }

  const upload = async (logo: File | undefined) => {
    if (!logo) {
      return
    }
    try {
      await uploadBrandLogo(logo)
      await reload()
      setLogoRevision((current) => current + 1)
    } catch (err) {
      setError(reason(err, 'Could not upload the logo.'))
    }
  }

  const removeLogo = async () => {
    try {
      await deleteBrandLogo()
      await reload()
      setLogoRevision((current) => current + 1)
    } catch (err) {
      setError(reason(err, 'Could not remove the logo.'))
    }
  }

  const removeTemplate = async (template: QuoteTemplateSummary) => {
    if (
      !(await confirm(
        <div>
          <h2 className="text-lg font-bold">Delete template?</h2>
          <p className="mt-2 text-sm">“{template.name}” will no longer be available for exports.</p>
        </div>,
      ))
    ) {
      return
    }
    try {
      await deleteTemplate(template.id)
      await reload()
    } catch (err) {
      setError(reason(err, 'Could not delete the template.'))
    }
  }

  return (
    <>
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-bold text-gray-600 dark:text-zinc-50">Email templates</h2>
        <div className="flex gap-2">
          <Button variant="secondary" onClick={() => setCreating(true)}>
            <span className="flex items-center gap-1 whitespace-nowrap">
              <PlusIcon className="size-3.5" aria-hidden />
              Template
            </span>
          </Button>
        </div>
      </div>
      {error ? (
        <p role="alert" className="mt-2 text-sm text-danger">
          {error}
        </p>
      ) : null}
      <section className="mt-5 rounded-xl border border-gray-100 p-4 dark:border-zinc-800">
        <h3 className="text-sm font-semibold text-gray-600 dark:text-zinc-100">
          Organization brand kit
        </h3>
        <div className="mt-3">
          <FormField label="Contact email">
            <Input
              id="brand-sender-email"
              name="senderEmail"
              variant="secondary"
              type="email"
              placeholder="quotes@example.com"
              value={brand?.senderEmail ?? ''}
              onValueChange={(next) =>
                brand && setBrand({ ...brand, senderEmail: next?.trim() ? next : null })
              }
            />
          </FormField>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <input
            ref={file}
            className="hidden"
            type="file"
            accept="image/png,image/jpeg"
            onChange={(event) => {
              void upload(event.target.files?.[0])
              event.currentTarget.value = ''
            }}
          />
          <Button variant="secondary" onClick={() => file.current?.click()}>
            <span className="flex items-center gap-1 whitespace-nowrap">
              <UploadSimpleIcon className="size-3.5" aria-hidden />
              {brand?.hasLogo ? 'Replace logo' : 'Upload logo'}
            </span>
          </Button>
          {brand?.hasLogo ? (
            <>
              {logoUrl ? (
                <img
                  src={logoUrl}
                  alt="Organization logo"
                  className="h-12 w-32 rounded border border-gray-100 bg-white object-contain p-1 dark:border-zinc-700 dark:bg-zinc-950"
                />
              ) : (
                <span className="text-xs text-gray-300 dark:text-zinc-400">Loading logo…</span>
              )}
              <Button variant="secondary" onClick={() => void removeLogo()}>
                Remove
              </Button>
            </>
          ) : null}
          <div className="flex-1" />
          <Button
            variant="secondary"
            isLoading={busy}
            disabled={!brand || busy}
            onClick={() => void saveBrand()}
          >
            Save brand
          </Button>
        </div>
      </section>
      <section className="mt-5">
        <h3 className="mb-2 text-sm font-semibold text-gray-600 dark:text-zinc-100">
          Quote templates
        </h3>
        <div className="divide-y divide-gray-100 rounded-xl border border-gray-100 dark:divide-zinc-800 dark:border-zinc-800">
          {templates.map((template) => (
            <div key={template.id} className="flex items-center gap-3 px-3 py-3">
              <div className="min-w-0 flex-1">
                <Button
                  variant="muted"
                  full
                  className="!w-full !whitespace-normal !bg-transparent !p-0 !text-left"
                  onClick={() => setEditing(template)}
                >
                  <div className="truncate text-sm text-gray-600 dark:text-zinc-100">
                    {template.name}
                  </div>
                  {template.isDefault ? (
                    <div className="text-xs text-gray-300 dark:text-zinc-400">Default</div>
                  ) : null}
                </Button>
              </div>
              <Menu>
                <Menu.Trigger>
                  <IconButton variant="muted" aria-label={`Actions for ${template.name}`}>
                    <DotsThreeVerticalIcon />
                  </IconButton>
                </Menu.Trigger>
                <Menu.Popover>
                  <Menu.Item onClick={() => setEditing(template)}>Edit</Menu.Item>
                  <Menu.Divider />
                  <Menu.Item onClick={() => void removeTemplate(template)}>
                    <span className="text-danger">Delete</span>
                  </Menu.Item>
                </Menu.Popover>
              </Menu>
            </div>
          ))}
        </div>
      </section>
      {editing || creating ? (
        <TemplateEditModal
          template={editing}
          initialPreview={initialPreview}
          onClose={() => {
            setEditing(null)
            setCreating(false)
          }}
          onSaved={() => {
            setEditing(null)
            setCreating(false)
            void reload()
          }}
        />
      ) : null}
    </>
  )
}

/** The template manager as a dialog, for the export dialogs, where leaving the quote would lose it. */
export const TemplateListModal: FC<{ onClose: () => void; initialPreview?: 'email' | 'pdf' }> = ({
  onClose,
  initialPreview,
}) => (
  <div
    className="fixed inset-0 z-50 grid place-items-center bg-gray-900/50 p-4 backdrop-blur-sm dark:bg-black/70"
    // A press on the backdrop itself closes it, not one inside the dialog.
    onMouseDown={(event) => {
      if (event.target === event.currentTarget) {
        onClose()
      }
    }}
    role="presentation"
  >
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Email templates"
      className="max-h-[92vh] w-full max-w-3xl overflow-y-auto rounded-2xl bg-white p-6 shadow-xl dark:bg-zinc-900"
    >
      <TemplateManager initialPreview={initialPreview} />
      <div className="flex justify-end pt-5">
        <Button variant="secondary" onClick={onClose}>
          Done
        </Button>
      </div>
    </div>
  </div>
)
