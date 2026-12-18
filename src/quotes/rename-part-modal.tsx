import { Input, FormField } from '@toolpath/ui'
import { useState, type FC } from 'react'
import { renamePart } from '../api'
import { Modal } from '../common/modal'
import { focusOnMount } from '../common/focus-on-mount'

/**
 * Renaming a part.
 *
 * The one way to do it, reached from the row's menu in the parts list and from the pencil beside
 * the title on the part's own page. The page used to edit the name in place; two ways to change
 * one thing is two sets of validation, two ways to fail, and two behaviours to remember.
 *
 * A dialog rather than an editable cell in the row: the row is already a link with a menu on it,
 * and a third interactive thing inside it would be one too many.
 */
export const RenamePartModal: FC<{
  partId: string
  name: string
  onRenamed: () => void
  onClose: () => void
}> = ({ partId, name, onRenamed, onClose }) => {
  const [value, setValue] = useState(name)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const submit = async () => {
    if (!value.trim()) {
      setError('Give the part a name.')
      return
    }
    setBusy(true)
    setError(null)
    try {
      await renamePart(partId, value.trim())
      onRenamed()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not rename the part.')
      setBusy(false)
    }
  }

  return (
    <Modal
      title="Rename part"
      submitLabel="Save name"
      error={error}
      busy={busy}
      onSubmit={() => void submit()}
      onClose={onClose}
    >
      <FormField label="Part name">
        <Input
          id="part-name"
          name="name"
          variant="secondary"
          required
          ref={focusOnMount}
          value={value}
          disabled={busy}
          onValueChange={(next) => setValue(next ?? '')}
        />
      </FormField>
    </Modal>
  )
}
