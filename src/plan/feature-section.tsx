import { FolderIcon, MagnifyingGlassIcon, ProhibitIcon, PushPinIcon } from '@phosphor-icons/react'
import type { DfmFeature, FeatureRecord, FeatureSheets } from '@toolpath/dfm/model'
import { Badge, Tooltip, type Loadable } from '@toolpath/ui'
import { useId, type FC, type ReactElement, type Ref } from 'react'
import type { CoverageKind } from '@toolpath/plan'
import type { DfmReason } from '../estimate/dfm/dfm-explain'
import type { FeatureHome } from './dfm-plan'
import { FeatureDetails, type FeatureLook } from './feature-details'
import { FeaturePicker, type PickerView } from './feature-picker'
import { COVERAGE_LABELS, type NotMachinedReason, REASON_SHORT, REASON_TITLE } from './plan-words'
import { FeatureView } from './feature-view'
import { NoFolder } from './no-folder'
import { ToolPanel } from './plan-tools'
import type { SelectedFeature } from './selection'

/** Where the selected feature is, as the view weighs it. */
export interface FeatureWhere {
  kind: CoverageKind
  /** Pinned, the folder it is in; machined, the setup Toolpath machines it in. */
  home: FeatureHome | null
}

/** What the section needs to show the selected feature's details. */
export interface FeatureSectionDetails {
  feature: DfmFeature
  /** The part's features as the package names them: the feature's measurements are among them. */
  features: ReadonlyArray<DfmFeature>
  sheets: Loadable<FeatureSheets>
  /** The feature's report entry and datasheet, as the API sent them. */
  record: Loadable<FeatureRecord>
  rules: ReadonlyArray<DfmReason>
  look: FeatureLook
  where: FeatureWhere
  /** Open its folder, or the setup Toolpath machines it in. */
  onOpenHome: (home: FeatureHome) => void
  onZoomTo: () => void
  isolated: boolean
  onIsolate: () => void
}

/** What the status says of where the feature is, on its tooltip. */
const whereTip = ({ kind, home }: FeatureWhere): string => {
  switch (kind) {
    case 'assigned':
      return `Pinned to ${home?.name ?? 'its setup or frame'}: open it`
    case 'done':
      return 'Ignored: Toolpath leaves its faces as they are'
    case 'machined':
      return `Machined in ${home?.name ?? 'Toolpath’s plan'}: open it`
    case 'notMachined':
      return 'Not machined: nothing in Toolpath’s plan cuts it'
    case 'atShape':
      return 'At shape in stock: its stock body leaves it at its final surface'
    case 'open':
      return 'Toolpath Decides: in no setup or frame, not ignored'
  }
}

/**
 * In no folder or setup: its kind, as the coverage bar names it. Open, a folder struck through.
 * Typed to return an element, so a kind left out fails to compile.
 */
const Unhoused = ({ kind }: { kind: CoverageKind }): ReactElement => {
  switch (kind) {
    case 'open':
      return <NoFolder />
    case 'notMachined':
      // Red on the mark only: the words read in either theme.
      return (
        <Badge variant="secondary">
          <span className="inline-flex items-center gap-1">
            <ProhibitIcon weight="bold" className="size-3 shrink-0 text-not-machined" aria-hidden />
            {COVERAGE_LABELS.notMachined}
          </span>
        </Badge>
      )
    case 'atShape':
      return <Badge variant="info">{COVERAGE_LABELS.atShape}</Badge>
    case 'assigned':
    case 'machined':
    case 'done':
      return <Badge variant="secondary">{COVERAGE_LABELS[kind]}</Badge>
  }
}

/** Why Toolpath's plan leaves a feature, as the Not machined list says it. */
export interface FeatureUncut {
  reason: NotMachinedReason
  detail: string | null
  advice: string
}

/**
 * Why the plan leaves the feature, in its status: a badge in a few words — `No tool fits` — with
 * the reason, the limit it met and how to fix it on its tooltip, and told to a screen reader.
 */
const UncutBadge: FC<FeatureUncut> = ({ reason, detail, advice }) => {
  const short = REASON_SHORT[reason]
  const shown = `${short.charAt(0).toUpperCase()}${short.slice(1)}`
  const title = detail ? `${REASON_TITLE[reason]} · ${detail}` : REASON_TITLE[reason]
  // Named by what it shows; the rest, said on the tooltip, is its description.
  const described = useId()
  return (
    <Tooltip
      tip={
        <span className="flex max-w-xs flex-col gap-1">
          <span className="font-semibold">{title}</span>
          <span>{advice}</span>
        </span>
      }
    >
      <span
        role="note"
        aria-label={shown}
        aria-describedby={described}
        // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- focusable so a keyboard user can open its tooltip (WCAG 2.1.1); it is a note, not a control
        tabIndex={0}
        className="inline-flex rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-info/75"
      >
        <Badge
          variant="danger"
          className="border-not-machined bg-not-machined/25 text-not-machined dark:text-not-machined"
        >
          {shown}
        </Badge>
        <span id={described} className="sr-only">{`${title}. ${advice}`}</span>
      </span>
    </Tooltip>
  )
}

