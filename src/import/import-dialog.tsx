import { CubeIcon, GearSixIcon } from '@phosphor-icons/react'
import { Checkbox, Combobox, Input, Toggle, FormField } from '@toolpath/ui'
import { useEffect, useState, type FC } from 'react'
import { useAccountCurrency } from '../account/currency-context'
import {
  claimImport,
  createTag,
  estimateProfileApi,
  fetchQuotes,
  machineProfileApi,
  materialApi,
  processApi,
  type ImportResult,
  type PendingImportView,
  type QuoteSummary,
} from '../api'
import { Modal } from '../common/modal'
import { DEBOUNCE_MS } from '../common/search-input'
import { reason } from '../common/toast-message'
import { ProfilePicker } from '../profiles/profile-picker'
import { MACHINE_KIND, MATERIAL_KIND } from '../profiles/profile-kinds'
import { useProfiles } from '../profiles/use-profiles'
import { CustomerChoice, QuoteIdFields } from '../quotes/new-quote-modal'
import { EstimateProfileCell, ProcessCell, ProfileCell } from '../quotes/part-inputs-table'
import { NO_FILTERS } from '../quotes/quote-filters'
import { formatSize } from '../common/file-size'
import { TagsField } from '../quotes/quote-tags'
import { useCustomers } from '../quotes/use-customers'
import { importInputs } from './import-inputs'
import {
  importOptions,
  initialForm,
  partChoice,
  type FileChoice,
  type ImportForm,
} from './import-options'

/**
 * Open quotes to import into, newest first: the sender's first when they are a customer on file.
 * A page of each, which is the quotes anybody is still working on, or of those matching `search`,
 * asked for once typing pauses, as the list pages' search box does.
 */
const useOpenQuotes = (
  customerId: string | null,
  search: string,
): { quotes: Array<QuoteSummary>; error: string | null } => {
  const [quotes, setQuotes] = useState<Array<QuoteSummary>>([])
  const [error, setError] = useState<string | null>(null)
  const typed = search.trim()
  useEffect(() => {
    let cancelled = false
    const open = { ...NO_FILTERS, status: 'not-sent' as const }
    const timeout = setTimeout(
      () =>
        void Promise.all([
          customerId ? fetchQuotes(1, typed, { ...open, customerId }) : null,
          fetchQuotes(1, typed, open),
        ]).then(
          ([theirs, all]) => {
            if (!cancelled) {
              const first = theirs?.quotes ?? []
              setQuotes([
                ...first,
                ...all.quotes.filter((quote) => !first.some((each) => each.id === quote.id)),
              ])
              setError(null)
            }
          },
          (err: unknown) => {
            if (!cancelled) {
              setError(reason(err, 'Could not load the open quotes.'))
            }
          },
        ),
      typed ? DEBOUNCE_MS : 0,
    )
    return () => {
      cancelled = true
      clearTimeout(timeout)
    }
  }, [customerId, typed])
  return { quotes, error }
}

const quoteLabel = (quote: QuoteSummary | null): string =>
  quote ? [quote.reference, quote.customer.name].filter(Boolean).join(' · ') : ''

/**
 * Files sent without a key, imported as chosen here. Everything is filled in as an import without
 * options goes — a new quote for the sender, every file, CAD files as parts on the workspace's
 * defaults — so Enter takes it as it stands, and anything can be changed first.
 */
