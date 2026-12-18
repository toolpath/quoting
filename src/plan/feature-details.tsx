import { colorValue } from '@toolpath/rules'
import {
  featureMeasurements,
  type BrokenRule,
  type DfmFeature,
  type FeatureProfile,
  type FeatureRecord,
  type FeatureSheets,
  type Measurement,
} from '@toolpath/dfm/model'
import { cn, FeatureDetails as DfmFeatureDetails, type Loadable } from '@toolpath/ui'
import { useMemo, type FC, type ReactNode } from 'react'
import { useUnits } from '../common/units-context'
import type { DfmReason } from '../estimate/dfm/dfm-explain'
import { foldStore } from './fold-section'

/** Which of a feature's details sections are open, kept as the page's other folds are (IN-32). */
export const FEATURE_FOLDS = foldStore('inspect.')

/** What a feature is called and how it is drawn, as the page worked it out of the part. */
export interface FeatureLook {
  label: string
  /** Its direction's colour, as CSS. */
  color: string
  /** Its shape as its sheet gives it: a hole's bore, a pocket's width. */
  profile: FeatureProfile
}

/**
 * What the details of one feature need: the feature as `@toolpath/dfm` names it, among the part's
 * (its measurements read its neighbours), its look, the part's datasheets, its own record and the
 * DFM rules it breaks. The same shape wherever a feature's details are shown.
 */
export interface FeatureDetailsProps {
  feature: DfmFeature
  /** The part's features as the package names them: the feature's measurements are among them. */
  features: ReadonlyArray<DfmFeature>
  look: FeatureLook
  sheets: Loadable<FeatureSheets>
  /** The feature's report entry and datasheet, as the API sent them. */
  record: Loadable<FeatureRecord>
  rules: ReadonlyArray<DfmReason>
  /** At the end of the "Machined from" line: where it is, say. */
  status?: ReactNode
  /** Right of the name: the page's own buttons. */
  actions?: ReactNode
  /** Under the title, before the sections: a sentence of the page's, its own action. */
  children?: ReactNode
}

/**
 * A DFM reason as a row of the details' Rules broken, in its rule's colour, as the estimate's DFM
 * badge says them. Not machined is the row's own to say.
 */
const brokenRuleOf = (reason: DfmReason, index: number): BrokenRule => ({
  key: `${index}:${reason.text}`,
  color: colorValue(reason.color),
  text: reason.text,
})

/**
 * One feature's details, the one way the page shows them — the Feature section's: its name, the way it is machined from, the rules it breaks,
 * its measurements and milling considerations, and its reach (`@toolpath/ui`'s `FeatureDetails`,
 * at the panel's sizes). Everything to be shown of a feature — a hole's thread, say — goes here.
 */
export const FeatureDetails: FC<FeatureDetailsProps> = ({
  feature,
  features,
  look,
  sheets,
  record,
  rules,
  status,
  actions,
  children,
}) => {
  const { units } = useUnits()
  // The package spells inches out; the app writes them as `0.46"`.
  const dfmUnits = units === 'in' ? 'inch' : 'mm'
  // Worked out over every feature: once per feature shown, not on each pointer move.
  const measurements = useMemo(
    (): Loadable<ReadonlyArray<Measurement>> =>
      sheets.status !== 'ready'
        ? sheets
        : {
            status: 'ready',
            value: featureMeasurements({
              features,
              feature,
              sheets: sheets.value,
              units: dfmUnits,
              inchMark: true,
            }),
          },
    [feature, features, sheets, dfmUnits],
  )
  return (
    <div
      className={cn(
        // The rule above is the line between this and what is over it; the panel's padding, the edge.
        '[&>*]:gap-3! [&>*]:p-0!',
        // The package draws Rules broken at its list's size: a 16px dot, 14px text. Here it
        // reads at the panel's: a small dot, centred on a 12px line.
        '[&_li:has(>.rounded-full:first-child)]:text-xs',
        '[&_li>.rounded-full:first-child]:mt-1 [&_li>.rounded-full:first-child]:size-2',
      )}
    >
      <DfmFeatureDetails
        feature={feature}
        label={look.label}
        units={dfmUnits}
        directionColor={look.color}
        profile={look.profile}
        status={status}
        actions={actions}
        rules={rules.map(brokenRuleOf)}
        measurements={measurements}
        record={record}
        folds={FEATURE_FOLDS}
      >
        {children}
      </DfmFeatureDetails>
    </div>
  )
}
