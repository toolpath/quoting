// @vitest-environment jsdom
import { act, createRef, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ExplodeMotion, ViewerHandle } from '@toolpath/viewer'
import {
  DEFAULT_VIEWER_TOOLS,
  type AssemblyRound,
  type ViewerToolGates,
} from './viewer-toolbar-controls'
import { ViewerTools } from './viewer-tools'
import type { ExplodeControls } from './explode-controls'
import type { ViewerPrefs } from '../common/viewer-prefs-context'
import type { StockStatus } from '../viewer/use-stock-artifacts'
import type * as ViewerModule from '@toolpath/viewer'
import type * as UiModule from '@toolpath/ui'

/*
  The package's toolbar, as markup: a button per control carrying its label and action, with the
  package's own label span inside it, and a controls row. The real one pulls in three.js and its
  camera, which jsdom cannot install; what is under test is this app's tips, gates, scroller and
  paint buttons. The DFM and Explode buttons read their controls, as the package's do, so their
  words follow them.
*/
vi.mock('@toolpath/viewer', async () => {
  const { createContext, createElement: h, useContext } = await import('react')
  type Controls = Record<
    string,
    { pressed?: boolean; disabled?: boolean; onClick: () => void } | undefined
  >
  const Context = createContext<Controls>({})
  const button = (action: string, label: string) => () =>
    h(
      'button',
      { type: 'button', 'aria-label': label, 'data-viewer-toolbar-action': action },
      h('span', { className: 'viewer-toolbar-tooltip', role: 'tooltip' }, label),
    )
  const ViewerToolbar = Object.assign(
    ({ className, children }: { className?: string; children?: ReactNode }) =>
      h('div', { className }, children),
    {
      Controls: ({ className, children }: { className?: string; children?: ReactNode }) =>
        h('div', { className, 'data-viewer-toolbar-controls': 'true' }, children),
      Divider: () => h('span'),
      StockButton: button('stock', 'Hide stock'),
      AssemblyButton: () => {
        const control = useContext(Context).assembly
        const pressed = control?.pressed ?? false
        return h('button', {
          type: 'button',
          'aria-label': pressed ? 'Hide assembly' : 'Show assembly',
          'aria-pressed': pressed,
          'data-viewer-toolbar-action': 'assembly',
          onClick: control?.onClick,
        })
      },
      AxesButton: button('axes', 'Show axis'),
      GridButton: button('grid', 'Hide grid'),
      BananaButton: button('banana', 'Banana for scale'),
      ToolsButton: button('tools', 'Show tools on the part'),
      DirectionsButton: button('directions', 'Highlight faces by direction'),
      SharpCornersButton: button('sharpCorners', 'Hide sharp corners'),
      HoverButton: button('hover', 'Disable feature hover'),
      FocusButton: button('focus', 'Focus selection'),
      WireframeButton: button('wireframe', 'Wireframe'),
      ExplodeButton: () => {
        const control = useContext(Context).explode
        const pressed = control?.pressed ?? false
        return h('button', {
          type: 'button',
          'aria-label': pressed ? 'Collapse' : 'Explode',
          'aria-pressed': pressed,
          'data-viewer-toolbar-action': 'explode',
          disabled: control?.disabled,
          onClick: control?.onClick,
        })
      },
      SectionButton: button('section', 'Section'),
      MeasureButton: button('measure', 'Measure'),
      FitButton: button('fit', 'Fit'),
      ResetButton: button('reset', 'Reset'),
      TopButton: button('top', 'Top view'),
    },
  )
  return {
    ViewerToolbar,
    ViewerToolbarProvider: ({ controls, children }: { controls: Controls; children?: ReactNode }) =>
      h(Context.Provider, { value: controls }, children),
    useViewerToolbar: () => useContext(Context),
    // The package's own rule for when the Assembly button is offered.
    assemblyControl: (await vi.importActual<typeof ViewerModule>('@toolpath/viewer'))
      .assemblyControl,
  }
})

// The kit's tip inline, as the other toolbar tests read it, rather than portalled on hover; marked
// where the button itself holds it open.
vi.mock('@toolpath/ui', async (original) => ({
  ...(await original<typeof UiModule>()),
  Tooltip: ({ tip, open, children }: { tip: ReactNode; open?: boolean; children?: ReactNode }) => (
    <span>
      <span data-tip data-held-open={open}>
        {tip}
      </span>
      {children}
    </span>
  ),
}))