export const ImportDialog: FC<{
  view: PendingImportView
  onImported: (result: ImportResult) => void
  onClose: () => void
}> = ({ view, onImported, onClose }) => {
  const [form, setForm] = useState<ImportForm>(() => initialForm(view))
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [creatingTags, setCreatingTags] = useState(0)
  const customers = useCustomers()
  const [search, setSearch] = useState('')
  const { quotes, error: quotesError } = useOpenQuotes(view.customerId, search)
  const materials = useProfiles(materialApi.list)
  const machines = useProfiles(machineProfileApi.list)
  const estimates = useProfiles(estimateProfileApi.list)
  const processes = useProfiles(processApi.list)
  const { currency } = useAccountCurrency()
  const estimateProfileId = form.estimateProfileId ?? estimates.profiles[0]?.id ?? null

  const set = (patch: Partial<ImportForm>) => setForm((current) => ({ ...current, ...patch }))
  const setFile = (index: number, patch: Partial<FileChoice>) =>
    setForm((current) => ({
      ...current,
      files: current.files.map((file, at) => (at === index ? { ...file, ...patch } : file)),
    }))

  const submit = async () => {
    if (creatingTags > 0) {
      return
    }
    const options = importOptions(view, { ...form, estimateProfileId })
    if (typeof options === 'string') {
      setError(options)
      return
    }
    setBusy(true)
    setError(null)
    try {
      onImported(await claimImport(view.id, options))
    } catch (err) {
      setError(reason(err, 'Could not import the files.'))
      setBusy(false)
    }
  }

  // The lists a part's material and machine are chosen from; its crib is the server's to fill.
  const profiles = { materials: materials.profiles, machines: machines.profiles, libraries: [] }

  return (
    <Modal
      title="Import files"
      submitLabel="Import"
      error={
        error ??
        quotesError ??
        customers.error ??
        materials.error ??
        machines.error ??
        estimates.error ??
        processes.error
      }
      busy={busy}
      submitDisabled={creatingTags > 0}
      submitReason="Wait for the new tag to finish creating"
      size="xl"
      enterSubmits
      dismissible={false}
      onSubmit={() => void submit()}
      onClose={onClose}
    >
      <div className="min-w-0">
        <p className="truncate text-sm text-gray-600 dark:text-zinc-100">{view.from}</p>
      </div>

      <span>
        <Toggle
          value={form.into}
          disabled={creatingTags > 0}
          onValueChange={(value) => {
            const into = value === 'existing' ? 'existing' : 'new'
            set({ into, tags: into === 'existing' ? (form.quote?.tags ?? []) : [] })
          }}
          size="lg"
          aria-label="Import into"
        >
          <Toggle.Item value="new">New quote</Toggle.Item>
          <Toggle.Item value="existing">Existing quote</Toggle.Item>
        </Toggle>
      </span>

      {form.into === 'existing' ? (
        <FormField label="Quote">
          <Combobox<QuoteSummary>
            items={quotes}
            disabled={creatingTags > 0}
            value={form.quote}
            onValueChange={(quote) => set({ quote, tags: quote?.tags ?? [] })}
            inputValue={search}
            onInputValueChange={setSearch}
            // Opened, the list starts over unsearched, as the kit's own search box does.
            onOpenChange={(open) => {
              if (open) {
                setSearch('')
              }
            }}
            // Searched by the server, which matches the customer's email too, not just the label.
            filter={null}
            itemToStringLabel={quoteLabel}
            // Typed as the kit has them, but the combobox hands over null where nothing is chosen.
            itemToStringValue={(quote: QuoteSummary | null) => quote?.id ?? ''}
            isItemEqualToValue={(a: QuoteSummary | null, b: QuoteSummary | null) => a?.id === b?.id}
            size="lg"
            variant="secondary"
          >
            <Combobox.Button placeholder="Choose an open quote" />
            <Combobox.Input placeholder="Search open quotes…" />
            <Combobox.Popover>
              <Combobox.List>
                {(quote: QuoteSummary) => (
                  <Combobox.Item key={quote.id} value={quote}>
                    {quoteLabel(quote)}
                  </Combobox.Item>
                )}
              </Combobox.List>
              <Combobox.Empty>No open quotes.</Combobox.Empty>
            </Combobox.Popover>
          </Combobox>
        </FormField>
      ) : (
        <>
          <QuoteIdFields
            reference={form.reference}
            dueAt={form.dueAt}
            onReference={(reference) => set({ reference })}
            onDueAt={(dueAt) => set({ dueAt })}
          />
          <ProfilePicker
            label="Estimate profile"
            noun="estimate profile"
            profiles={estimates.profiles}
            value={estimates.profiles.find((profile) => profile.id === estimateProfileId) ?? null}
            loading={estimates.loading}
            disabled={busy}
            onChange={(profile) => set({ estimateProfileId: profile.id })}
          />
          <CustomerChoice
            customers={customers.loading ? null : customers.customers}
            creating={form.creatingCustomer}
            onCreating={(creatingCustomer) => set({ creatingCustomer })}
            existing={
              customers.customers.find((customer) => customer.id === form.customerId) ?? null
            }
            onExisting={(customer) => set({ customerId: customer?.id ?? null })}
            fields={form.customer}
            onFields={(customer) => set({ customer })}
          />
        </>
      )}

      <TagsField
        name={form.into === 'new' ? 'the new quote' : quoteLabel(form.quote) || 'the quote'}
        tags={form.tags}
        onApply={(tag) => set({ tags: [...form.tags, tag] })}
        onRemove={(tag) => set({ tags: form.tags.filter((each) => each.id !== tag.id) })}
        onCreate={(name, color) => {
          setCreatingTags((count) => count + 1)
          void createTag({ name, color })
            .then(
              (tag) => setForm((current) => ({ ...current, tags: [...current.tags, tag] })),
              (err: unknown) => setError(reason(err, `Could not create “${name}”.`)),
            )
            .finally(() => setCreatingTags((count) => count - 1))
        }}
      />

      <div className="overflow-x-auto rounded-md border border-gray-100 dark:border-zinc-800">
        <table className="w-full table-auto text-sm">
          <thead>
            <tr className="border-b border-gray-100 text-left text-xs text-gray-300 dark:border-zinc-800 dark:text-zinc-400">
              <th className="w-px px-3 py-2 font-medium">
                <span className="sr-only">Import</span>
              </th>
              <th className="w-full px-1 py-2 font-medium">File</th>
              <th className="w-px px-3 py-2 font-medium">As</th>
              <th className="w-px px-3 py-2 font-medium">Process</th>
              <th className="w-px px-3 py-2 font-medium">Material</th>
              <th className="w-px px-3 py-2 font-medium">Machine</th>
              <th className="w-px whitespace-nowrap px-3 py-2 font-medium">Estimate profile</th>
            </tr>
          </thead>
          <tbody>
            {view.files.map((file, index) => {
              const choice = form.files[index]
              if (choice === undefined) {
                throw new Error('An import file has no choice in the form')
              }
              const part = choice.kind === 'part'
              const off = !choice.include || busy
              // As the server will import it: the workspace's default process where none is chosen,
              // none where "No process" is, and its material and machine unless chosen over it.
              const inputs = importInputs(partChoice(choice), profiles, processes.profiles)
              const process = processes.profiles.find((each) => each.id === inputs.processId)
              const material = materials.profiles.find((each) => each.id === inputs.materialId)
              const machine = machines.profiles.find((each) => each.id === inputs.machineProfileId)
              return (
                <tr
                  key={file.index}
                  className={`border-b border-gray-100 last:border-b-0 dark:border-zinc-800 ${choice.include ? '' : 'opacity-50'}`}
                >
                  <td className="px-3 py-1.5 align-middle">
                    <Checkbox
                      name={`include-${index}`}
                      aria-label={`Import ${file.name}`}
                      checked={choice.include}
                      disabled={busy}
                      onChange={(include) => setFile(index, { include })}
                    />
                  </td>
                  <td className="max-w-0 px-1 py-1.5">
                    {part ? (
                      <Input
                        id={`part-name-${index}`}
                        name={`partName-${index}`}
                        variant="secondary"
                        size="md"
                        aria-label={`Part name for ${file.name}`}
                        value={choice.name}
                        disabled={off}
                        onValueChange={(name) => setFile(index, { name: name ?? '' })}
                      />
                    ) : null}
                    <span
                      className={`block truncate text-xs ${part ? 'mt-0.5 text-gray-300 dark:text-zinc-400' : 'text-gray-600 dark:text-zinc-100'}`}
                      title={file.name}
                    >
                      {file.name} · {formatSize(file.size)}
                    </span>
                  </td>
                  <td className="px-3 py-1.5">
                    <Toggle
                      value={choice.kind}
                      onValueChange={(kind) =>
                        setFile(index, { kind: kind === 'part' ? 'part' : 'file' })
                      }
                      // Only a CAD file can be a part.
                      disabled={off || file.kind === 'file'}
                      size="md"
                      aria-label={`Import ${file.name} as`}
                    >
                      <Toggle.Item value="part">Part</Toggle.Item>
                      <Toggle.Item value="file">File</Toggle.Item>
                    </Toggle>
                  </td>
                  <td className="px-1 py-1.5">
                    {part ? (
                      <ProcessCell
                        partName={file.name}
                        processes={processes}
                        value={process?.id ?? ''}
                        disabled={off}
                        // The process's material and machine, until one is chosen over it.
                        onChoose={(processId) =>
                          setFile(index, { processId, materialId: null, machineProfileId: null })
                        }
                      />
                    ) : null}
                  </td>
                  <td className="px-1 py-1.5">
                    {part ? (
                      <ProfileCell
                        kind="Material"
                        partName={file.name}
                        Icon={CubeIcon}
                        state={materials}
                        value={material ?? null}
                        mixed={false}
                        describe={(each) => MATERIAL_KIND.describe(each, currency)}
                        disabled={off}
                        onChoose={(each) => setFile(index, { materialId: each.id })}
                      />
                    ) : null}
                  </td>
                  <td className="px-1 py-1.5">
                    {part ? (
                      <ProfileCell
                        kind="Machine"
                        partName={file.name}
                        Icon={GearSixIcon}
                        state={machines}
                        value={machine ?? null}
                        mixed={false}
                        describe={(each) => MACHINE_KIND.describe(each, currency)}
                        disabled={off}
                        onChoose={(each) => setFile(index, { machineProfileId: each.id })}
                      />
                    ) : null}
                  </td>
                  <td className="px-1 py-1.5">
                    {part ? (
                      <EstimateProfileCell
                        partName={file.name}
                        profiles={estimates}
                        value={choice.estimateProfileId}
                        disabled={off}
                        onChoose={(estimateProfileId) => setFile(index, { estimateProfileId })}
                      />
                    ) : null}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </Modal>
  )
}
