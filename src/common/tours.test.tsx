import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { TourStep } from '@toolpath/ui'
import { useState, type FC } from 'react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import '../../test/helpers/ui-matchers'
import { HelpButton } from './top-bar'
import { tourAnchor, TourProvider, useOfferTour, type PageTourStep, type TourId } from './tours'

/*
  The tours' plumbing: a page offers its tour while it is shown, the last offer made wins, and the
  Help menu starts it — or says why there is none.
*/

const stepsOf = (name: string): ReadonlyArray<TourStep> => [
  { id: 'one', anchor: tourAnchor(`${name}-one`), title: `${name} one`, body: 'First.' },
  { id: 'two', anchor: tourAnchor(`${name}-two`), title: `${name} two`, body: 'Second.' },
]
const PAGE_STEPS = stepsOf('page')
const OTHER_STEPS = stepsOf('other')
/** The page's steps and two more pointing at nothing on it. */
const WITH_MISSING = [...PAGE_STEPS, ...stepsOf('gone')]

/** A page with two controls to point at, offering its tour while `offered`. */
const Page: FC<{ id: TourId; steps: ReadonlyArray<TourStep>; name: string; offered?: boolean }> = ({
  id,
  steps,
  name,
  offered = true,
}) => {
  useOfferTour(id, steps, offered)
  return (
    <div>
      <button type="button" data-tour={`${name}-one`}>
        {name} first control
      </button>
      <button type="button" data-tour={`${name}-two`}>
        {name} second control
      </button>
    </div>
  )
}

/** The page, and another shown over it at a press: the last offer made. */
const Pages: FC = () => {
  const [other, setOther] = useState(false)
  return (
    <>
      <Page id="plan-part" steps={PAGE_STEPS} name="page" />
      {other ? <Page id="review-plan" steps={OTHER_STEPS} name="other" /> : null}
      <button type="button" onClick={() => setOther((was) => !was)}>
        Toggle other
      </button>
    </>
  )
}

/** Help's own `?`, which opens its menu. */
const help = () => screen.getByRole('button', { name: 'Help' })
/** The menu's Tour item, with the menu opened first where it is shut. */
const tourItem = async () => {
  if (screen.queryByRole('menuitem', { name: /Tour this page/ }) === null) {
    await userEvent.click(help())
  }
  return screen.findByRole('menuitem', { name: /Tour this page/ })
}
/** Help, as the top bar draws it: where an address says which page its documentation is. */
const Help: FC = () => (
  <MemoryRouter>
    <HelpButton />
  </MemoryRouter>
)
/** Start the tour on offer from Help; its first step, by its title. */
const startTour = async (title: string) => {
  await userEvent.click(await tourItem())
  return screen.findByRole('dialog', { name: title })
}