/**
 * At the end of the "Machined from" line: the feature's folder or setup, opened by pressing it, or
 * its kind; and, where the plan leaves it, why (`uncut`), in place of "Not machined".
 */
const Status: FC<{
  where: FeatureWhere
  onOpenHome: (home: FeatureHome) => void
  uncut?: FeatureUncut | null | undefined
}> = ({ where, onOpenHome, uncut }) =>
  uncut ? (
    <span className="inline-flex flex-wrap items-center gap-1">
      {where.home ? <Home where={where} onOpenHome={onOpenHome} /> : null}
      <UncutBadge {...uncut} />
    </span>
  ) : (
    <Home where={where} onOpenHome={onOpenHome} />
  )

/**
 * The feature's folder or setup, opened by pressing it, or its kind; where it is, in words, on its
 * tooltip.
 */
const Home: FC<{ where: FeatureWhere; onOpenHome: (home: FeatureHome) => void }> = ({
  where,
  onOpenHome,
}) => {
  const { kind, home } = where
  return home ? (
    <Tooltip tip={whereTip(where)}>
      <button
        type="button"
        data-where
        onClick={() => onOpenHome(home)}
        className="inline-flex items-center gap-1 rounded border border-info/40 bg-info/10 px-1.5 text-xs font-medium text-gray-600 hover:bg-info/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-info/75 dark:text-zinc-100"
      >
        {kind === 'machined' ? (
          <FolderIcon weight="fill" className="size-3" aria-hidden />
        ) : (
          <PushPinIcon weight="fill" className="size-3" aria-hidden />
        )}
        {home.name}
        <span className="sr-only">{kind === 'machined' ? ', machined here' : ', pinned'}</span>
      </button>
    </Tooltip>
  ) : (
    <Tooltip tip={whereTip(where)}>
      <span data-where className="inline-flex">
        <Unhoused kind={kind} />
      </span>
    </Tooltip>
  )
}

/**
 * The right column's bottom section, always there: the selected feature. Nothing selected, a
 * prompt; which feature was meant unknown, the picker; chosen, its details — where it is, zoom
 * and Isolate — with the other readings as chips above where the click read several.
 */
export const FeatureSection: FC<{
  selected: SelectedFeature | null
  headingRef?: Ref<HTMLHeadingElement>
  onClear: () => void
  /** Of the face or feature, above the rest: no feature includes the face, say. */
  note?: string | null
  /** Why Toolpath's plan leaves it, and how to fix it: its status says it, in place of where it is. */
  uncut?: FeatureUncut | null
  /** The readings to pick among, where the click read more than one. */
  picker?: PickerView | null
  onPick: (tag: string) => void
  /** Light a reading offered while the pointer is on it, or none. */
  onHover: (tag: string | null) => void
  details?: FeatureSectionDetails | undefined
  /**
   * The open setup, by name, where its pinch points of the feature are marked on the part. Null or
   * omitted where none are.
   */
  pinchSetup?: string | null | undefined
}> = ({
  selected,
  headingRef,
  onClear,
  note,
  uncut,
  picker,
  onPick,
  onHover,
  details,
  pinchSetup,
}) => (
  <ToolPanel
    headingRef={headingRef}
    icon={<MagnifyingGlassIcon className="size-4 shrink-0 text-info" aria-hidden />}
    title="Feature"
    onClose={selected ? onClear : undefined}
  >
    {!selected ? (
      <p className="text-sm text-gray dark:text-zinc-400">
        Click the part or a row to see a feature
      </p>
    ) : (
      <div className="flex flex-col gap-3">
        {note ? <p className="text-xs text-gray dark:text-zinc-400">{note}</p> : null}
        {picker && !selected.chosen ? (
          <FeaturePicker {...picker} onPick={onPick} onHover={onHover} />
        ) : details && selected.tag ? (
          <>
            {picker ? (
              <FeaturePicker {...picker} compact onPick={onPick} onHover={onHover} />
            ) : null}
            <FeatureDetails
              feature={details.feature}
              features={details.features}
              look={details.look}
              sheets={details.sheets}
              record={details.record}
              rules={details.rules}
              status={
                <Status where={details.where} onOpenHome={details.onOpenHome} uncut={uncut} />
              }
              actions={
                <FeatureView
                  label={details.look.label}
                  onZoomTo={details.onZoomTo}
                  isolated={details.isolated}
                  onIsolate={details.onIsolate}
                />
              }
            />
            {pinchSetup ? (
              <div className="flex items-center gap-2">
                <span className="flex-1 text-sm text-gray-600 dark:text-zinc-100">Pinch point</span>
                <FeatureView label="pinch point" onZoomTo={details.onZoomTo} />
              </div>
            ) : null}
          </>
        ) : null}
      </div>
    )}
  </ToolPanel>
)
