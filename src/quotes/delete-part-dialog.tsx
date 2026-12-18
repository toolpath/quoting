import { Dialog } from '@toolpath/ui'
import type { FC } from 'react'

/**
 * Confirming that a part should go.
 *
 * The estimate goes with it — the machining times, and every correction somebody made to them —
 * which is the work worth warning about. The analysed part at Toolpath is untouched, so
 * re-uploading the same file does not mean paying to analyse it again.
 */
export const DeletePartDialog: FC<{ name: string }> = ({ name }) => (
  <Dialog variant="danger">
    <Dialog.Title>Delete “{name}”</Dialog.Title>
    <Dialog.Message>
      Removes the part and its estimate from the quote. This can’t be undone.
    </Dialog.Message>
    <Dialog.Actions>
      <Dialog.Dismiss>Cancel</Dialog.Dismiss>
      <Dialog.Confirm>Delete part</Dialog.Confirm>
    </Dialog.Actions>
  </Dialog>
)

/**
 * Confirming that an assembly should go: every part of it, and each one's estimate, go with it.
 * `parts` counts its parts marked: a body not quoted is none of them.
 */
export const DeleteAssemblyDialog: FC<{ name: string; parts: number }> = ({ name, parts }) => (
  <Dialog variant="danger">
    <Dialog.Title>Delete “{name}”</Dialog.Title>
    <Dialog.Message>
      {parts === 0
        ? 'Removes the assembly, with no part marked, from the quote. This can’t be undone.'
        : `Removes the assembly, its ${parts} ${parts === 1 ? 'part' : 'parts'} and their estimates from the quote. This can’t be undone.`}
    </Dialog.Message>
    <Dialog.Actions>
      <Dialog.Dismiss>Cancel</Dialog.Dismiss>
      <Dialog.Confirm>Delete assembly</Dialog.Confirm>
    </Dialog.Actions>
  </Dialog>
)
