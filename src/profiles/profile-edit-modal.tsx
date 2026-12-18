import { useState } from 'react'
import { Modal } from '../common/modal'
import { useUnits } from '../common/units-context'
import type { ProfileKind } from './profile-kinds'

/**
 * Creating or editing one profile, of whichever kind.
 *
 * The same dialog for both, because they are the same form and the only difference is which request
 * it ends in. `profile` being null is what says "new".
 *
 * Saving re-prices every part or quote that uses it, which is the reason these are shared records
 * and worth knowing before pressing the button.
 */
export const ProfileEditModal = <
  Summary extends { id: string; name: string },
  Input extends { name: string },
>({
  kind,
  profile,
  initial,
  onSaved,
  onClose,
}: {
  kind: ProfileKind<Summary, Input>
  profile: Summary | null
  /** What a new profile starts as, in place of the kind's blank — a duplicate's copy. */
  initial?: Input | undefined
  onSaved: (profile: Summary) => void
  onClose: () => void
}) => {
  const { units } = useUnits()
  // What it opened with, for a kind that sends only what was changed (`kind.sent`).
  const [opened] = useState<Input>(() =>
    profile ? kind.toInput(profile) : (initial ?? kind.blank(units)),
  )
  const [fields, setFields] = useState<Input>(opened)
  const [error, setError] = useState<string | null>(null)
  /** A refusal the fields say themselves (`kind.fieldRefusal`), or null. */
  const [refused, setRefused] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const { Fields } = kind

  const submit = async () => {
    if (!fields.name.trim()) {
      setError(`Give the ${kind.noun} a name.`)
      return
    }
    setBusy(true)
    setError(null)
    setRefused(null)
    try {
      const edited = { ...fields, name: fields.name.trim() }
      const input = kind.sent ? kind.sent(edited, opened) : edited
      onSaved(profile ? await kind.api.update(profile.id, input) : await kind.api.create(input))
    } catch (err) {
      const atField = kind.fieldRefusal?.(err) ?? null
      setRefused(atField)
      setError(
        atField ? null : err instanceof Error ? err.message : `Could not save the ${kind.noun}.`,
      )
      setBusy(false)
    }
  }

  const title = `${profile ? 'Edit' : 'New'} ${kind.noun}`
  return (
    <Modal
      title={title.charAt(0).toUpperCase() + title.slice(1)}
      submitLabel={busy ? 'Saving…' : 'Save'}
      {...(kind.dialogSize === undefined ? {} : { size: kind.dialogSize })}
      error={error}
      busy={busy}
      onSubmit={() => void submit()}
      onClose={onClose}
    >
      <Fields value={fields} disabled={busy} onChange={setFields} refused={refused} />
    </Modal>
  )
}
