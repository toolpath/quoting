import { Tour, type TourStep } from '@toolpath/ui'
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FC,
  type ReactNode,
  type RefObject,
} from 'react'
import { DocsLink } from '../docs/docs-link'
import type { DocsPlace } from '../docs/docs-links'

/**
 * Whether the app offers tours at all. Off, no page offers one and the Help menu is not drawn:
 * the one switch to take them out without touching the pages that mark their anchors.
 */
export const TOURS = true

/** The pages' tours, one each. */
export type TourId =
  | 'dashboard'
  | 'quote-summary'
  | 'quote-document'
  | 'plan-part'
  | 'review-plan'
  | 'estimate'
  | 'assembly-estimate'
  | 'settings'

/**
 * A step of a page's tour. `enter` puts the page in the view the step points at — a folder open, a
 * list shown — as the tour moves to it: view state only, never an edit. Such a step says whether it
 * can be shown at all as the tour opens (`available`), its control not on screen yet.
 */
export interface PageTourStep extends TourStep {
  enter?: () => void
  /** Where the documentation says more, linked as Learn more after the step's words. */
  docs?: DocsPlace
}

/** The steps as the kit's tour shows them: each with its Learn more after its words. */
export const withDocsLinks = (steps: ReadonlyArray<PageTourStep>): ReadonlyArray<PageTourStep> =>
  steps.map((step) =>
    step.docs === undefined
      ? step
      : {
          ...step,
          body: (
            <>
              {step.body} <DocsLink place={step.docs} />
            </>
          ),
        },
  )

/**
 * A tour a page offers: its steps, each pointing at a control on that page, and what puts the page
 * back as it was once the tour ends, however it ends.
 */
interface Offer {
  id: TourId
  steps: ReadonlyArray<PageTourStep>
  onEnd?: () => void
}

/** On the page and laid out, as the kit's tour reads an anchor. */
const laidOut = (element: Element | null): boolean =>
  element !== null && element.isConnected && element.getClientRects().length > 0

/** Frames a step's `enter` is given to bring its anchor on screen before it is shown anyway. */
const SETTLE_FRAMES = 10

/**
 * A page's tour as the provider holds it, from the page's showing it until it goes: on offer in
 * the Help menu only while `offered`, the most recently offered winning (`rank`), and kept for as
 * long as it runs whether offered or not.
 */
type Registered = Offer & { key: number; offered: boolean; rank: number }

/** What the page holds of its registered tour: whether it is on offer now, and its withdrawal. */
interface Registration {
  offering: (offered: boolean) => void
  withdraw: () => void
}

/** What a page needs to offer its tour: kept apart so an offer changing redraws no page. */
const OfferContext = createContext<{
  enabled: boolean
  offer: (tour: Offer, offered: boolean) => Registration
}>({
  enabled: false,
  offer: () => ({ offering: () => undefined, withdraw: () => undefined }),
})

/** What the Help menu reads: the tour on offer, and a way to start it. */
const HelpContext = createContext<{
  enabled: boolean
  offered: TourId | null
  start: () => void
  /** The Help button, where focus goes back to when a tour ends. */
  helpButton: RefObject<HTMLButtonElement | null>
}>({ enabled: false, offered: null, start: () => undefined, helpButton: { current: null } })

/** A step's anchor: the element on the page marked `data-tour={name}`, the first if several. */
export const tourAnchor =
  (name: string): TourStep['anchor'] =>
  () =>
    document.querySelector(`[data-tour="${name}"]`)

/**
 * The page's tour, as offered by the page on screen, and the one tour running.
 *
 * A page offers its tour while it is shown and the tour makes sense there (`useOfferTour`); the
 * last offer made is the one on offer, and an offer goes when its page does. The Help menu starts
 * it (`useTours`), and nothing else does: nothing is remembered, so no tour opens by itself.
 * A tour whose page goes while it runs ends with it; one whose page stops offering it for a while
 * runs on. Ended, focus goes back to the Help button.
 *
 * Moving to a step runs its `enter` first, and shows the step once the page has drawn what it
 * points at. Ended — Done, Skip, Escape, nothing left to show, its page gone, or another tour
 * started — the tour's `onEnd` runs, once.
 */