beforeEach(() => {
  // jsdom lays nothing out: every element is given a box, as in a browser.
  vi.spyOn(Element.prototype, 'getClientRects').mockImplementation(
    () => [new DOMRect(0, 0, 10, 10)] as unknown as DOMRectList,
  )
  Element.prototype.scrollIntoView = vi.fn()
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('the Help menu', () => {
  it('greys the tour where the page offers none, saying why as part of the item', async () => {
    render(
      <TourProvider enabled>
        <Help />
        <Page id="plan-part" steps={PAGE_STEPS} name="page" offered={false} />
      </TourProvider>,
    )
    const item = await tourItem()
    expect(item).toHaveAttribute('aria-disabled', 'true')
    // Read with the item as it is reached, not on hover.
    expect(item).toHaveTextContent('No tour for this page')
    await userEvent.click(item)
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('starts the page’s tour at its first step, counted, and gives focus back to Help as it ends', async () => {
    render(
      <TourProvider enabled>
        <Help />
        <Page id="plan-part" steps={PAGE_STEPS} name="page" />
      </TourProvider>,
    )
    const item = await tourItem()
    expect(item).not.toHaveAttribute('aria-disabled')
    expect(item).not.toHaveTextContent('No tour for this page')
    await userEvent.click(item)
    const step = await screen.findByRole('dialog', { name: 'page one' })
    expect(within(step).getByText('1 of 2')).toBeInTheDocument()
    await waitFor(() =>
      expect(document.activeElement).toBe(within(step).getByRole('button', { name: 'Next' })),
    )
    await userEvent.click(within(step).getByRole('button', { name: 'Next' }))
    const second = await screen.findByRole('dialog', { name: 'page two' })
    expect(within(second).getByText('2 of 2')).toBeInTheDocument()
    await userEvent.click(within(second).getByRole('button', { name: 'Done' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await waitFor(() => expect(document.activeElement).toBe(help()))
  })

  it('opens the page’s documentation in a new tab, from the item below the tour', async () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null)
    render(
      <TourProvider enabled>
        <MemoryRouter initialEntries={['/settings/dfm-flags']}>
          <HelpButton />
        </MemoryRouter>
        <Page id="plan-part" steps={PAGE_STEPS} name="page" offered={false} />
      </TourProvider>,
    )
    await userEvent.click(help())
    // No tour is offered, so the address says which page: Rules is `dfm-flags` in it.
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Help for this page' }))
    expect(open).toHaveBeenCalledWith(
      'https://toolpath.github.io/quoting/settings/rules',
      '_blank',
      'noopener,noreferrer',
    )
  })

  it('is not there while tours are off', () => {
    render(
      <TourProvider enabled={false}>
        <Help />
        <Page id="plan-part" steps={PAGE_STEPS} name="page" />
      </TourProvider>,
    )
    expect(screen.queryByRole('button', { name: 'Help' })).toBeNull()
  })
})

describe('a step’s documentation', () => {
  it('is linked as Learn more after the step’s words, in a new tab', async () => {
    const steps: ReadonlyArray<PageTourStep> = [
      { ...PAGE_STEPS[0]!, docs: 'plan-part#apply' },
      PAGE_STEPS[1]!,
    ]
    render(
      <TourProvider enabled>
        <Help />
        <Page id="plan-part" steps={steps} name="page" />
      </TourProvider>,
    )
    const step = await startTour('page one')
    const link = within(step).getByRole('link', { name: 'Learn more' })
    expect(link).toHaveAttribute('href', 'https://toolpath.github.io/quoting/plan-part#apply')
    expect(link).toHaveAttribute('target', '_blank')
    expect(within(step).getByText('First.')).toBeInTheDocument()
    await userEvent.click(within(step).getByRole('button', { name: 'Next' }))
    const second = await screen.findByRole('dialog', { name: 'page two' })
    expect(within(second).queryByRole('link')).toBeNull()
  })
})

describe('a page’s offer', () => {
  it('goes with the page, and the last made wins: the one before is offered again once it goes', async () => {
    render(
      <TourProvider enabled>
        <Help />
        <Pages />
      </TourProvider>,
    )
    await userEvent.click(screen.getByRole('button', { name: 'Toggle other' }))
    await startTour('other one')
    // Its page gone, the tour ends with it, and the page under it is on offer again.
    await userEvent.click(screen.getByRole('button', { name: 'Toggle other' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await startTour('page one')
  })

  it('is withdrawn when the page no longer offers it', async () => {
    const { rerender } = render(
      <TourProvider enabled>
        <Help />
        <Page id="plan-part" steps={PAGE_STEPS} name="page" />
      </TourProvider>,
    )
    expect(await tourItem()).not.toHaveAttribute('aria-disabled')
    await userEvent.keyboard('{Escape}')
    rerender(
      <TourProvider enabled>
        <Help />
        <Page id="plan-part" steps={PAGE_STEPS} name="page" offered={false} />
      </TourProvider>,
    )
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull())
    expect(await tourItem()).toHaveAttribute('aria-disabled', 'true')
  })

  it('keeps a running tour while its page stops offering it for a moment', async () => {
    const { rerender } = render(
      <TourProvider enabled>
        <Help />
        <Page id="plan-part" steps={PAGE_STEPS} name="page" />
      </TourProvider>,
    )
    await startTour('page one')
    rerender(
      <TourProvider enabled>
        <Help />
        <Page id="plan-part" steps={PAGE_STEPS} name="page" offered={false} />
      </TourProvider>,
    )
    rerender(
      <TourProvider enabled>
        <Help />
        <Page id="plan-part" steps={PAGE_STEPS} name="page" />
      </TourProvider>,
    )
    await userEvent.click(screen.getByRole('button', { name: 'Next' }))
    expect(await screen.findByRole('dialog', { name: 'page two' })).toBeInTheDocument()
  })

  it('skips a step whose control is not on the page', async () => {
    render(
      <TourProvider enabled>
        <Help />
        <Page id="plan-part" steps={WITH_MISSING} name="page" />
      </TourProvider>,
    )
    const step = await startTour('page one')
    expect(within(step).getByText('1 of 2')).toBeInTheDocument()
  })
})

describe('a step that sets the page up', () => {
  /**
   * A page whose second step's control is drawn only once the step's `enter` asks for it — as a
   * folder's card is once the folder is open — and whose tour's end puts it away again.
   */
  const SetUpPage: FC<{ onEnd: () => void; entered: (shownThen: boolean) => void }> = ({
    onEnd,
    entered,
  }) => {
    const [drawn, setDrawn] = useState(false)
    const [steps] = useState<ReadonlyArray<PageTourStep>>(() => [
      { id: 'one', anchor: tourAnchor('set-one'), title: 'set one', body: 'First.' },
      {
        id: 'two',
        anchor: tourAnchor('set-two'),
        title: 'set two',
        body: 'Second.',
        available: () => true,
        enter: () => {
          // The step is not shown yet as it is entered.
          entered(screen.queryByRole('dialog', { name: 'set two' }) !== null)
          setDrawn(true)
        },
      },
      { id: 'three', anchor: tourAnchor('set-three'), title: 'set three', body: 'Third.' },
    ])
    const [end] = useState(() => () => {
      setDrawn(false)
      onEnd()
    })
    useOfferTour('plan-part', steps, true, end)
    return (
      <div>
        <button type="button" data-tour="set-one">
          first
        </button>
        {drawn ? (
          <button type="button" data-tour="set-two">
            drawn
          </button>
        ) : null}
        <button type="button" data-tour="set-three">
          third
        </button>
      </div>
    )
  }
  const renderSetUp = () => {
    const onEnd = vi.fn()
    const entered = vi.fn()
    render(
      <TourProvider enabled>
        <Help />
        <SetUpPage onEnd={onEnd} entered={entered} />
      </TourProvider>,
    )
    return { onEnd, entered }
  }

  it('runs a step’s enter before the step shows, pointing at what it drew; counts it from the start', async () => {
    const { onEnd, entered } = renderSetUp()
    const first = await startTour('set one')
    expect(within(first).getByText('1 of 3')).toBeInTheDocument()
    expect(entered).not.toHaveBeenCalled()
    await userEvent.click(within(first).getByRole('button', { name: 'Next' }))
    const second = await screen.findByRole('dialog', { name: 'set two' })
    expect(entered).toHaveBeenCalledExactlyOnceWith(false)
    expect(within(second).getByText('2 of 3')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'drawn' })).toBeInTheDocument()
    expect(onEnd).not.toHaveBeenCalled()
  })

  it('puts the page back as it ends: Done', async () => {
    const { onEnd } = renderSetUp()
    const first = await startTour('set one')
    await userEvent.click(within(first).getByRole('button', { name: 'Next' }))
    const second = await screen.findByRole('dialog', { name: 'set two' })
    await userEvent.click(within(second).getByRole('button', { name: 'Next' }))
    const third = await screen.findByRole('dialog', { name: 'set three' })
    await userEvent.click(within(third).getByRole('button', { name: 'Done' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(onEnd).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('button', { name: 'drawn' })).toBeNull()
  })

  it('puts the page back as it ends: Skip', async () => {
    const { onEnd } = renderSetUp()
    const first = await startTour('set one')
    await userEvent.click(within(first).getByRole('button', { name: 'Next' }))
    const second = await screen.findByRole('dialog', { name: 'set two' })
    await userEvent.click(within(second).getByRole('button', { name: 'Skip' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(onEnd).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('button', { name: 'drawn' })).toBeNull()
  })

  it('puts the page back as it ends: nothing left to show', async () => {
    const { onEnd } = renderSetUp()
    const first = await startTour('set one')
    await userEvent.click(within(first).getByRole('button', { name: 'Next' }))
    const second = await screen.findByRole('dialog', { name: 'set two' })
    // Every control goes from the page, as a page's do when it is laid out differently.
    vi.mocked(Element.prototype.getClientRects).mockImplementation(
      () => [] as unknown as DOMRectList,
    )
    await userEvent.click(within(second).getByRole('button', { name: 'Next' }))
    await waitFor(() => expect(onEnd).toHaveBeenCalledTimes(1))
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})

describe('a tour’s end', () => {
  const endFirst = vi.fn()
  const endSecond = vi.fn()

  /** A page whose tour puts something back as it ends. */
  const First: FC = () => {
    useOfferTour('plan-part', PAGE_STEPS, true, endFirst)
    return (
      <button type="button" data-tour="page-one">
        first control
      </button>
    )
  }

  /** A page whose tour's first step, as it is entered, takes the page away. */
  const Second: FC<{ leave: () => void }> = ({ leave }) => {
    const [steps] = useState<ReadonlyArray<PageTourStep>>(() => [
      {
        id: 'one',
        anchor: tourAnchor('second-one'),
        title: 'second one',
        body: 'First.',
        enter: leave,
      },
    ])
    useOfferTour('review-plan', steps, true, endSecond)
    return null
  }

  const Both: FC = () => {
    const [second, setSecond] = useState(false)
    return (
      <>
        <First />
        {second ? <Second leave={() => setSecond(false)} /> : null}
        <button type="button" onClick={() => setSecond(true)}>
          Open second
        </button>
      </>
    )
  }

  it('puts back the tour that ran, once, even when the next one’s page goes before it shows', async () => {
    render(
      <TourProvider enabled>
        <Help />
        <Both />
      </TourProvider>,
    )
    const first = await startTour('page one')
    await userEvent.click(within(first).getByRole('button', { name: 'Done' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(endFirst).toHaveBeenCalledTimes(1)
    await userEvent.click(screen.getByRole('button', { name: 'Open second' }))
    // Its step's enter takes the page away before the step can show.
    await userEvent.click(await tourItem())
    await waitFor(() => expect(endSecond).toHaveBeenCalledTimes(1))
    expect(endFirst).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})
