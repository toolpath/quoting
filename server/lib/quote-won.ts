import { selectionOf, type PaySelection } from '../../src/pay/pay-order'
import { choosableLines, type CustomerLine } from '../../src/quotes/offer'
import { getDb, refusingTransaction } from '../data/db'
import { pricedOrder, priceRevision } from './payments'
import { isStageRefusal, moveQuoteStage, type StageRefusal } from './quote-writes'

/**
 * A quote not marked won because a line has more than one option and the request chose none of
 * them, or chose one no longer offered: what is offered, for the shop to choose from.
 */
export interface ChoiceNeeded {
  error: 'choice_needed'
  message: string
  currency: string
  lines: Array<CustomerLine>
}

/** The one selection there can be, where every line has one option; null where any has more. */
const onlySelection = (lines: ReadonlyArray<CustomerLine>): PaySelection | null => {
  const choosable = choosableLines(lines)
  return choosable.every((line) => line.options.length === 1)
    ? selectionOf(choosable.map((line) => line.options[0]!))
    : null
}

/**
 * Mark a quote won by hand, as its menu's Won does (`setQuoteStage`), and keep the options the
 * customer chose with it, as a payment or a purchase order keeps them.
 *
 * The shop names the option of every part (`selection`), since the order reached it some other
 * way; where every line has one option there is nothing to name. A choice missing or no longer
 * offered is refused whole (`choice_needed`) with what is offered, and nothing is moved: the
 * sign-offs the move made are undone with it.
 */
export const markQuoteWon = async (
  workspaceId: string,
  quoteId: string,
  selection: PaySelection | null,
  /** The revision the shop is looking at; none moves whichever is open. */
  revisionId?: string,
): Promise<'saved' | StageRefusal | ChoiceNeeded> => {
  // A refusal undoes the move it refuses with it.
  return refusingTransaction<'saved' | StageRefusal, 'not_priced' | ChoiceNeeded>(
    await getDb(),
    async (manager, refuse) => {
      const revision = await moveQuoteStage(manager, workspaceId, quoteId, 'won', revisionId)
      if (isStageRefusal(revision)) {
        return revision
      }
      const priced = await priceRevision(revision, workspaceId, manager)
      if (priced === 'not_priced') {
        return refuse('not_priced')
      }
      const order = pricedOrder(priced, selection ?? onlySelection(priced.lines))
      if (!order) {
        return refuse({
          error: 'choice_needed',
          message: 'Choose the option the customer ordered.',
          currency: priced.currency,
          lines: priced.lines,
        })
      }
      revision.wonLines = order.lines
      await manager.save(revision)
      return 'saved'
    },
  )
}