/*
  The gear as a button carrying the scheme it was given, with its menu open: portalled out of the
  bar, as the kit's popover is. What the menu holds is `viewer-settings-button.test`'s.
*/
vi.mock('./viewer-settings-button', async () => {
  const { createPortal } = await import('react-dom')
  return {
    ViewerSettingsButton: ({
      prefs,
      onChange,
    }: {
      prefs: ViewerPrefs
      onChange: (change: Partial<ViewerPrefs>) => void
    }) => (
      <>
        <button
          type="button"
          aria-label="3D Viewer Settings"
          data-controls={prefs.controls}
          onClick={() => onChange({ controls: 'fusion' })}
        />
        {createPortal(<div data-settings-menu />, document.body)}
      </>
    ),
  }
})

const GATES: ViewerToolGates = {
  directions: null,
  sharpCorners: null,
  hover: null,
  focus: null,
  wireframe: null,
  measure: null,
}

let host: HTMLDivElement
let root: Root
beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
})

/** With `p1` planned: a split assembly's other part drawn round it, and a lone part's two other copies. */
const SPLIT = { round: ['bolt'], subject: 'p1' }
const LONE_COPIES = { round: ['p1:0:1', 'p1:0:2'], subject: 'p1' }

const mount = (
  explode?: ExplodeControls,
  gates: ViewerToolGates = GATES,
  assembly?: AssemblyRound,
  /** Whether Play has somewhere to start, or null for a page with no Play at all. */
  play: boolean | null = false,
  onViewerPrefs: (change: Partial<ViewerPrefs>) => void = () => {},
  stockStatus: StockStatus = null,
  stock = DEFAULT_VIEWER_TOOLS.stock,
) =>
  act(() =>
    root.render(
      <ViewerTools
        explode={explode}
        assembly={assembly}
        state={{ ...DEFAULT_VIEWER_TOOLS, stock }}
        gates={gates}
        stockStatus={stockStatus}
        onChange={() => {}}
        viewerRef={createRef<ViewerHandle>()}
        measurements={0}
        onClearMeasurements={() => {}}
        cutDepth={null}
        onCutDepth={() => {}}
        onClearCut={() => {}}
        playable={play ?? false}
        onPlay={play === null ? undefined : () => {}}
        viewerPrefs={{ controls: 'solidworks', freeOrbit: true }}
        onViewerPrefs={onViewerPrefs}
      />,
    ),
  )

/** The package's motion, resting at `amount`: the tray reads its snapshot. */
const motionAt = (amount: number): ExplodeMotion => {
  const snapshot = { amount, mode: 'idle', active: amount > 0, preparing: false } as const
  return {
    value: amount,
    subscribe: () => () => {},
    getSnapshot: () => snapshot,
    set: vi.fn(),
    moveTo: vi.fn(),
    hold: () => () => {},
  }
}

/**
 * The tip beside a control. A real tip renders as it opens, after its button has mounted, so the bar
 * is drawn once more before reading: the first draw has no button for the label to be read from.
 */
/** The bar's buttons, by what each one does. */
const actions = () =>
  [...host.querySelectorAll('[data-viewer-toolbar-action]')].map((button) =>
    button.getAttribute('data-viewer-toolbar-action'),
  )

/** The tip beside a control, as drawn now. */
const tipOf = (target: Element) =>
  target.closest('span:has(> [data-tip])')?.querySelector('[data-tip]')?.textContent

const tipFor = (target: Element) => {
  mount()
  return tipOf(target)
}

