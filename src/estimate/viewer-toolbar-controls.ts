import type { ViewerHandle, ViewerToolbarControl, ViewerToolbarControls } from '@toolpath/viewer'

/*
  Type-only imports from `@toolpath/viewer`, on purpose: the package brings three.js with it, and
  this module is what the page holds before the viewer has loaded — its state, and the rules for
  changing it. The toolbar that draws it is `viewer-tools.tsx`, which is only ever loaded lazily.
*/

export interface ViewerToolState {
  measuring: boolean
  sectioning: boolean
  grid: boolean
  axes: boolean
  banana: boolean
  stock: boolean
  /** What holds the part in the open setup, where the page offers it (the Plan page's Review Plan). */
  vise: boolean
  /**
   * The setups' direction arrows, and an open 3+2 setup's reach — its sphere section, frame lines
   * and markers — where the page draws them.
   */
  arrows: boolean
  /** Faces washed in the colour of the direction they are machined from. Takes turns with wireframe. */
  directions: boolean
  /** The sharp inside corners the DFM rules flag, drawn on the part. */
  sharpCorners: boolean
  /** The modelled threads, drawn back onto the holes and studs Toolpath cut them out of. */
  threads: boolean
  /**
   * The face under the pointer lit, named in a card beside it, and reported to the page. Clicks pick
   * either way.
   */
  hover: boolean
  /** The selection solid and the rest of the part faded, while anything is selected. */
  focus: boolean
  /** The part drawn as the edges of its faces. Takes turns with the direction wash. */
  wireframe: boolean
}

/**
 * Initial stock, the vise and the setups' arrows and reach are visible on opening, as are hover, the flagged sharp corners and the threads;
 * the grid, inspection tools and the other ways of drawing the part start off.
 */
export const DEFAULT_VIEWER_TOOLS: ViewerToolState = {
  measuring: false,
  sectioning: false,
  grid: false,
  axes: false,
  banana: false,
  stock: true,
  vise: true,
  arrows: true,
  directions: false,
  sharpCorners: true,
  threads: true,
  hover: true,
  focus: false,
  wireframe: false,
}

/**
 * Why each control that needs more than the display mesh cannot work yet — shown greyed, with the
 * reason as its tip (at most 60 characters, no full stop) — or null once it can. Undefined leaves the control off the bar: the page has
 * nothing it could do (no sharp corners without a DFM check to read them from; no Directions on the
 * plan page, which colours its folders by direction itself).
 */
export interface ViewerToolGates {
  directions?: string | null
  sharpCorners?: string | null
  threads?: string | null
  hover: string | null
  focus: string | null
  wireframe: string | null
  /** Measuring mounts in the analysed part, so not on the preview mesh drawn before it. */
  measure: string | null
}

export type GatedTool = keyof ViewerToolGates

/** The state each gate holds off: its own name, but for Measure's. */
const GATED_STATE = {
  directions: 'directions',
  sharpCorners: 'sharpCorners',
  threads: 'threads',
  hover: 'hover',
  focus: 'focus',
  wireframe: 'wireframe',
  measure: 'measuring',
} as const satisfies Record<GatedTool, keyof ViewerToolState>

/** What the gates are read from, as the viewer stands now. */
export interface GateInputs {
  /** Toolpath's report is in: the part is drawn from its faces and features, not the preview mesh. */
  analyzed: boolean
  /** Anything is selected on the part. */
  selected: boolean
  /** The page offers Directions; false leaves it off the bar. On unless said. */
  directions?: boolean | undefined
  /**
   * The page knows the way each feature is cut, for Feature hover's card to say; false greys it
   * until then. On unless said.
   */
  featureHover?: boolean | undefined
  /**
   * The features whose sharp corners the DFM rules flag (`sharpCornerFeatures`); null before the
   * part's datasheets have been checked; undefined where the page offers no sharp corners.
   */
  sharpCorners?: ReadonlyArray<string> | null | undefined
  /**
   * Whether any feature's sheet carries a modelled thread; null while the part's sheets are read,
   * `'failed'` where they could not be; undefined where the page offers no threads.
   */
  threaded?: boolean | null | 'failed' | undefined
}

