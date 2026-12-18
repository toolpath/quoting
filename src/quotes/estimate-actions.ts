import type { ReactNode } from 'react'
import type { Action } from '../common/actions-bar'
import type { PartStage } from '@toolpath/quoting'

/** What the Estimate page's actions read, to say which apply and why the rest do not. */
export interface EstimateStanding {
  stage: PartStage
  /** The revision is closed: the page's `locked`, or the estimate payload's. */
  locked: boolean
  /** The estimate has times to export and confirm. */
  hasTimes: boolean
  /** The last good price, of a plan the part has moved on from. */
  stale: boolean
  /** A request of the page's is out: nothing else is started meanwhile. */
  busy: boolean
  /** What moves: a part alone, or a split assembly, whose parts move together. */
  subject?: 'part' | 'assembly'
  /** The part is made: false for one counted 0, which is not priced, exported or confirmed. */
  made?: boolean
  /**
   * The figures shown are of the calculation before the one the part is at, read again now or
   * failing to be: neither exported nor confirmed until they are.
   */
  reading?: boolean
  /** The id of the page's message about its last move that failed: Back and Confirm point at it. */
  describedBy?: string | undefined
}

/** Why nothing moves on a closed revision: the same words on every page. */
const READ_ONLY = 'Read-only revision'

const NO_TIMES = 'The estimate needs its times first'
const STALE = 'The estimate is of an earlier plan'
const BUSY = 'Waiting on the last request'
const NOT_MADE = 'Not made: the part is counted 0 per assembly'
const READING = 'The estimate is being read again'

/**
 * The Estimate page's actions at the viewer's upper right — Export CSV, Back to Review Plan and
 * Confirm estimate — each with why it does not apply, where it does not. Export reads the
 * estimate and changes nothing, so a closed revision exports too. The other two are the stage's
 * own way back and on, from Estimate alone: a part in Quote goes back from the quote's lanes.
 */
export const estimateActions = (
  standing: EstimateStanding,
  on: { export: () => void; back: () => void; confirm: () => void },
  /** Export's icon, drawn before its label. */
  exportIcon?: ReactNode,
): Array<Action> => {
  const {
    stage,
    locked,
    hasTimes,
    stale,
    busy,
    subject = 'part',
    made = true,
    describedBy,
  } = standing
  const timed = !made
    ? NOT_MADE
    : !hasTimes
      ? NO_TIMES
      : stale
        ? STALE
        : standing.reading
          ? READING
          : null
  const moves = locked
    ? READ_ONLY
    : stage === 'quote'
      ? `Approved: the ${subject} moves back from the quote’s lanes`
      : stage !== 'estimate'
        ? `The ${subject} is not in Estimate`
        : busy
          ? BUSY
          : null
  return [
    { key: 'export', label: 'Export CSV', icon: exportIcon, onClick: on.export, disabled: timed },
    {
      key: 'back',
      label: 'Back to Review Plan',
      onClick: on.back,
      disabled: moves,
      ...(describedBy === undefined ? {} : { describedBy }),
    },
    {
      key: 'confirm',
      label: 'Confirm estimate',
      primary: true,
      onClick: on.confirm,
      disabled: moves ?? timed,
      tip: `Approves the estimate and moves the ${subject} to Quote`,
      ...(describedBy === undefined ? {} : { describedBy }),
    },
  ]
}
