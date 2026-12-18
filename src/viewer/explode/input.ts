import type {
  ExplodeMotion,
  FeatureHighlight,
  PartPick,
  RegionHighlight,
  Vec3,
} from '@toolpath/viewer'

/** App-owned interpretation of a calculated plan, never user constraint folders. */
export interface ExplodePlan {
  readonly key: string
  /** Ignored face paint, independent of orientation ownership colors. */
  readonly regionHighlights?: ReadonlyArray<RegionHighlight>
  readonly orientations: ReadonlyArray<{
    readonly id: string
    readonly direction: Vec3
    readonly featureTags: ReadonlyArray<string>
    readonly color: number
  }>
}

export interface ExplodePreview {
  readonly motion: ExplodeMotion
  /** Pieces apart or moving: drawn in place of the assembled part. */
  readonly active: boolean
  readonly plan: ExplodePlan
  /** Present only in Rules: evaluated violation tags, independent of selection and paint. */
  readonly ruleFeatureTags?: ReadonlyArray<string>
  /** Complete rule paint, unaffected by the page's selected-flag dimming. */
  readonly ruleHighlights?: ReadonlyArray<FeatureHighlight>
  readonly onProblem: (message: string | null) => void
  /** Inspection only: ordinary Plan Part picks may pin/unpin or ignore regions. */
  readonly onInspect?: (pick: PartPick) => void
}
