import { describe, expect, it, vi } from 'vitest'
import {
  DEFAULT_VIEWER_TOOLS,
  heldWhileExploded,
  NEEDS_ANALYSIS,
  shownTools,
  takesOverExplode,
  toolsPutDown,
  viewerToolGates,
  viewerToolbarControls,
  type ViewerToolState,
} from './viewer-toolbar-controls'

const handle = () => ({ fit: vi.fn(), reset: vi.fn(), setView: vi.fn() })
/** Everything the plan page offers, able to work. */
const OPEN = viewerToolGates({
  analyzed: true,
  selected: true,
  sharpCorners: ['P1'],
  threaded: true,
})

describe('viewerToolbarControls', () => {
  it('shows stock pressed, with the grid and inspection tools off, as the viewer opens', () => {
    const controls = viewerToolbarControls(DEFAULT_VIEWER_TOOLS, vi.fn(), { current: null }, OPEN)
    expect(controls.grid?.pressed).toBe(false)
    expect(controls.stock?.pressed).toBe(true)
    expect(controls.axes?.pressed).toBe(false)
    expect(controls.banana?.pressed).toBe(false)
    expect(controls.section?.pressed).toBe(false)
    expect(controls.measure?.pressed).toBe(false)
    expect(controls.hover?.pressed).toBe(true)
    expect(controls.sharpCorners?.pressed).toBe(true)
    expect(controls.threads?.pressed).toBe(true)
    expect(controls.directions?.pressed).toBe(false)
    expect(controls.focus?.pressed).toBe(false)
    expect(controls.wireframe?.pressed).toBe(false)
  })

  it('presses Section and Measure while their tools are on', () => {
    const state = { ...DEFAULT_VIEWER_TOOLS, sectioning: true, measuring: true }
    const controls = viewerToolbarControls(state, vi.fn(), { current: null }, OPEN)
    expect(controls.section?.pressed).toBe(true)
    expect(controls.measure?.pressed).toBe(true)
  })

  it.each([
    ['axes', 'axes'],
    ['grid', 'grid'],
    ['banana', 'banana'],
    ['stock', 'stock'],
    ['section', 'sectioning'],
    ['measure', 'measuring'],
    ['sharpCorners', 'sharpCorners'],
    ['threads', 'threads'],
    ['hover', 'hover'],
    ['focus', 'focus'],
  ] as const)('flips only %s when it is clicked', (control, field) => {
    const state: ViewerToolState = DEFAULT_VIEWER_TOOLS
    const onChange = vi.fn()
    viewerToolbarControls(state, onChange, { current: null }, OPEN)[control]?.onClick()
    expect(onChange).toHaveBeenCalledTimes(1)
    expect(onChange).toHaveBeenCalledWith({ ...state, [field]: !state[field] })
  })

  it('offers only the buttons the app uses', () => {
    const controls = viewerToolbarControls(DEFAULT_VIEWER_TOOLS, vi.fn(), { current: null }, OPEN)
    expect(Object.keys(controls).sort()).toEqual([
      'axes',
      'banana',
      'directions',
      'fit',
      'focus',
      'grid',
      'hover',
      'measure',
      'reset',
      'section',
      'sharpCorners',
      'stock',
      'threads',
      'top',
      'wireframe',
    ])
  })

  it('leaves Sharp corners off the bar where the page offers none, and keeps Hover on it', () => {
    const gates = viewerToolGates({ analyzed: true, selected: false })
    const controls = viewerToolbarControls(DEFAULT_VIEWER_TOOLS, vi.fn(), { current: null }, gates)
    expect(controls.sharpCorners).toBeUndefined()
    expect(controls.threads).toBeUndefined()
    expect(controls.hover?.pressed).toBe(true)
    expect(controls.directions).toBeDefined()
  })

  it('shows a gated control unpressed, and a click on it changes nothing', () => {
    const gates = viewerToolGates({
      analyzed: false,
      selected: false,
      sharpCorners: null,
      threaded: null,
    })
    const onChange = vi.fn()
    const controls = viewerToolbarControls(
      { ...DEFAULT_VIEWER_TOOLS, wireframe: true, measuring: true },
      onChange,
      { current: null },
      gates,
    )
    for (const key of [
      'directions',
      'sharpCorners',
      'threads',
      'hover',
      'focus',
      'wireframe',
      'measure',
    ] as const) {
      expect(controls[key]?.pressed).toBe(false)
      controls[key]?.onClick()
    }
    expect(onChange).not.toHaveBeenCalled()
  })

  it('takes turns between the direction wash and wireframe', () => {
    const onChange = vi.fn()
    const wire = { ...DEFAULT_VIEWER_TOOLS, wireframe: true }
    viewerToolbarControls(wire, onChange, { current: null }, OPEN).directions?.onClick()
    expect(onChange).toHaveBeenLastCalledWith({ ...wire, directions: true, wireframe: false })
    const washed = { ...DEFAULT_VIEWER_TOOLS, directions: true }
    viewerToolbarControls(washed, onChange, { current: null }, OPEN).wireframe?.onClick()
    expect(onChange).toHaveBeenLastCalledWith({ ...washed, directions: false, wireframe: true })
    viewerToolbarControls(washed, onChange, { current: null }, OPEN).directions?.onClick()
    expect(onChange).toHaveBeenLastCalledWith({ ...washed, directions: false })
  })

  it('moves the camera on Fit, Reset and Top, which are actions rather than switches', () => {
    const camera = { current: handle() }
    const controls = viewerToolbarControls(DEFAULT_VIEWER_TOOLS, vi.fn(), camera, OPEN)
    for (const action of [controls.fit, controls.reset, controls.top]) {
      expect(action?.pressed).toBeUndefined()
      action?.onClick()
    }
    expect(camera.current.fit).toHaveBeenCalledTimes(1)
    expect(camera.current.reset).toHaveBeenCalledTimes(1)
    expect(camera.current.setView).toHaveBeenCalledWith('top')
  })

  it('does nothing on a camera move before the viewer has loaded', () => {
    const controls = viewerToolbarControls(DEFAULT_VIEWER_TOOLS, vi.fn(), { current: null }, OPEN)
    expect(() => controls.fit?.onClick()).not.toThrow()
    expect(() => controls.reset?.onClick()).not.toThrow()
    expect(() => controls.top?.onClick()).not.toThrow()
  })

  it('uses the viewer that has loaded since the controls were made', () => {
    const camera: { current: ReturnType<typeof handle> | null } = { current: null }
    const controls = viewerToolbarControls(DEFAULT_VIEWER_TOOLS, vi.fn(), camera, OPEN)
    const loaded = handle()
    camera.current = loaded
    controls.fit?.onClick()
    expect(loaded.fit).toHaveBeenCalledTimes(1)
  })
})

