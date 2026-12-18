import { canRetry, partMarked, type PartState } from '@toolpath/quoting'
import { failureCauseOf } from '@toolpath/quoting/inputs'
import type { PartSummary } from '../api'
import type { DocsPlace } from '../docs/docs-links'

/*
  What each part state shows, and allows, everywhere it shows: the one table the status control,
  the parts list and the estimate page read. A page never looks at a part's flags itself — it
  asks this.
*/

/**
 * The status control: a stage's own mark, a spinner while Toolpath works, a warning for what went
 * wrong, or the dot of a change not yet sent — a plan edited since it was priced. Warnings are for
 * warnings and errors only; a change is not one.
 */
export interface StatusView {
  /** `unmarked`: an assembly with no part marked, its bodies to choose from (`statusOf`). */
  mark: 'stage' | 'waiting' | 'warning' | 'changed' | 'unmarked'
  /** Its words: the stage's own label when null. */
  label: string | null
  /** The warning's name — or the change's — for a screen reader, beside a stage's label. */
  warning: string | null
  /** What the status does not say itself, on hover; null where its label says it all. */
  tip: string | null
}

export interface PartView {
  status: StatusView
  /** The price on a row: waiting for it, shown, the last one greyed out, or none. */
  figures: 'waiting' | 'shown' | 'stale' | 'none'
  /** The estimate page: waiting, editable, the last one greyed and locked, or failed. */
  estimate: 'waiting' | 'editable' | 'stale' | 'failed'
  /** Toolpath refused the part, and sending it again (billed) is what can be done. */
  retry: boolean
  /**
   * Why the estimate cannot be used, for a page to say — the condition, in one sentence, with any
   * way past it offered beside it — null when it can.
   */
  note: string | null
  /** Where the documentation says what to do about a part that failed; null where none did. */
  docs: DocsPlace | null
}

export const PLAN_EDITED = 'Plan changed since the estimate was generated'

const waiting = (label: string, tip: string): StatusView => ({
  mark: 'waiting',
  label,
  warning: null,
  tip,
})

/**
 * What Try again does, said where a tooltip names it: it is a new request to Toolpath, which
 * meters it, so it can be billed.
 */
export const TRY_AGAIN_TIP = 'Sends the part to Toolpath again, which can be billed'

/**
 * A failure's tip ends with what Try again does, only where it is offered (`canRetry`): it sends
 * to Toolpath again (`what`), which can be billed.
 */
const tryAgain = (retry: boolean, what: string): string =>
  retry ? ` Try again ${what}, which can be billed.` : ''

/**
 * A failure's tip, and where the documentation says more. A known cause (`failureCauseOf`) says
 * what to do in a tip of its own; any other is Toolpath's own words, then what Try again does.
 */
const failureOf = (
  error: string,
  retry: boolean,
  what: string,
  fallback: DocsPlace = 'troubleshooting#part-failed',
): { tip: string; docs: DocsPlace } => {
  switch (failureCauseOf(error)) {
    case 'out_of_credit':
      return {
        tip: 'Out of Toolpath credits. Add credits, then Try again (can be billed).',
        docs: 'troubleshooting#out-of-credit',
      }
    case 'rate_limited':
      return {
        tip: 'Too many requests to Toolpath. Wait a minute, then Try again (can be billed).',
        docs: 'troubleshooting#part-failed',
      }
    case null:
      return { tip: `${error}${tryAgain(retry, what)}`, docs: fallback }
  }
}

const warned = (label: string, tip: string): StatusView => ({
  mark: 'warning',
  label,
  warning: label,
  tip,
})

/**
 * What a part's state shows. `planned` (the summary's) splits the waits: Toolpath's plan has
 * landed and only its machining times are still to come.
 */
