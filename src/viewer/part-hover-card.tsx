import { useMemo, type FC } from 'react'
import {
  HoverCard,
  type ExplodePick,
  type PartModel,
  type PartPick,
  type SharpCorner,
} from '@toolpath/viewer'
import { normalizePartReport } from '@toolpath/viewer/engine'
import { featureTypeLabel } from '@toolpath/plan'
import { formatLength, type Units } from '@toolpath/quoting/units'
import { directionName } from '../plan/direction-name'
import { useHoverPick, type HoverStore } from './hover-store'

/**
 * What a page adds to the card about a feature: a heading, and a line for each thing under it —
 * and its name, where the page names it otherwise than by its type (a hole's group).
 */
export interface HoverNote {
  name?: string
  title: string
  lines: ReadonlyArray<string>
}

/** The tooltip's plate, as a card that follows the pointer. */
const CARD =
  'pointer-events-none grid max-w-72 gap-0.5 rounded-md bg-white/95 px-3 py-2 text-xs text-gray-400 shadow-sm dark:border dark:border-zinc-800 dark:bg-zinc-900/95 dark:text-zinc-300'
const EYEBROW = 'text-xs text-gray-300 dark:text-zinc-500'
const NAME = 'truncate font-medium text-gray-600 dark:text-zinc-100'

const featureOf = (model: PartModel, tag: string | null | undefined) => {
  const key = tag?.toLowerCase()
  return key ? model.features.find((feature) => feature.tag.toLowerCase() === key) : undefined
}

const Note: FC<{ note: HoverNote | null }> = ({ note }) =>
  note && note.lines.length > 0 ? (
    <>
      <p className={EYEBROW}>{note.title}</p>
      {note.lines.map((line, index) => (
        <p key={index} className="truncate text-gray-600 dark:text-zinc-100">
          {line}
        </p>
      ))}
    </>
  ) : null

/** The feature under the pointer: what kind it is, the way it is cut, and the page's note. */
const FeatureDetails: FC<{
  /** An exploded piece's pick carries its planned approach: null when it has none. */
  pick: PartPick | ExplodePick
  model: PartModel
  noteOf?: ((tag: string) => HoverNote | null) | undefined
  chooseFeature?: ((ranked: ReadonlyArray<string>) => string | null) | undefined
}> = ({ pick, model, noteOf, chooseFeature }) => {
  const feature = featureOf(model, chooseFeature?.(pick.ranked) ?? pick.best)
  if (!feature) {
    return <p className={NAME}>Face</p>
  }
  const approach = 'explodeDirection' in pick ? pick.explodeDirection : undefined
  const note = noteOf?.(feature.tag) ?? null
  return (
    <>
      <p className={NAME}>{note?.name ?? featureTypeLabel(feature.featureType)}</p>
      <p>
        {approach === null
          ? 'No machining direction assigned'
          : `Cut from ${directionName(approach ?? feature.machiningDirection)}`}
      </p>
      <Note note={note} />
    </>
  )
}

/**
 * A sharp corner under the pointer, laid out as a feature is: that it is a sharp corner, the
 * feature it is in, the angle between its walls and how deep it runs. Facts only: a machinist
 * knows what a sharp corner means.
 */
const CornerDetails: FC<{
  corner: SharpCorner
  model: PartModel
  units: Units
  noteOf?: ((tag: string) => HoverNote | null) | undefined
}> = ({ corner, model, units, noteOf }) => {
  const feature = featureOf(model, corner.feature)
  return (
    <>
      <p className="text-xs text-danger">Sharp corner</p>
      <p className={NAME}>{feature ? featureTypeLabel(feature.featureType) : 'Feature'}</p>
      <p className="tabular-nums">
        {Math.round(corner.angle)}° · depth {formatLength(corner.length, units)}
      </p>
      {feature ? <p>Cut from {directionName(feature.machiningDirection)}</p> : null}
      <Note note={feature ? (noteOf?.(feature.tag) ?? null) : null} />
    </>
  )
}

/**
 * The toolbar's Hover: the package's cursor-following card over the feature under the pointer —
 * or, on a sharp corner the toolbar is drawing, that corner. Reads the pick from the store, so a new
 * face under the pointer draws this card again and nothing else. Loaded only behind the viewer's
 * lazy boundary.
 */
export const PartHoverCard: FC<{
  store: HoverStore
  report: unknown
  /** Features left out of the part, by tag (`withoutFeatures`): never named on the card. */
  withoutFeatures?: ReadonlyArray<string>
  units: Units
  noteOf?: (tag: string) => HoverNote | null
  /**
   * Of the features under the pointer, most likely first, the one the page means — as its click
   * reads them, so the card names what a click would show. Omitted, the most likely.
   */
  chooseFeature?: (ranked: ReadonlyArray<string>) => string | null
  readings?: (pick: PartPick) => ReadonlyArray<{ tag: string; name: string }>
}> = ({ store, report, withoutFeatures, units, noteOf, chooseFeature, readings }) => {
  const pick = useHoverPick(store)
  const model = useMemo(
    () => normalizePartReport(report, withoutFeatures === undefined ? {} : { withoutFeatures }),
    [report, withoutFeatures],
  )
  return (
    <HoverCard pick={pick} className={CARD}>
      {(hovered) =>
        hovered.sharpCorner ? (
          <CornerDetails corner={hovered.sharpCorner} model={model} units={units} noteOf={noteOf} />
        ) : readings && pick ? (
          <div>
            {readings(pick).map(({ tag, name }, index) => (
              <p key={tag} className={index === 0 ? NAME : EYEBROW}>
                {name}
              </p>
            ))}
            <Note note={noteOf?.(readings(pick)[0]?.tag ?? '') ?? null} />
          </div>
        ) : (
          <FeatureDetails
            pick={hovered}
            model={model}
            noteOf={noteOf}
            chooseFeature={chooseFeature}
          />
        )
      }
    </HoverCard>
  )
}