describe('viewerToolGates', () => {
  it('says one reason, Toolpath’s analysis, for every control past the display mesh', () => {
    const gates = viewerToolGates({
      analyzed: false,
      selected: true,
      sharpCorners: ['P1'],
      threaded: true,
    })
    for (const gate of Object.values(gates)) {
      expect(gate).toBe('Needs Toolpath’s analysis first')
    }
  })

  it('says why Sharp corners cannot work: no check of the datasheets, or nothing flagged', () => {
    expect(
      viewerToolGates({ analyzed: true, selected: false, sharpCorners: null }).sharpCorners,
    ).toMatch(/rules check/)
    expect(
      viewerToolGates({ analyzed: true, selected: false, sharpCorners: [] }).sharpCorners,
    ).toMatch(/No sharp corners/)
    expect(
      viewerToolGates({ analyzed: true, selected: false, sharpCorners: ['P1'] }).sharpCorners,
    ).toBeNull()
  })

  it('says why Threads cannot work: sheets still being read, a failed read, or no thread', () => {
    const threads = (threaded: boolean | null | 'failed') =>
      viewerToolGates({ analyzed: true, selected: false, threaded }).threads
    expect(threads(null)).toBe('Needs the feature datasheets first')
    expect(threads('failed')).toBe('Feature datasheets did not load')
    expect(threads(false)).toMatch(/No hole or stud/)
    expect(threads(true)).toBeNull()
  })

  it('waits for a selection to focus', () => {
    const gates = viewerToolGates({ analyzed: true, selected: true })
    expect(gates.focus).toBeNull()
    expect(gates.hover).toBeNull()
    expect(viewerToolGates({ analyzed: true, selected: false }).focus).toBe(
      'Select a feature first',
    )
    expect(gates.directions).toBeNull()
    expect(gates.wireframe).toBeNull()
    expect(gates.measure).toBeNull()
  })

  it('waits for Toolpath’s plan to hover where the page says so', () => {
    const gates = viewerToolGates({ analyzed: true, selected: false, featureHover: false })
    expect(gates.hover).toBe('Needs Toolpath’s plan first')
    expect(viewerToolGates({ analyzed: false, selected: false, featureHover: false }).hover).toBe(
      NEEDS_ANALYSIS,
    )
  })
})

