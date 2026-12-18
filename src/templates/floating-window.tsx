import { XIcon } from '@phosphor-icons/react'
import { Button, cn, IconButton } from '@toolpath/ui'
import {
  useEffect,
  useRef,
  useState,
  type PointerEvent,
  type ReactNode,
  type SubmitEvent,
} from 'react'
import { createPortal } from 'react-dom'

export interface Point {
  x: number
  y: number
}

/** How much of the window's title bar stays on screen, so it can always be dragged back. */
const KEEP_VISIBLE_PX = 48

/**
 * Where a window dragged to `wanted` may sit: anywhere that leaves part of its title bar on screen,
 * so a window dragged too far can still be caught and moved back.
 */
export const keepOnScreen = (wanted: Point, width: number, viewport: Point): Point => ({
  x: Math.min(Math.max(wanted.x, KEEP_VISIBLE_PX - width), viewport.x - KEEP_VISIBLE_PX),
  y: Math.min(Math.max(wanted.y, 0), viewport.y - KEEP_VISIBLE_PX),
})

const viewport = (): Point => ({ x: window.innerWidth, y: window.innerHeight })

/**
 * A small window over the page that a person drags by its title bar, for a tool they use while
 * still seeing what is under it. It has no scrim: the page stays in view.
 *
 * It starts in the middle of the window. It is a form, so Enter in a field submits it; the submit
 * stops here, because React carries it up through the portal to any form the window was opened
 * from. Escape, the close button and Cancel all close it.
 */
export const FloatingWindow = ({
  title,
  submitLabel,
  submitDisabled = false,
  onSubmit,
  onClose,
  children,
}: {
  title: string
  submitLabel: string
  submitDisabled?: boolean
  onSubmit: () => void
  onClose: () => void
  children: ReactNode
}) => {
  const frame = useRef<HTMLFormElement>(null)
  // Null until the first drag: until then CSS centers the window.
  const [position, setPosition] = useState<Point | null>(null)
  // Where in the window the pointer took hold, so the window does not jump under it.
  const grip = useRef<Point>({ x: 0, y: 0 })

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose()
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [onClose])

  // A smaller browser window must not leave this one out of reach.
  useEffect(() => {
    const onResize = () =>
      setPosition((current) =>
        current ? keepOnScreen(current, frame.current?.offsetWidth ?? 0, viewport()) : null,
      )
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

  const startDrag = (event: PointerEvent<HTMLDivElement>) => {
    const box = frame.current?.getBoundingClientRect()
    if (
      !box ||
      event.button !== 0 ||
      (event.target instanceof Element && event.target.closest('button') !== null)
    ) {
      return
    }
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    grip.current = { x: event.clientX - box.left, y: event.clientY - box.top }
    setPosition({ x: box.left, y: box.top })
  }

  const drag = (event: PointerEvent<HTMLDivElement>) => {
    const width = frame.current?.offsetWidth ?? 0
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      setPosition(
        keepOnScreen(
          { x: event.clientX - grip.current.x, y: event.clientY - grip.current.y },
          width,
          viewport(),
        ),
      )
    }
  }

  const submit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault()
    event.stopPropagation()
    onSubmit()
  }

  return createPortal(
    <form
      ref={frame}
      role="dialog"
      aria-label={title}
      onSubmit={submit}
      className={cn(
        'fixed z-50 max-h-[calc(100dvh-2rem)] w-[22rem] max-w-[calc(100vw-2rem)] overflow-y-auto rounded-xl border border-gray-100 bg-white shadow-2xl dark:border-zinc-700 dark:bg-zinc-900',
        position === null && 'top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2',
      )}
      style={position ? { left: position.x, top: position.y } : undefined}
    >
      <div
        className="flex cursor-move touch-none items-center justify-between gap-2 border-b border-gray-100 py-1 pr-1 pl-4 select-none dark:border-zinc-700"
        onPointerDown={startDrag}
        onPointerMove={drag}
      >
        <h2 className="text-sm font-bold text-gray-600 dark:text-zinc-50">{title}</h2>
        <IconButton type="button" variant="muted" aria-label="Close" onClick={onClose}>
          <XIcon className="size-4" aria-hidden />
        </IconButton>
      </div>
      <div className="space-y-3 p-4">{children}</div>
      <div className="flex justify-end gap-2 px-4 pb-4">
        <Button type="button" size="sm" variant="secondary" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" size="sm" variant="success" disabled={submitDisabled}>
          {submitLabel}
        </Button>
      </div>
    </form>,
    document.body,
  )
}
