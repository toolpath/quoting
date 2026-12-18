import { Suspense, lazy, useMemo, useRef, type FC, type RefObject } from 'react'
import type { AutomaticStock } from '@toolpath/quoting/inputs'
import { formatLength, type Units } from '@toolpath/quoting/units'
import { Loading } from '../common/loading'
import { stockDiagram } from './stock-diagram-layout'
import { stockSetting } from './stock-setting'

/** three.js, fiber and the viewer stay out of the settings page until the model is opened. */
const StockModelCanvas = lazy(() => import('./stock-model-canvas'))

/** A ref callback that keeps an element in a map by key while it is mounted. */
const registerIn =
  <Element,>(map: RefObject<Map<string, Element>>, key: string) =>
  (element: Element | null) => {
    if (element === null) {
      map.current.delete(key)
    } else {
      map.current.set(key, element)
    }
  }

/** Each label column's width, px. Matches the canvas inset and the label width below. */
const COLUMN = 104

/**
 * A stock setting drawn as stock around a sample part: a fixed view, with every setting labelled in
 * a column beside it and led to its dimension. The setting being typed in is highlighted, label and
 * leader. The shapes are schematic — see `stock-diagram-layout.ts` — and the labels carry the real
 * values.
 */
export const StockModel: FC<{
  settings: AutomaticStock
  units: Units
  /** The setting with the cursor, by key, or null. */
  active: string | null
}> = ({ settings, units, active }) => {
  const diagram = useMemo(() => stockDiagram(settings), [settings])
  const labels = useRef(new Map<string, HTMLElement>())
  const lines = useRef(new Map<string, SVGGElement>())
  const dark = document.documentElement.classList.contains('dark')
  const known = diagram.dimensions.some((dimension) => dimension.key === active)
  return (
    <div className="relative h-full min-h-[360px] overflow-hidden rounded-lg border border-gray-100 bg-gray-50 dark:border-zinc-800 dark:bg-zinc-950">
      <div className="absolute inset-y-0 left-[104px] right-[104px]">
        <Suspense fallback={<Loading extent="panel" />}>
          <StockModelCanvas
            diagram={diagram}
            dark={dark}
            active={known ? active : null}
            column={COLUMN}
            labels={labels}
            lines={lines}
          />
        </Suspense>
      </div>
      {/*
        A picture, not a viewer: the fixed view is the one the labels are laid out for. A cover
        rather than `pointer-events: none`, which the canvas turns back on for itself, so a drag or
        a wheel never reaches the camera.
      */}
      <div className="absolute inset-0" aria-hidden />
      {/* Leaders, label to dimension. Placed by the canvas, so hidden until it has drawn. */}
      <svg className="pointer-events-none absolute inset-0 size-full" aria-hidden>
        {diagram.dimensions.map((dimension) => {
          const on = dimension.key === active
          return (
            <g
              key={`${settings.mode}-${dimension.key}`}
              ref={registerIn(lines, dimension.key)}
              visibility="hidden"
              className={
                on
                  ? 'fill-primary stroke-primary'
                  : `fill-gray-400 stroke-gray-400 dark:fill-zinc-500 dark:stroke-zinc-500 ${known ? 'opacity-40' : ''}`
              }
            >
              <line strokeWidth={on ? 1.5 : 1} />
              <circle r={on ? 3 : 2} stroke="none" />
            </g>
          )
        })}
      </svg>
      {diagram.dimensions.map((dimension) => {
        const value = stockSetting(settings, units, dimension.key)
        const on = dimension.key === active
        return (
          <div
            key={`${settings.mode}-${dimension.key}`}
            ref={registerIn(labels, dimension.key)}
            aria-hidden
            // Placed by the canvas once it has drawn; until then there is nowhere to put it.
            className={`pointer-events-none invisible absolute left-0 top-0 max-w-[96px] rounded px-1.5 py-0.5 text-[11px] leading-4 shadow-sm ${
              on
                ? 'z-10 bg-primary font-semibold text-white'
                : `bg-white text-gray-500 dark:bg-zinc-900 dark:text-zinc-300 ${known ? 'opacity-40' : ''}`
            }`}
          >
            {dimension.label}
            <span
              className={`block tabular-nums ${on ? '' : 'font-medium text-gray-600 dark:text-zinc-100'}`}
            >
              {Number.isFinite(value) ? formatLength(value, units) : '—'}
            </span>
          </div>
        )
      })}
      <p className="pointer-events-none absolute bottom-2 left-1/2 -translate-x-1/2 whitespace-nowrap text-[11px] text-gray-300 dark:text-zinc-500">
        Sample part · not to scale
      </p>
    </div>
  )
}