/**
 * The one reason every control past the display mesh gives until Toolpath's report is in. A control
 * waiting on something else says what: a selection, the DFM check, the feature datasheets.
 */
export const NEEDS_ANALYSIS = 'Needs Toolpath’s analysis first'

export const viewerToolGates = ({
  analyzed,
  selected,
  directions = true,
  featureHover = true,
  sharpCorners,
  threaded,
}: GateInputs): ViewerToolGates => ({
  ...(directions ? { directions: analyzed ? null : NEEDS_ANALYSIS } : {}),
  focus: !analyzed ? NEEDS_ANALYSIS : selected ? null : 'Select a feature first',
  wireframe: analyzed ? null : NEEDS_ANALYSIS,
  ...(sharpCorners === undefined
    ? {}
    : {
        sharpCorners: !analyzed
          ? NEEDS_ANALYSIS
          : sharpCorners === null
            ? 'Needs the rules check first'
            : sharpCorners.length === 0
              ? 'No sharp corners are flagged on this part'
              : null,
      }),
  ...(threaded === undefined
    ? {}
    : {
        threads: !analyzed
          ? NEEDS_ANALYSIS
          : threaded === null
            ? 'Needs the feature datasheets first'
            : threaded === 'failed'
              ? 'Feature datasheets did not load'
              : threaded
                ? null
                : 'No hole or stud Toolpath knows the thread of',
      }),
  hover: !analyzed ? NEEDS_ANALYSIS : featureHover ? null : 'Needs Toolpath’s plan first',
  measure: analyzed ? null : NEEDS_ANALYSIS,
})

/**
 * The tools as the canvas draws them: a gated or omitted control is off, whatever it was left at,
 * so turning it back on is somebody's choice once it can work rather than a surprise.
 */
export const shownTools = (state: ViewerToolState, gates: ViewerToolGates): ViewerToolState => {
  const on = (key: GatedTool) => state[GATED_STATE[key]] && gates[key] === null
  return {
    ...state,
    directions: on('directions'),
    sharpCorners: on('sharpCorners'),
    threads: on('threads'),
    hover: on('hover'),
    focus: on('focus'),
    wireframe: on('wireframe'),
    measuring: on('measure'),
  }
}

/**
 * What the Assembly button is made from on the Plan page: the ids the viewer draws round the part
 * planned (`viewer/drawn-round.ts`) and the shell's toggle (`viewer/assembly-shown.ts`), not the
 * part's own tools, so it outlasts a part switch. The bar hands them to the package's
 * `assemblyControl`, which offers no button where nothing is drawn round the part.
 */
export interface AssemblyRound {
  /** The ids of the items drawn round the part: what the toggle hides. */
  round: ReadonlyArray<string>
  /** The part planned. */
  subject: string
  shown: boolean
  onToggle: () => void
}

/** The camera moves the bar offers, from the viewer's handle — null until the viewer has mounted. */
export interface ViewerCamera {
  readonly current: Pick<ViewerHandle, 'fit' | 'reset' | 'setView'> | null
}

type ToggleKey = keyof ViewerToolState

/** Each of these turns the other off: a wash of colour over lines that are mostly air reads as neither. */
const TAKE_TURNS: Partial<Record<ToggleKey, ToggleKey>> = {
  directions: 'wireframe',
  wireframe: 'directions',
}

/**
 * The bar's buttons, as the package's `ViewerToolbar` takes them.
 *
 * The package supplies the stock visibility button as well as the view controls. A control given to it is a
 * button it can draw; a gate left undefined leaves its button off the bar. The camera moves read the handle when pressed rather than now, because it
 * is null on the first render and filled in once the viewer has loaded.
 */