export const viewOf = (state: PartState, planned = false): PartView => {
  const retry = canRetry(state)
  switch (state.kind) {
    case 'inspecting':
      return {
        status: waiting('Reading the file…', 'Reading the file for its solid bodies'),
        figures: 'waiting',
        estimate: 'waiting',
        retry,
        note: null,
        docs: null,
      }
    case 'inspection_failed': {
      const { tip, docs } = failureOf(
        state.error,
        retry,
        'reads the file again and sends its parts to Toolpath',
        'troubleshooting#file-not-read',
      )
      return {
        status: warned('File not read', tip),
        figures: 'none',
        estimate: 'failed',
        retry,
        note: state.error,
        docs,
      }
    }
    case 'analyzing':
      return {
        status: waiting('Analyzing…', 'Reading the model'),
        figures: 'waiting',
        estimate: 'waiting',
        retry,
        note: null,
        docs: null,
      }
    case 'analysis_failed': {
      const { tip, docs } = failureOf(state.error, retry, 'has Toolpath read the model again')
      return {
        status: warned('Analysis failed', tip),
        figures: 'none',
        estimate: 'failed',
        retry,
        note: state.error,
        docs,
      }
    }
    case 'planning':
      return {
        status: planned
          ? waiting('Calculating times…', 'Planned: calculating its machining times')
          : waiting('Planning…', 'Planning the part'),
        figures: 'waiting',
        estimate: 'waiting',
        retry,
        note: null,
        docs: null,
      }
    case 'plan_failed': {
      const { tip, docs } = failureOf(state.error, retry, 'sends the part to Toolpath again')
      return {
        status: warned('Calculation failed', tip),
        figures: 'none',
        estimate: 'failed',
        retry,
        note: state.error,
        docs,
      }
    }
    case 'gone':
      return {
        status: warned(
          'Unavailable',
          `Toolpath no longer has this part’s plan.${tryAgain(retry, 'sends it to Toolpath again')}`,
        ),
        figures: 'none',
        estimate: 'failed',
        retry,
        note: 'Toolpath no longer has this part, so it can’t be priced here.',
        docs: 'troubleshooting#part-failed',
      }
    case 'priced':
      return state.edited
        ? {
            status: {
              mark: 'changed',
              label: null,
              warning: 'Plan edited',
              tip: `New: ${PLAN_EDITED[0]!.toLowerCase()}${PLAN_EDITED.slice(1)}`,
            },
            figures: 'stale',
            estimate: 'stale',
            retry,
            note: 'The estimate is from an earlier plan: the edited plan is not planned yet',
            docs: null,
          }
        : {
            status: { mark: 'stage', label: null, warning: null, tip: null },
            figures: 'shown',
            estimate: 'editable',
            retry,
            note: null,
            docs: null,
          }
    case 'updating':
      return {
        status: planned
          ? waiting(
              'Calculating times…',
              'Planned: calculating its times; the last price stands until they land',
            )
          : waiting('Updating…', 'Planning the edited plan; the last price stands until it lands'),
        figures: 'stale',
        estimate: 'stale',
        retry,
        note: planned
          ? 'Calculating the edited plan’s times: the last price stands until they land'
          : 'Planning the edited plan: the last price stands until it lands',
        docs: null,
      }
    case 'update_failed': {
      const { tip, docs } = failureOf(state.error, retry, 'sends the part to Toolpath again')
      return {
        status: warned('Update failed', tip),
        figures: 'stale',
        estimate: 'stale',
        retry,
        // A known cause says all of it, within a slot item's length: the prefix would run past it.
        note:
          failureCauseOf(state.error) === null
            ? `The edited plan was not taken: ${state.error}`
            : state.error,
        docs,
      }
    }
  }
}

/** A part not marked, where its row says what it is: a body of its file, not quoted. */
export const NOT_QUOTED = 'Not quoted'

/** Said of a part not marked, on hover. */
export const NOT_QUOTED_TIP = 'Not marked as a part: not planned, priced or quoted'

/** An assembly with no part marked: every body of its file still to choose from. */
export const NO_PART_MARKED = 'No part marked — choose parts'

/** Said of an assembly with no part marked, on hover. */
export const NO_PART_MARKED_TIP = 'No body is marked as a part: nothing of the file is quoted'

/**
 * What a part not made says where its figures would be: not quoted for a part not marked (a body
 * of its file), not made for a part marked and counted 0. Null for a part made.
 */
export const unmadeLabel = (part: Pick<PartSummary, 'count' | 'unmarked'>): string | null =>
  part.count > 0 ? null : partMarked(part) ? 'Not made' : NOT_QUOTED

/**
 * What a status shows for a part, or an assembly as a part (`assemblyStanding`). A status is shown
 * only for an item — a part alone ×1, which is always marked, or an assembly — never for a part
 * not marked, which its row calls not quoted (`unmadeLabel`); so one not marked is an assembly with
 * no part marked: {@link NO_PART_MARKED}, not the failure its upload's row was taken off its hold
 * with. Anything else is its state's (`viewOf`).
 */
export const statusOf = (part: Pick<PartSummary, 'state' | 'planned' | 'unmarked'>): StatusView =>
  partMarked(part)
    ? viewOf(part.state, part.planned).status
    : { mark: 'unmarked', label: NO_PART_MARKED, warning: null, tip: NO_PART_MARKED_TIP }
