import { ProhibitIcon } from '@phosphor-icons/react'
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type FC } from 'react'
import { useAnnounce } from './announcer'

/** A refusal, said for a moment where the pointer last went down. */
export interface Flash {
  text: string
  /** The last pointer-down, in the window; null without one. */
  at: { x: number; y: number } | null
  /** New for every flash, so the same words twice say it again. */
  key: number
}

/** How long a flash stays (MAP64). */
export const FLASH_MS = 1600

/** Its gap from the pointer above it, and below it, past the pointer's own arrow. */
const ABOVE = 10
const BELOW = 20
/** How close it comes to the window's edges. */
const MARGIN = 8

/** Where the chip goes, its size measured: over the pointer, inside the window. */
const placeAt = (
  at: { x: number; y: number },
  size: { width: number; height: number },
): CSSProperties => {
  const left = Math.min(
    Math.max(at.x - size.width / 2, MARGIN),
    window.innerWidth - MARGIN - size.width,
  )
  const above = at.y - ABOVE - size.height
  const top = above >= MARGIN ? above : at.y + BELOW
  return { left: Math.max(left, MARGIN), top }
}

/**
 * The flash: a small dark chip 10 px above the last pointer-down, kept inside the window, or near
 * the bottom without one, with a prohibition sign. Its words are also said through the app's live
 * region, as a status mounted with its words is seldom heard.
 */
export const FlashChip: FC<{ flash: Flash }> = ({ flash }) => {
  const announce = useAnnounce()
  const chip = useRef<HTMLSpanElement>(null)
  // Placed once measured, before it is painted: out of sight until then.
  const [place, setPlace] = useState<CSSProperties | null>(null)
  const { at, text } = flash
  useLayoutEffect(() => {
    if (at && chip.current) {
      const { width, height } = chip.current.getBoundingClientRect()
      setPlace(placeAt(at, { width, height }))
    }
  }, [at])
  useEffect(() => {
    announce(text)
  }, [announce, text])
  return (
    <span
      ref={chip}
      role="status"
      style={
        at
          ? (place ?? { left: 0, top: 0, visibility: 'hidden' })
          : { left: '50%', bottom: 72, transform: 'translateX(-50%)' }
      }
      className="pointer-events-none fixed z-50 flex max-w-[18rem] items-center gap-1.5 rounded-md bg-gray-600 px-2 py-1 text-xs text-white shadow-md motion-safe:animate-[flash-in_120ms_ease-out] dark:bg-zinc-100 dark:text-zinc-900"
    >
      <ProhibitIcon weight="bold" className="size-3.5 shrink-0 text-danger" aria-hidden />
      {text}
    </span>
  )
}