describe('shownTools', () => {
  it('draws a gated or omitted control as off, and keeps what was chosen for it', () => {
    const state = { ...DEFAULT_VIEWER_TOOLS, focus: true, directions: true }
    const gates = viewerToolGates({ analyzed: true, selected: false })
    expect(shownTools(state, gates)).toEqual({
      ...state,
      focus: false,
      sharpCorners: false,
      threads: false,
    })
    expect(shownTools(state, OPEN)).toEqual(state)
  })

  it('draws measuring as off until the part is analysed, the preview mesh having nothing to measure', () => {
    const state = { ...DEFAULT_VIEWER_TOOLS, measuring: true }
    const waiting = viewerToolGates({ analyzed: false, selected: false })
    expect(shownTools(state, waiting).measuring).toBe(false)
    expect(shownTools(state, OPEN).measuring).toBe(true)
  })
})

describe('toolsPutDown', () => {
  const on = { ...DEFAULT_VIEWER_TOOLS, sectioning: true, measuring: true }

  it('clears the cut when sectioning is put down', () => {
    expect(toolsPutDown(on, { ...on, sectioning: false })).toEqual({
      clearCut: true,
      clearMeasurements: false,
    })
  })

  it('clears the measurements when measuring is put down', () => {
    expect(toolsPutDown(on, { ...on, measuring: false })).toEqual({
      clearCut: false,
      clearMeasurements: true,
    })
  })

  it('clears both when both are put down at once', () => {
    expect(toolsPutDown(on, DEFAULT_VIEWER_TOOLS)).toEqual({
      clearCut: true,
      clearMeasurements: true,
    })
  })

  it('clears nothing when a tool is picked up, or nothing changes', () => {
    const none = { clearCut: false, clearMeasurements: false }
    expect(toolsPutDown(DEFAULT_VIEWER_TOOLS, on)).toEqual(none)
    expect(toolsPutDown(on, on)).toEqual(none)
  })
})

describe('exploding beside the other tools', () => {
  const on: ViewerToolState = {
    ...DEFAULT_VIEWER_TOOLS,
    measuring: true,
    sectioning: true,
    focus: true,
    wireframe: true,
  }

  it('holds back what draws on the assembled part, and nothing else', () => {
    expect(heldWhileExploded(on)).toEqual({
      ...on,
      measuring: false,
      sectioning: false,
      focus: false,
      wireframe: false,
    })
    expect(heldWhileExploded(DEFAULT_VIEWER_TOOLS)).toEqual(DEFAULT_VIEWER_TOOLS)
  })

  it('collapses for one of those turned on, not for one already on or anything else', () => {
    for (const key of ['measuring', 'sectioning', 'focus', 'wireframe'] as const) {
      expect(takesOverExplode(DEFAULT_VIEWER_TOOLS, { ...DEFAULT_VIEWER_TOOLS, [key]: true })).toBe(
        true,
      )
    }
    expect(takesOverExplode(on, { ...on, grid: true })).toBe(false)
    expect(takesOverExplode(on, { ...on, measuring: false })).toBe(false)
    expect(takesOverExplode(DEFAULT_VIEWER_TOOLS, { ...DEFAULT_VIEWER_TOOLS, axes: true })).toBe(
      false,
    )
  })
})