describe('ViewerTools', () => {
  it('sits centred, inset the same on both sides, and scrolls inside that', () => {
    mount()
    const scroller = host.querySelector('[data-viewer-toolbar-controls]')!.parentElement!
    expect(scroller.className).toContain('overflow-x-auto')
    expect(scroller.closest('.absolute')!.className).toContain('inset-x-32')
  })

  it('marks the bar of buttons, not the band it centres in, for the part pages’ tours', () => {
    mount()
    const bar = host.querySelector('[data-viewer-toolbar-controls]')!.parentElement!
    expect(host.querySelector('[data-tour="viewer-tools"]')).toBe(bar)
  })

  it('says nothing over the bar: the page’s messages are in its own panels', () => {
    mount()
    expect(host.querySelector('[role=status]')).toBeNull()
  })

  it('spins a mark on Stock while its model loads, with no sentence', () => {
    const stock = () => host.querySelector('[data-viewer-toolbar-action="stock"]')!
    mount(undefined, GATES, undefined, false, undefined, 'loading')
    expect(stock().closest('[aria-busy="true"]')).not.toBeNull()
    expect(host.querySelector('[role=status]')).toBeNull()
    expect(host.textContent).not.toMatch(/Loading stock/)
    // Hidden, nothing waits on it.
    mount(undefined, GATES, undefined, false, undefined, 'loading', false)
    expect(stock().closest('[aria-busy="true"]')).toBeNull()
    mount(undefined, GATES, undefined, false, undefined, null)
    expect(stock().closest('[aria-busy="true"]')).toBeNull()
  })

  it('marks Stock when its model did not load, and says so in its tray while it is on', () => {
    const line = 'Showing the planned stock size: its model did not load'
    const warning = 'Its model did not load: showing the planned size'
    // Twice, as a tip reads its button's label once the button is there (`tipFor`).
    mount(undefined, GATES, undefined, false, undefined, 'unavailable')
    mount(undefined, GATES, undefined, false, undefined, 'unavailable')
    const stock = host.querySelector('[data-viewer-toolbar-action="stock"]')!
    expect(tipOf(stock)).toBe(`Hide stock${warning}`)
    // Reachable without the pointer: said beside the button for screen readers.
    expect(stock.parentElement!.querySelector('.sr-only')?.textContent).toBe(warning)
    expect(host.textContent).toContain(line)
    expect(host.querySelector('[role=status]')).toBeNull()
    // Stock off: nothing is shown, so no mark on the button and no line in the tray.
    mount(undefined, GATES, undefined, false, undefined, 'unavailable', false)
    expect(host.textContent).not.toContain(line)
    const hidden = host.querySelector('[data-viewer-toolbar-action="stock"]')!
    expect(hidden.parentElement!.querySelector('.sr-only')).toBeNull()
    expect(tipOf(hidden)).not.toContain(warning)
  })

  it('puts the settings gear after the camera’s buttons, ahead of Play, and hands its changes up', () => {
    const onViewerPrefs = vi.fn()
    mount(undefined, GATES, undefined, true, onViewerPrefs)
    const gear = host.querySelector('[aria-label="3D Viewer Settings"]')!
    const top = host.querySelector('[data-viewer-toolbar-action="top"]')!
    const play = host.querySelector('[aria-label="Play simulation"]')!
    expect(top.compareDocumentPosition(gear) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(gear.compareDocumentPosition(play) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(gear.getAttribute('data-controls')).toBe('solidworks')

    act(() => (gear as HTMLButtonElement).click())
    expect(onViewerPrefs).toHaveBeenCalledWith({ controls: 'fusion' })
  })

  it('greys Play, saying why, while there is nothing to play', () => {
    mount()
    const play = host.querySelector<HTMLButtonElement>('[aria-label="No toolpath to simulate"]')!
    expect(play.disabled).toBe(true)
    expect(tipOf(play)).toBe('No toolpath to simulate')
    mount(undefined, GATES, undefined, true)
    expect(host.querySelector<HTMLButtonElement>('[aria-label="Play simulation"]')!.disabled).toBe(
      false,
    )
  })

  it('leaves Play off the bar on a page with no toolpaths', () => {
    mount(undefined, GATES, undefined, null)
    expect(host.querySelector('[aria-label="Play simulation"]')).toBeNull()
    expect(host.querySelector('[aria-label="No toolpath to simulate"]')).toBeNull()
  })

  it('tips a package button with its own label', () => {
    mount()
    const grid = host.querySelector('[data-viewer-toolbar-action="grid"]')!
    expect(tipFor(grid)).toBe('Hide grid')
  })

  it('tips a gated button with why it is gated, greyed', () => {
    const reason = 'Select a feature first'
    mount(undefined, { ...GATES, focus: reason })
    const focus = host.querySelector('[data-viewer-toolbar-action="focus"]')!
    expect(tipOf(focus)).toBe(reason)
    expect(focus.closest('.viewer-toolbar-gated')).not.toBeNull()
  })

  it('offers no Tools button: the package keeps it for other apps, this one leaves it off', () => {
    mount()
    expect(host.querySelector('[data-viewer-toolbar-action="tools"]')).toBeNull()
  })

  it('greys Measure, saying why, until the part is analysed', () => {
    const reason = 'Needs Toolpath’s analysis first'
    mount(undefined, { ...GATES, measure: reason })
    const measure = host.querySelector('[data-viewer-toolbar-action="measure"]')!
    expect(measure.closest('.viewer-toolbar-gated')).not.toBeNull()
    expect(
      measure.closest('span:has(> [data-tip])')?.querySelector('[data-tip]')?.textContent,
    ).toBe(reason)
  })

  it('turns a wheel into a sideways scroll only while the bar overflows', () => {
    mount()
    const scroller = host.querySelector('[data-viewer-toolbar-controls]')!.parentElement!
    const sized = (scrollWidth: number) => {
      Object.defineProperty(scroller, 'scrollWidth', { configurable: true, value: scrollWidth })
      Object.defineProperty(scroller, 'clientWidth', { configurable: true, value: 200 })
    }
    sized(200)
    act(() => {
      scroller.dispatchEvent(new WheelEvent('wheel', { deltaY: 60, bubbles: true }))
    })
    expect(scroller.scrollLeft).toBe(0)
    sized(480)
    act(() => {
      scroller.dispatchEvent(new WheelEvent('wheel', { deltaY: 60, bubbles: true }))
    })
    expect(scroller.scrollLeft).toBe(60)
  })

  it('leaves the bar where it is for a wheel over the settings menu it opened', () => {
    mount()
    const scroller = host.querySelector('[data-viewer-toolbar-controls]')!.parentElement!
    Object.defineProperty(scroller, 'scrollWidth', { configurable: true, value: 480 })
    Object.defineProperty(scroller, 'clientWidth', { configurable: true, value: 200 })
    // Outside the bar in the page, inside it in React, which carries the wheel up to the bar.
    const menu = document.querySelector('[data-settings-menu]')!
    expect(scroller.contains(menu)).toBe(false)
    act(() => {
      menu.dispatchEvent(new WheelEvent('wheel', { deltaY: 60, bubbles: true }))
    })
    expect(scroller.scrollLeft).toBe(0)
  })

  it('draws no DFM button, and the package’s wash: the Plan page paints by its own toggle', () => {
    mount()
    expect(actions()).not.toContain('dfm')
    expect(host.querySelector('[aria-label="Highlight faces by direction"]')).not.toBeNull()
  })

  it('draws Assembly right after Stock where the viewer draws pieces round the part, pressed while shown', () => {
    mount()
    expect(actions()).not.toContain('assembly')
    const onToggle = vi.fn()
    // Nothing drawn round the part (a part alone ×1, or one body counted 3): no button.
    mount(undefined, GATES, { ...SPLIT, round: [], shown: true, onToggle })
    expect(actions()).not.toContain('assembly')
    // A lone part whose file places it three times: its other copies round it.
    mount(undefined, GATES, { ...LONE_COPIES, shown: true, onToggle })
    expect(actions()).toContain('assembly')
    mount(undefined, GATES, { ...SPLIT, shown: true, onToggle })
    const order = actions()
    expect(order.slice(0, 3)).toEqual(['stock', 'assembly', 'axes'])
    const button = host.querySelector<HTMLButtonElement>('[data-viewer-toolbar-action="assembly"]')!
    expect(button.getAttribute('aria-pressed')).toBe('true')
    expect(button.getAttribute('aria-label')).toBe('Hide assembly')
    act(() => button.click())
    expect(onToggle).toHaveBeenCalledOnce()
    mount(undefined, GATES, { ...SPLIT, shown: false, onToggle })
    expect(
      host.querySelector('[data-viewer-toolbar-action="assembly"]')?.getAttribute('aria-pressed'),
    ).toBe('false')
  })

  it('switches the exploded view between Plan and Rules from the tray, which says which it shows', () => {
    const onModeToggle = vi.fn()
    const explode = (rules: boolean): ExplodeControls => ({
      motion: motionAt(1),
      enabled: true,
      active: true,
      preparing: false,
      problem: null,
      rules,
      onToggle: () => {},
      onModeToggle,
    })
    // The kit's two-item toggle is a switch: a press on either item flips it.
    const press = (name: string) =>
      act(() =>
        [...host.querySelectorAll('button')].find((button) => button.textContent === name)!.click(),
      )
    mount(explode(false))
    // The switch says which view this is: no label beside it saying it again.
    expect(host.textContent).not.toContain('Calculated plan')
    expect(host.querySelector('[aria-label="Collapse"]')).not.toBeNull()
    press('Rules')
    expect(onModeToggle).toHaveBeenCalledOnce()
    mount(explode(true))
    expect(host.textContent).not.toContain('Rule violations · planned approaches')
    press('Plan')
    expect(onModeToggle).toHaveBeenCalledTimes(2)
    // A page with no DFM view offers no switch, and the tray names the view instead.
    mount({ ...explode(false), onModeToggle: undefined })
    expect(host.querySelector('[role="switch"]')).toBeNull()
    expect(host.textContent).toContain('Calculated plan')
  })
  it('puts Explode on the bar, spinning while its pieces warm, and Collapse once it is out', () => {
    const onToggle = vi.fn()
    const controls = (more: Partial<ExplodeControls>): ExplodeControls => ({
      motion: motionAt(0),
      enabled: false,
      active: false,
      preparing: false,
      problem: null,
      rules: false,
      onToggle,
      ...more,
    })
    const button = () =>
      host.querySelector<HTMLButtonElement>('[data-viewer-toolbar-action="explode"]')
    mount()
    expect(button()).toBeNull()
    mount(controls({}))
    expect(button()!.getAttribute('aria-label')).toBe('Explode')
    act(() => button()!.click())
    expect(onToggle).toHaveBeenCalledOnce()
    mount(controls({ enabled: true, preparing: true }))
    expect(button()!.disabled).toBe(true)
    // Busy on the button, with no sentence: nothing over the bar is a status.
    expect(button()!.closest('[aria-busy="true"]')).not.toBeNull()
    expect(host.querySelector('[role="status"]')).toBeNull()
    expect(host.textContent).not.toContain('Preparing')
    mount(controls({ enabled: true, active: true, motion: motionAt(1) }))
    expect(button()!.disabled).toBe(false)
    expect(button()!.closest('[aria-busy="true"]')).toBeNull()
    expect(button()!.getAttribute('aria-label')).toBe('Collapse')
    expect(button()!.getAttribute('aria-pressed')).toBe('true')
    // Nothing can come apart: greyed, its tip says why, and so does one line in the tray.
    mount(controls({ problem: 'Too complex to explode' }))
    expect(button()!.disabled).toBe(true)
    expect(button()!.closest('.viewer-toolbar-gated')).not.toBeNull()
    expect(tipOf(button()!)).toBe('Too complex to explode')
    expect(host.querySelector('[role="status"]')).toBeNull()
    const tray = host.querySelector('[aria-label="Explosion amount"]')!.parentElement!
    expect(tray.contains(button())).toBe(false)
    expect(tray.textContent).toContain('Too complex to explode')
  })

  it('draws Vise right after Stock where the page offers one, greyed with none to show', () => {
    const onChange = vi.fn()
    const vise = () =>
      host.querySelector<HTMLButtonElement>(
        'button[aria-label="Vise: what holds the part in the open setup"]',
      )
    const mountVise = (shown: boolean | undefined, on = true) =>
      act(() =>
        root.render(
          <ViewerTools
            state={{ ...DEFAULT_VIEWER_TOOLS, vise: on }}
            gates={GATES}
            vise={shown}
            onChange={onChange}
            viewerRef={createRef<ViewerHandle>()}
            measurements={0}
            onClearMeasurements={() => {}}
            cutDepth={null}
            onCutDepth={() => {}}
            onClearCut={() => {}}
            playable={false}
            onPlay={() => {}}
            viewerPrefs={{ controls: 'solidworks', freeOrbit: true }}
            onViewerPrefs={() => {}}
          />,
        ),
      )
    mountVise(undefined)
    expect(vise()).toBeNull()
    mountVise(false)
    expect(vise()!.disabled).toBe(true)
    expect(vise()!.getAttribute('aria-pressed')).toBe('false')
    mountVise(true)
    expect(vise()!.disabled).toBe(false)
    expect(vise()!.getAttribute('aria-pressed')).toBe('true')
    const buttons = [...host.querySelectorAll('[data-viewer-toolbar-controls] button')]
    const stock = host.querySelector('[data-viewer-toolbar-action="stock"]')!
    expect(buttons[buttons.indexOf(stock) + 1]).toBe(vise())
    act(() => vise()!.click())
    expect(onChange).toHaveBeenCalledWith({ ...DEFAULT_VIEWER_TOOLS, vise: false })
    mountVise(true, false)
    expect(vise()!.getAttribute('aria-pressed')).toBe('false')
  })

  it('draws Arrows right after Vise only where the page draws arrows or a reach, toggling them', () => {
    const onChange = vi.fn()
    const arrows = () =>
      host.querySelector<HTMLButtonElement>(
        'button[aria-label="Arrows: setup directions and 3+2 reach"]',
      )
    const vise = () =>
      host.querySelector('button[aria-label="Vise: what holds the part in the open setup"]')
    const mountArrows = (shown: boolean | undefined, on = true) =>
      act(() =>
        root.render(
          <ViewerTools
            state={{ ...DEFAULT_VIEWER_TOOLS, arrows: on }}
            gates={GATES}
            vise
            arrows={shown}
            onChange={onChange}
            viewerRef={createRef<ViewerHandle>()}
            measurements={0}
            onClearMeasurements={() => {}}
            cutDepth={null}
            onCutDepth={() => {}}
            onClearCut={() => {}}
            playable={false}
            onPlay={() => {}}
            viewerPrefs={{ controls: 'solidworks', freeOrbit: true }}
            onViewerPrefs={() => {}}
          />,
        ),
      )
    mountArrows(undefined)
    expect(arrows()).toBeNull()
    mountArrows(false)
    expect(arrows()).toBeNull()
    mountArrows(true)
    expect(arrows()!.getAttribute('aria-pressed')).toBe('true')
    const buttons = [...host.querySelectorAll('[data-viewer-toolbar-controls] button')]
    expect(buttons[buttons.indexOf(vise()!) + 1]).toBe(arrows())
    act(() => arrows()!.click())
    expect(onChange).toHaveBeenCalledWith({ ...DEFAULT_VIEWER_TOOLS, arrows: false })
    mountArrows(true, false)
    expect(arrows()!.getAttribute('aria-pressed')).toBe('false')
  })

  it('greys Arrows with nothing to draw, still focusable and described by why, its click only opening the tip that says it', () => {
    const onChange = vi.fn()
    const arrows = () =>
      host.querySelector<HTMLButtonElement>(
        'button[aria-label="Arrows: setup directions and 3+2 reach"]',
      )!
    const mountArrows = (off: string | null) =>
      act(() =>
        root.render(
          <ViewerTools
            state={{ ...DEFAULT_VIEWER_TOOLS, arrows: true }}
            gates={GATES}
            arrows
            arrowsOff={off}
            onChange={onChange}
            viewerRef={createRef<ViewerHandle>()}
            measurements={0}
            onClearMeasurements={() => {}}
            cutDepth={null}
            onCutDepth={() => {}}
            onClearCut={() => {}}
            playable={false}
            onPlay={() => {}}
            viewerPrefs={{ controls: 'solidworks', freeOrbit: true }}
            onViewerPrefs={() => {}}
          />,
        ),
      )
    const heldOpen = () =>
      arrows().closest('span:has(> [data-tip])')!.querySelector('[data-held-open="true"]') !== null
    const reasonRead = () =>
      document.getElementById(arrows().getAttribute('aria-describedby') ?? '')?.textContent
    mountArrows('No setup open')
    expect(arrows().getAttribute('aria-disabled')).toBe('true')
    expect(arrows().disabled).toBe(false)
    expect(arrows().className).toContain('opacity-40')
    // On, but greyed: it reads as off, as it looks.
    expect(arrows().getAttribute('aria-pressed')).toBe('false')
    expect(arrows().classList).not.toContain('bg-white')
    // Pressed, it stays put.
    expect(arrows().classList).not.toContain('active:translate-y-px')
    expect(tipOf(arrows())).toBe('No setup open')
    expect(reasonRead()).toBe('No setup open')
    expect(heldOpen()).toBe(false)
    // A tap has no hover: the press opens the tip.
    act(() => arrows().click())
    expect(onChange).not.toHaveBeenCalled()
    expect(heldOpen()).toBe(true)
    mountArrows(null)
    expect(arrows().hasAttribute('aria-disabled')).toBe(false)
    expect(arrows().getAttribute('aria-pressed')).toBe('true')
    expect(arrows().className).not.toContain('opacity-40')
    expect(arrows().classList).toContain('bg-white')
    expect(arrows().classList).toContain('active:translate-y-px')
    expect(arrows().hasAttribute('aria-describedby')).toBe(false)
    expect(heldOpen()).toBe(false)
    expect(tipOf(arrows())).toBe('Arrows: setup directions and 3+2 reach')
    act(() => arrows().click())
    expect(onChange).toHaveBeenCalledWith({ ...DEFAULT_VIEWER_TOOLS, arrows: false })
  })
})
