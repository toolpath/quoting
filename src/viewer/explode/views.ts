/*
  The two ways the exploded view reads: the calculated plan, or the rule violations along their
  planned approaches. The viewer tints selection and hover itself: its own orange on the plan's
  direction colours, and blue on the rules' red, orange and yellow.
*/

export interface ExplodeView {
  /** Said in the tray beside the amount, where no Plan and Rules switch says it. */
  readonly label: string
  /** Why nothing comes apart, when nothing would: the tray's line and the button's reason. */
  readonly empty: string
}

export const EXPLODE_VIEWS: Readonly<Record<'plan' | 'rules', ExplodeView>> = {
  plan: {
    label: 'Calculated plan',
    empty: 'Nothing assigned to explode',
  },
  rules: {
    label: 'Rule violations · planned approaches',
    empty: 'No rule violations to explode',
  },
}

export const explodeView = (rules: boolean): ExplodeView =>
  rules ? EXPLODE_VIEWS.rules : EXPLODE_VIEWS.plan