export const TourProvider: FC<{
  children: ReactNode
  /** Tours on or off; `TOURS` unless a test says otherwise. */
  enabled?: boolean
}> = ({ children, enabled = TOURS }) => {
  const [offers, setOffers] = useState<ReadonlyArray<Registered>>([])
  const [running, setRunning] = useState<{ key: number; step: number } | null>(null)
  const counter = useRef(0)
  const helpButton = useRef<HTMLButtonElement>(null)
  /** Each move to a step, counted: a move overtaken by another, or by the end, shows nothing. */
  const moves = useRef(0)
  /**
   * The tour whose steps may have changed the page, from its first move until its end, so its
   * `onEnd` runs once however it ends: even if its page went before a step could show.
   */
  const ran = useRef<Registered | null>(null)

  const offer = useCallback((tour: Offer, offered: boolean): Registration => {
    counter.current += 1
    const key = counter.current
    setOffers((current) => [...current, { ...tour, key, offered, rank: key }])
    return {
      offering: (now) => {
        // Offered again, it is the last offer made.
        counter.current += 1
        const rank = counter.current
        setOffers((current) =>
          current.some((each) => each.key === key && each.offered !== now)
            ? current.map((each) =>
                each.key === key ? { ...each, offered: now, rank: now ? rank : each.rank } : each,
              )
            : current,
        )
      },
      withdraw: () => setOffers((current) => current.filter((each) => each.key !== key)),
    }
  }, [])

  const offered = enabled
    ? offers.reduce<Registered | null>(
        (last, each) => (each.offered && (!last || each.rank > last.rank) ? each : last),
        null,
      )
    : null
  const shown = running ? (offers.find((each) => each.key === running.key) ?? null) : null

  /** End the tour that ran, once: what its steps changed is put back. */
  const end = useCallback(() => {
    moves.current += 1
    setRunning(null)
    const tour = ran.current
    ran.current = null
    tour?.onEnd?.()
  }, [])

  /**
   * Move the tour to a step: its `enter` sets the page up, and the step is shown once its anchor is
   * laid out — or after a few frames, when the tour skips it as gone.
   */
  const moveTo = useCallback(
    (tour: Registered, step: number) => {
      // Another tour started over one running: the one running ends first.
      if (ran.current && ran.current.key !== tour.key) {
        end()
      }
      ran.current = tour
      moves.current += 1
      const move = moves.current
      const show = () => {
        if (moves.current === move) {
          setRunning({ key: tour.key, step })
        }
      }
      const { enter, anchor } = tour.steps[step] ?? {}
      if (!enter || !anchor) {
        show()
        return
      }
      enter()
      let frames = 0
      const settle = () => {
        if (moves.current !== move) {
          return
        }
        if (laidOut(anchor()) || frames >= SETTLE_FRAMES) {
          show()
          return
        }
        frames += 1
        requestAnimationFrame(settle)
      }
      requestAnimationFrame(settle)
    },
    [end],
  )
  const start = useCallback(() => {
    if (offered) {
      moveTo(offered, 0)
    }
  }, [offered, moveTo])
  // Read as the tour moves: the tour shown now, never one of an earlier render.
  const shownNow = useRef(shown)
  useLayoutEffect(() => {
    shownNow.current = shown
  }, [shown])
  const onStepChange = useCallback(
    (step: number) => {
      if (shownNow.current) {
        moveTo(shownNow.current, step)
      }
    },
    [moveTo],
  )
  // The tour of a page that went while it ran, or before its step could show: it ends, and puts
  // back what it can.
  useEffect(() => {
    if (!shown && running) {
      // oxlint-disable-next-line react/set-state-in-effect -- ending runs the tour's onEnd, which puts back what its steps changed on the page; clearing the running step is part of that one end
      end()
    }
  }, [shown, running, end])

  const shownSteps = shown?.steps
  const steps = useMemo(
    () => (shownSteps === undefined ? NO_STEPS : withDocsLinks(shownSteps)),
    [shownSteps],
  )

  const offering = useMemo(() => ({ enabled, offer }), [enabled, offer])
  const help = useMemo(
    () => ({ enabled, offered: offered?.id ?? null, start, helpButton }),
    [enabled, offered?.id, start],
  )

  return (
    <OfferContext value={offering}>
      <HelpContext value={help}>
        {children}
        <Tour
          open={shown !== null}
          steps={steps}
          step={running?.step ?? 0}
          onStepChange={onStepChange}
          onClose={end}
          finalFocus={helpButton}
        />
      </HelpContext>
    </OfferContext>
  )
}

const NO_STEPS: ReadonlyArray<TourStep> = []

/**
 * Offer the page's tour while `offered` holds; `onEnd` puts back what its steps' `enter` changed.
 * `steps` and `onEnd` must keep their identity between renders — a module constant, a memo — as
 * each new one is a new offer. A tour running goes on while `offered` lapses, and ends with the
 * page.
 */
export const useOfferTour = (
  id: TourId,
  steps: ReadonlyArray<PageTourStep>,
  offered: boolean,
  onEnd?: () => void,
): void => {
  const { enabled, offer } = useContext(OfferContext)
  // Read as the tour is registered, so a new registration starts as offered as the page says.
  const offeredNow = useRef(offered)
  useLayoutEffect(() => {
    offeredNow.current = offered
  })
  const registration = useRef<Registration | null>(null)
  useEffect(() => {
    if (!enabled) {
      return
    }
    const made = offer({ id, steps, ...(onEnd === undefined ? {} : { onEnd }) }, offeredNow.current)
    registration.current = made
    return () => {
      registration.current = null
      made.withdraw()
    }
  }, [enabled, offer, id, steps, onEnd])
  useEffect(() => {
    registration.current?.offering(offered)
  }, [offered])
}

/** The Help menu's view of the tours: whether there are any, the one on offer, and its start. */
export const useTours = () => useContext(HelpContext)
