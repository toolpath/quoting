import { Button, Dialog } from '@toolpath/ui'
import { useState, type FC } from 'react'
import { machineProfileApi, type MachineProfileInput, type MachineProfileSummary } from '../api'
import { Modal } from '../common/modal'
import { reason } from '../common/toast-message'
import { MachineProfileFields, processesOrTiltRefusal, tiltRefusal } from './machine-profile-fields'
import { MACHINE_KIND } from './profile-kinds'
import { DeleteProfileDialog, removeConfirmingProcesses } from './profile-list'

/**
 * One machine, new or saved, in a dialog: its fields (`MachineProfileFields`), saved by Save and
 * not before; a saved one can be deleted, after asking. A refusal of its processes or tilt is said
 * at those fields, any other above them.
 */
export const MachineDialog: FC<{
  /** Null for a new machine. */
  machine: MachineProfileSummary | null
  /** Saved or deleted: the list is read again. */
  onDone: () => void
  onClose: () => void
}> = ({ machine, onDone, onClose }) => {
  const [fields, setFields] = useState<MachineProfileInput>(() =>
    machine ? MACHINE_KIND.toInput(machine) : MACHINE_KIND.blank('in'),
  )
  const [error, setError] = useState<string | null>(null)
  const [refused, setRefused] = useState<string | null>(null)
  const { confirm } = Dialog.useDialog()

  /** What is being done: a save, a delete, or nothing. */
  const [busy, setBusy] = useState<'saving' | 'deleting' | null>(null)

  const run = async (doing: 'saving' | 'deleting', work: () => Promise<boolean>) => {
    setBusy(doing)
    setError(null)
    setRefused(null)
    try {
      if (await work()) {
        onDone()
        return
      }
    } catch (err) {
      const atFields = doing === 'saving' ? processesOrTiltRefusal(err) : null
      setRefused(atFields)
      setError(
        atFields
          ? null
          : doing === 'deleting'
            ? 'Could not delete the machine.'
            : reason(err, 'Could not save the machine.'),
      )
    }
    setBusy(null)
  }

  const save = () => {
    const name = fields.name.trim()
    if (!name) {
      setError('Give the machine a name.')
      return
    }
    const tilt = tiltRefusal(fields)
    if (tilt) {
      setRefused(tilt)
      return
    }
    const input = { ...fields, name }
    void run('saving', async () => {
      await (machine
        ? machineProfileApi.update(machine.id, input)
        : machineProfileApi.create(input))
      return true
    })
  }

  const remove = async (saved: MachineProfileSummary) => {
    if (!(await confirm(<DeleteProfileDialog noun={MACHINE_KIND.noun} name={saved.name} />))) {
      return
    }
    await run('deleting', () =>
      removeConfirmingProcesses(saved.name, confirm, (deleteProcesses) =>
        machineProfileApi.remove(saved.id, deleteProcesses),
      ),
    )
  }

  return (
    <Modal
      title="Machine"
      submitLabel={busy === 'saving' ? 'Saving…' : 'Save'}
      error={error}
      busy={busy !== null}
      cancelWaits
      onSubmit={save}
      onClose={onClose}
      footerAction={
        machine ? (
          <Button
            type="button"
            variant="secondary"
            className="text-danger"
            disabled={busy !== null}
            onClick={() => void remove(machine)}
          >
            {busy === 'deleting' ? 'Deleting…' : 'Delete'}
          </Button>
        ) : undefined
      }
    >
      <MachineProfileFields
        value={fields}
        disabled={busy !== null}
        onChange={setFields}
        refused={refused}
      />
    </Modal>
  )
}
