import { Dialog } from '@toolpath/ui'
import type { FC } from 'react'
import type { StageOptions } from '../quotes/quote-status'
import { usePlanPage } from './plan-page-bridge'

/**
 * What unsends a sent quote: updating a part to its new plan, changing the plan itself, a recheck
 * against the DFM rules that changes its time, estimating a part without its times, changing a
 * part's count — counting a part not made again among them — or renaming or deleting an assembly.
 */
type Unsending =
  | 'update'
  | 'edit'
  | 'recheck'
  | 'estimate'
  | 'count'
  | 'countMade'
  | 'renameAssembly'
  | 'deletePart'
  | 'deleteAssembly'

/** What is asked about: a part alone, or a part of a split assembly, whose approval is the assembly's. */
export type UnsendSubject = 'part' | 'assembly'

/**
 * What follows for the approval, by default, by what is asked about; a count, or an assembly
 * renamed or deleted, says its own.
 */
const REAPPROVE: Record<UnsendSubject, string> = {
  part: 'this part’s estimate will need approving again',
  assembly: 'the assembly will need approving again',
}

const UNSENDING: Record<
  Unsending,
  {
    title: string
    action: string
    confirm: string
    /** What follows, where it is not `REAPPROVE`'s: one sentence, or one for each subject. */
    after?: string | Record<UnsendSubject, string>
  }
> = {
  update: { title: 'Update to the new plan?', action: 'Updating the part', confirm: 'Update' },
  edit: { title: 'Change a sent quote’s plan?', action: 'Changing its plan', confirm: 'Change it' },
  recheck: {
    title: 'Recheck a sent quote’s part?',
    action: 'The rules now change this part’s time, which',
    confirm: 'Recheck',
  },
  estimate: {
    title: 'Estimate a sent quote’s part without its times?',
    action: 'Estimating this part without its machining times',
    confirm: 'Estimate',
  },
  // A count edit keeps the assembly's approval…
  count: {
    title: 'Change a sent quote’s count?',
    action: 'Changing a part’s count',
    confirm: 'Change it',
    after: 'the assembly keeps its approval',
  },
  // …but for a part not made counted again: a part added, which takes it back.
  countMade: {
    title: 'Make a part of a sent quote?',
    action: 'Counting a part not made adds it to the assembly, which',
    confirm: 'Make it',
    after: 'the assembly will need approving again',
  },
  // A rename keeps the assembly's approval: only the name it is offered under changes.
  renameAssembly: {
    title: 'Rename a sent quote’s assembly?',
    action: 'Renaming this assembly',
    confirm: 'Rename',
    after: 'the assembly stays approved',
  },
  // A part deleted from an assembly is a part taken off it: its approval is taken back.
  deletePart: {
    title: 'Delete a sent quote’s part?',
    action: 'Deleting this part',
    confirm: 'Delete',
    after: {
      part: 'its estimate is deleted with it',
      assembly: 'the assembly will need approving again',
    },
  },
  deleteAssembly: {
    title: 'Delete a sent quote’s assembly?',
    action: 'Deleting this assembly',
    confirm: 'Delete',
    after: 'its parts and their estimates are deleted with it',
  },
}

/** Confirming that a change to a sent quote's part takes the quote back to not sent (D32). */
const UnsendDialog: FC<{ unsending: Unsending; subject: UnsendSubject }> = ({
  unsending,
  subject,
}) => {
  const { title, action, confirm, after = REAPPROVE } = UNSENDING[unsending]
  const then = typeof after === 'string' ? after : after[subject]
  return (
    <Dialog variant="danger">
      <Dialog.Title>{title}</Dialog.Title>
      <Dialog.Message>
        This quote was sent. {action} changes what it offers, so it will be marked as not sent, and{' '}
        {then}.
      </Dialog.Message>
      <Dialog.Actions>
        <Dialog.Dismiss>Cancel</Dialog.Dismiss>
        <Dialog.Confirm>{confirm}</Dialog.Confirm>
      </Dialog.Actions>
    </Dialog>
  )
}

/**
 * Ask before a change unsends a sent quote: true when the person says go ahead. Asked about a part
 * of a split assembly (`subject`), it says the assembly's approval.
 */
export const useAskUnsend = (
  unsending: Unsending,
): ((subject?: UnsendSubject) => Promise<boolean>) => {
  const { confirm } = Dialog.useDialog()
  return (subject = 'part') => confirm(<UnsendDialog unsending={unsending} subject={subject} />)
}

/**
 * What moving a part's stage needs from where it is moved: the open Plan page's unapplied edits,
 * Apply and checklist, and a question before a sent quote is unsent by an update — or by applying
 * kept edits, asked as the Plan page's Apply asks (D32).
 */
export const useStageOptions = (): ((partId: string, subject?: UnsendSubject) => StageOptions) => {
  const planPage = usePlanPage()
  const askUnsend = useAskUnsend('update')
  const askUnsendPlan = useAskUnsend('edit')
  return (partId, subject = 'part') => ({
    planPage: planPage(partId),
    askUnsend: () => askUnsend(subject),
    askUnsendPlan: () => askUnsendPlan(subject),
  })
}