export const viewerToolbarControls = (
  state: ViewerToolState,
  onChange: (next: ViewerToolState) => void,
  camera: ViewerCamera,
  gates: ViewerToolGates,
): ViewerToolbarControls => {
  const toggle = (key: ToggleKey): ViewerToolbarControl => {
    const other = TAKE_TURNS[key]
    return {
      pressed: state[key],
      onClick: () =>
        onChange({
          ...state,
          [key]: !state[key],
          ...(other && !state[key] ? { [other]: false } : {}),
        }),
    }
  }
  /** Greyed and unpressed while gated, and a click does nothing; left off the bar when omitted. */
  const gated = (key: GatedTool): { [K in GatedTool]?: ViewerToolbarControl } => {
    const gate = gates[key]
    if (gate === undefined) {
      return {}
    }
    return {
      [key]: gate === null ? toggle(GATED_STATE[key]) : { pressed: false, onClick: () => {} },
    }
  }
  return {
    axes: toggle('axes'),
    grid: toggle('grid'),
    banana: toggle('banana'),
    stock: toggle('stock'),
    ...gated('directions'),
    ...gated('sharpCorners'),
    ...gated('threads'),
    ...gated('hover'),
    ...gated('focus'),
    ...gated('wireframe'),
    section: toggle('sectioning'),
    ...gated('measure'),
    ...cameraControls(camera),
  }
}

/** Framing what is drawn again, the opening view, and straight down. */
const cameraControls = (camera: ViewerCamera): ViewerToolbarControls => ({
  fit: { onClick: () => camera.current?.fit() },
  reset: { onClick: () => camera.current?.reset() },
  top: { onClick: () => camera.current?.setView('top') },
})

/**
 * The tools of the Plan page's assembly mode, where no part is planned: only what is looked at
 * against, since nothing is done to a part there. Kept by the shell, beside the assembly's
 * Explode.
 */
export type AssemblyToolState = Pick<ViewerToolState, 'grid' | 'axes'>

/** As a part's viewer opens. */
export const DEFAULT_ASSEMBLY_TOOLS: AssemblyToolState = {
  grid: DEFAULT_VIEWER_TOOLS.grid,
  axes: DEFAULT_VIEWER_TOOLS.axes,
}

/** Assembly mode's bar: its grid and axes, and the camera moves a part's bar has. */
export const assemblyToolbarControls = (
  state: AssemblyToolState,
  onChange: (next: AssemblyToolState) => void,
  camera: ViewerCamera,
): ViewerToolbarControls => {
  const toggle = (key: keyof AssemblyToolState): ViewerToolbarControl => ({
    pressed: state[key],
    onClick: () => onChange({ ...state, [key]: !state[key] }),
  })
  return { axes: toggle('axes'), grid: toggle('grid'), ...cameraControls(camera) }
}

/**
 * What putting a tool down takes with it.
 *
 * Leaving section mode takes the cut: the cut belongs to the viewer rather than to the tool, so it
 * would otherwise outlive the switch that made it, and a part left cut open with no way to say so
 * is a part somebody reads as the wrong shape. Leaving measure mode takes the measurements, which
 * is what unmounting the tool would have done when it owned the list.
 */
export const toolsPutDown = (
  previous: ViewerToolState,
  next: ViewerToolState,
): { clearCut: boolean; clearMeasurements: boolean } => ({
  clearCut: previous.sectioning && !next.sectioning,
  clearMeasurements: previous.measuring && !next.measuring,
})

/**
 * What draws on, or takes the pointer over, the assembled part. Exploding holds these back rather
 * than putting them down: their measurements and cut wait on the hidden part, and come back as
 * they were on the way back together. Turning one on takes the part back.
 */
const EXPLODE_HOLDS = [
  'measuring',
  'sectioning',
  'focus',
  'wireframe',
] as const satisfies ReadonlyArray<ToggleKey>

/** The tools as the canvas draws them while the part is exploded: those it holds, off. */
export const heldWhileExploded = (state: ViewerToolState): ViewerToolState => ({
  ...state,
  ...Object.fromEntries(EXPLODE_HOLDS.map((key) => [key, false])),
})

/** One of the tools exploding holds back has been turned on, which collapses the part. */
export const takesOverExplode = (previous: ViewerToolState, next: ViewerToolState): boolean =>
  EXPLODE_HOLDS.some((key) => next[key] && !previous[key])
