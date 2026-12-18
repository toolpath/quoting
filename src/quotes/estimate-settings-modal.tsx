import { HelpPopover } from '@toolpath/ui'
import { useState, type FC } from 'react'
import { saveQuoteEstimateProfile, type EstimateProfileInput } from '../api'
import { dropdownProps, Modal } from '../common/modal'
import { Note } from '../common/note'
import { DocsLink } from '../docs/docs-link'
import { ESTIMATE_KIND } from '../profiles/profile-kinds'
import {
  asProfileLineItemDrafts,
  LINE_ITEM_SCOPES_HELP,
  parseProfileLineItemDrafts,
  ProfileLineItemFields,
  type ProfileLineItemDraft,
} from '../profiles/profile-line-items-panel'
import { ProfilePicker } from '../profiles/profile-picker'
import { useProfiles } from '../profiles/use-profiles'

/** Pick the quote's estimate profile and edit it in place. A draft can apply its new default rows. */
export const EstimateSettingsModal: FC<{
  quoteId: string
  revisionId: string
  estimateProfileId: string | null
  sent: boolean
  onSaved: () => void
  onClose: () => void
}> = ({ quoteId, revisionId, estimateProfileId, sent, onSaved, onClose }) => {
  const estimates = useProfiles(ESTIMATE_KIND.api.list)
  const [chosen, setChosen] = useState(estimateProfileId)
  const profile = estimates.profiles.find((estimate) => estimate.id === chosen) ?? null
  const [draft, setDraft] = useState<EstimateProfileInput | null>(() =>
    profile ? ESTIMATE_KIND.toInput(profile) : null,
  )
  const [lineItems, setLineItems] = useState<Array<ProfileLineItemDraft>>(() =>
    asProfileLineItemDrafts(profile?.defaultLineItems ?? []),
  )
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // The chosen profile as it stands, to edit; picking another starts again from that one.
  const [editedProfile, setEditedProfile] = useState(profile)
  if (editedProfile !== profile) {
    setEditedProfile(profile)
    setDraft(profile ? ESTIMATE_KIND.toInput(profile) : null)
    setLineItems(asProfileLineItemDrafts(profile?.defaultLineItems ?? []))
  }
  const edited =
    profile !== null &&
    draft !== null &&
    JSON.stringify(draft) !== JSON.stringify(ESTIMATE_KIND.toInput(profile))

  const submit = async () => {
    if (!profile || !draft) {
      setError('Choose an estimate profile.')
      return
    }
    const defaults = parseProfileLineItemDrafts(lineItems)
    if (!defaults) {
      setError('Enter a name and a valid amount for every line item.')
      return
    }
    const defaultsEdited =
      !sent &&
      JSON.stringify(asProfileLineItemDrafts(defaults)) !==
        JSON.stringify(asProfileLineItemDrafts(profile.defaultLineItems ?? []))
    setBusy(true)
    setError(null)
    try {
      if (edited) {
        const input = ESTIMATE_KIND.sent?.(draft, ESTIMATE_KIND.toInput(profile)) ?? draft
        await ESTIMATE_KIND.api.update(profile.id, input)
      }
      if (profile.id !== estimateProfileId || defaultsEdited) {
        await saveQuoteEstimateProfile(
          quoteId,
          profile.id,
          revisionId,
          defaultsEdited ? defaults : undefined,
        )
      }
      if (edited || profile.id !== estimateProfileId || defaultsEdited) {
        onSaved()
      } else {
        onClose()
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save the estimate settings.')
      setBusy(false)
    }
  }

  const Fields = ESTIMATE_KIND.Fields
  return (
    <Modal
      title="Estimate settings"
      size="lg"
      submitLabel={busy ? 'Saving…' : 'Save'}
      error={error ?? estimates.error}
      busy={busy}
      onSubmit={() => void submit()}
      onClose={onClose}
    >
      <ProfilePicker
        label="Estimate profile"
        noun="estimate profile"
        profiles={estimates.profiles}
        value={profile}
        loading={estimates.loading}
        disabled={busy}
        onChange={(next) => setChosen(next.id)}
      />
      {draft ? (
        <div className="space-y-3 border-t border-gray-100 pt-4 dark:border-zinc-800">
          <Note kind="hint">Changes to shared rates apply to quotes using this profile.</Note>
          <Fields value={draft} disabled={busy} onChange={setDraft} />
          {sent ? null : (
            <section aria-label="Default line items" className="space-y-2">
              <div className="flex items-center gap-1">
                <h3 className="text-sm font-semibold">Default line items</h3>
                <HelpPopover label="About default line items" popupProps={dropdownProps}>
                  Saving these rows updates the shared profile and applies them to this draft.{' '}
                  {LINE_ITEM_SCOPES_HELP} <DocsLink place="settings/estimates#default-line-items" />
                </HelpPopover>
              </div>
              <ProfileLineItemFields draft={lineItems} disabled={busy} onChange={setLineItems} />
            </section>
          )}
        </div>
      ) : null}
    </Modal>
  )
}
