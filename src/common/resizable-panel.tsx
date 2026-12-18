import { Tooltip, cn } from '@toolpath/ui'
import {
  useCallback,
  useLayoutEffect,
  useReducer,
  useRef,
  useState,
  type FC,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react'
import { isObject } from './is-record'
import { storageOf } from './storage'

/** A panel's size as a person left it. Height null is the panel's own, up to the room it has. */
interface Size {
  width: number
  height: number | null
}

const key = (id: string): string => `toolpath.panel.${id}`

/** How far a keyboard press on a handle moves it. */
const STEP_PX = 16
/** The shortest a panel is let be dragged to: a header and a row or two. */
const MIN_HEIGHT_PX = 160

/**
 * The room a panel may take up: its slot's height — the nearest ancestor marked `data-panel-room`,
 * else its parent's — less what its siblings in a stacked column take, gaps included; so a panel
 * in a column can grow into the room the others leave. Infinite before the slot is laid out.
 */
const roomOf = (frame: HTMLElement): number => {
  const slot = frame.closest<HTMLElement>('[data-panel-room]') ?? frame.parentElement
  const height = slot?.clientHeight ?? 0
  if (!slot || height === 0) {
    return Number.POSITIVE_INFINITY
  }
  const column = frame.parentElement
  if (!column || column === slot) {
    return height
  }
  const siblings = [...column.children].filter((each) => each !== frame)
  const rowGap = parseFloat(getComputedStyle(column).rowGap)
  const gap = Number.isNaN(rowGap) ? 0 : rowGap
  return (
    height -
    siblings.reduce((sum, each) => sum + each.getBoundingClientRect().height, 0) -
    gap * siblings.length
  )
}

/** The size stored for a panel, its fields still to be checked; null where none reads. */
const readStored = (id: string): Record<string, unknown> | null => {
  try {
    const stored = storageOf()?.getItem(key(id))
    if (!stored) {
      return null
    }
    const size: unknown = JSON.parse(stored)
    return isObject(size) ? size : null
  } catch (_error) {
    // Private mode, cleared storage, or a value from an older shape: the defaults, as a first visit.
    return null
  }
}

const writeStored = (id: string, size: Size) => {
  try {
    storageOf()?.setItem(key(id), JSON.stringify(size))
  } catch (_error) {
    // Storage full or unavailable. The panel still resizes; it just starts where it always did.
  }
}

type Edge = 'side' | 'bottom' | 'corner'

/**
 * A floating panel a person can size: wider or narrower from its inner edge, taller or shorter from
 * its bottom, both from the corner between them. Double-click a handle to put that size back.
 *
 * `side` is where the panel sits over the model, so the handle is on the edge facing the middle of
 * the screen — the right edge of a panel on the left. Sizes are remembered per `id`, as the
 * Estimate page's split is: how much room a panel deserves is somebody's decision, and it should
 * outlive a page load. Height starts as the panel's own, up to the room it has; once dragged it
 * holds, but never past the room it is given, and a double-click on the handle puts the start back.
 *
 * With `widthOnly` the height is the room's alone and only the side handle shows. The frame then lets
 * clicks through to what is under it, so a column of boxes that stop short of the room's foot leaves
 * the rest of the model clickable: each box takes `pointer-events-auto` itself.
 *
 * The child fills the frame: give it `min-h-0 flex-auto` and a width of `w-full`, and let its own
 * body scroll.
 */
export const ResizablePanel: FC<{
  id: string
  side: 'left' | 'right'
  defaultWidth: number
  minWidth: number
  maxWidth: number
  /** Sized across only: no height is dragged or remembered, and clicks pass through the frame. */
  widthOnly?: boolean
  children: ReactNode
}> = ({ id, side, defaultWidth, minWidth, maxWidth, widthOnly = false, children }) => {
  const frame = useRef<HTMLDivElement>(null)
  const clampWidth = useCallback(
    (width: number) =>
      Math.round(
        Math.min(
          Math.max(width, minWidth),
          Math.max(minWidth, Math.min(maxWidth, innerWidth - 96)),
        ),
      ),
    [minWidth, maxWidth],
  )
  const clampHeight = useCallback((height: number) => {
    const room = frame.current ? roomOf(frame.current) : Number.POSITIVE_INFINITY
    return Math.round(Math.min(Math.max(height, MIN_HEIGHT_PX), room))
  }, [])
  const [size, setSize] = useState<Size>(() => {
    const stored = readStored(id)
    return {
      // As left, unclamped: `shown` fits it to the limits of the moment, which can change.
      width: typeof stored?.width === 'number' ? stored.width : defaultWidth,
      height: typeof stored?.height === 'number' ? stored.height : null,
    }
  })
  // Read by the handlers as a drag ends: the size of the latest render.
  const sizeRef = useRef(size)
  useLayoutEffect(() => {
    sizeRef.current = size
  }, [size])

  /*
    The size as left is what is remembered; what is drawn is that fitted to the room there is now.
    A narrower window or a shorter slot draws it smaller, and when the room comes back so does
    the size somebody chose. So it is fitted again whenever the window, the slot or the column it
    sits in is resized — and once on mount, when the slot can first be measured.
  */
  const [fits, refit] = useReducer((count: number) => count + 1, 0)
  // The room the panel has, measured before paint once it is laid out, at each fit and size.
  const [room, setRoom] = useState(Number.POSITIVE_INFINITY)
  useLayoutEffect(() => {
    setRoom(frame.current ? roomOf(frame.current) : Number.POSITIVE_INFINITY)
  }, [fits, size])
  useLayoutEffect(() => {
    refit()
    const parent = frame.current?.parentElement
    const slot = frame.current?.closest('[data-panel-room]')
    const observer =
      parent && typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => refit()) : null
    for (const watched of new Set([parent, slot])) {
      if (watched) {
        observer?.observe(watched)
      }
    }
    window.addEventListener('resize', refit)
    return () => {
      observer?.disconnect()
      window.removeEventListener('resize', refit)
    }
  }, [])
  const shown: Size = {
    width: clampWidth(size.width),
    // Sized across only, no height is drawn, whatever an older build left in storage.
    height:
      widthOnly || size.height === null
        ? null
        : Math.round(Math.min(Math.max(size.height, MIN_HEIGHT_PX), room)),
  }

  const commit = useCallback(
    (next: Size) => {
      setSize(next)
      writeStored(id, next)
    },
    [id],
  )

  /** A drag on a handle: the size it started at, drawn and as left, and where it went down. */
  const drag = useRef<{
    edge: Edge
    x: number
    y: number
    width: number
    height: number
    left: number
  } | null>(null)

  const onPointerDown = (edge: Edge) => (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || !frame.current) {
      return
    }
    event.preventDefault()
    event.stopPropagation()
    event.currentTarget.setPointerCapture(event.pointerId)
    const box = frame.current.getBoundingClientRect()
    drag.current = {
      edge,
      x: event.clientX,
      y: event.clientY,
      width: box.width,
      height: box.height,
      left: size.width,
    }
    document.body.classList.add('select-none')
  }

  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const from = drag.current
    if (!from) {
      return
    }
    // The handle faces the middle: dragging it toward the middle widens the panel.
    const dx = (event.clientX - from.x) * (side === 'left' ? 1 : -1)
    const dy = event.clientY - from.y
    const width = clampWidth(from.width + dx)
    setSize((was) => ({
      // Back where the width left is drawn — held there by a limit — it stays as left, as a key press
      // against a limit leaves it: the limit can change.
      width:
        from.edge === 'bottom' ? was.width : width === clampWidth(from.left) ? from.left : width,
      height: from.edge === 'side' ? was.height : clampHeight(from.height + dy),
    }))
  }

  const onPointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!drag.current) {
      return
    }
    drag.current = null
    event.currentTarget.releasePointerCapture(event.pointerId)
    document.body.classList.remove('select-none')
    writeStored(id, sizeRef.current)
  }

  const reset = (edge: Edge) => () =>
    commit({
      // As left, unclamped: `shown` fits it to the limits of the moment.
      width: edge === 'bottom' ? size.width : defaultWidth,
      height: edge === 'side' ? size.height : null,
    })

  const onKeyDown = (edge: Edge) => (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const grow = side === 'left' ? 'ArrowRight' : 'ArrowLeft'
    const shrink = side === 'left' ? 'ArrowLeft' : 'ArrowRight'
    const current = frame.current?.getBoundingClientRect().height ?? MIN_HEIGHT_PX
    let next: Size | null = null
    // Stepped from the size as drawn: a remembered size too big for the room would not move.
    if (edge !== 'bottom' && (event.key === grow || event.key === shrink)) {
      const width = clampWidth(shown.width + (event.key === grow ? STEP_PX : -STEP_PX))
      // Stopped at a limit nothing moved, so the width left stays remembered: the limit can change.
      next = width === shown.width ? null : { ...size, width }
    } else if (edge !== 'side' && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
      next = {
        ...size,
        height: clampHeight(current + (event.key === 'ArrowDown' ? STEP_PX : -STEP_PX)),
      }
    }
    if (next) {
      event.preventDefault()
      commit(next)
    }
  }

  const handle = (edge: Edge, label: string, placement: string, cursor: string) => (
    <div
      role="separator"
      tabIndex={0}
      aria-label={label}
      aria-orientation={edge === 'bottom' ? 'horizontal' : 'vertical'}
      onPointerDown={onPointerDown(edge)}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onDoubleClick={reset(edge)}
      onKeyDown={onKeyDown(edge)}
      className={cn(
        'group/handle pointer-events-auto absolute z-20 touch-none focus-visible:outline-none',
        placement,
        cursor,
      )}
    >
      {/* The tip's trigger fills the handle, so the handle itself stays the frame's child; the tip
          follows the pointer, as the trigger has no box of its own to sit beside. */}
      <Tooltip tip={`${label} — double-click to reset`} trackCursorAxis="both">
        <span aria-hidden className="absolute inset-0">
          <span
            className={cn(
              'absolute rounded-full bg-info/0 transition group-hover/handle:bg-info/50 group-focus-visible/handle:bg-info/75',
              edge === 'side'
                ? 'inset-y-3 left-1/2 w-0.5 -translate-x-1/2'
                : edge === 'bottom'
                  ? 'inset-x-3 top-1/2 h-0.5 -translate-y-1/2'
                  : 'inset-0.5',
            )}
          />
        </span>
      </Tooltip>
    </div>
  )

  // The edge facing the middle of the screen, where the side handle and the corner sit.
  const inner = side === 'left' ? '-right-1.5' : '-left-1.5'
  return (
    <div
      ref={frame}
      className={cn(
        'relative flex flex-col',
        widthOnly ? 'pointer-events-none h-full min-h-0' : 'pointer-events-auto max-h-full',
      )}
      style={{ width: shown.width, height: shown.height ?? undefined }}
    >
      {children}
      {handle('side', 'Resize width', `inset-y-0 w-3 ${inner}`, 'cursor-ew-resize')}
      {widthOnly ? null : (
        <>
          {handle('bottom', 'Resize height', '-bottom-1.5 inset-x-0 h-3', 'cursor-ns-resize')}
          {handle(
            'corner',
            'Resize',
            `-bottom-1.5 size-4 ${inner}`,
            side === 'left' ? 'cursor-nwse-resize' : 'cursor-nesw-resize',
          )}
        </>
      )}
    </div>
  )
}
