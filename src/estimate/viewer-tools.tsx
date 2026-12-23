import {
  ArrowsInLineHorizontalIcon,
  CircleNotchIcon,
  ArrowUpIcon,
  PlayIcon,
  TrashIcon,
  WarningIcon,
} from '@phosphor-icons/react'
import { Slider, Tooltip, cn } from '@toolpath/ui'
import {
  assemblyControl,
  ViewerToolbar,
  ViewerToolbarProvider,
  type ViewerHandle,
} from '@toolpath/viewer'
import {
  useId,
  useRef,
  useState,
  type FC,
  type ReactElement,
  type ReactNode,
  type Ref,
  type RefObject,
  type WheelEvent,
} from 'react'
import {
  viewerToolbarControls,
  type AssemblyRound,
  type ViewerToolGates,
  type ViewerToolState,
} from './viewer-toolbar-controls'
import { Tray, VIEWER_TRAY as TRAY } from '../viewer/viewer-tray'
import { STOCK_MISSING, type StockStatus } from '../viewer/use-stock-artifacts'
import type { ViewerPrefs } from '../common/viewer-prefs-context'
import { ExplodeAmount, type ExplodeControls } from './explode-controls'
import { ViewerSettingsButton } from './viewer-settings-button'

/*
  Loaded only through `lazy` in `part-viewer.tsx`, never imported directly. The toolbar comes from
  `@toolpath/viewer`, and that package brings three.js with it: a static import anywhere would pull
  all of it in front of the dashboard. The state this draws lives in `viewer-toolbar-controls.ts`,
  which the page can import freely.
*/

/**
 * One of the option row's buttons: a filled square while on, a hover wash while off — the same look
 * `src/styles.css` gives the package's own buttons on the bar below.
 *
 * The package's buttons cannot stand in for these: they take no label and cannot be disabled, and
 * "Clear measurements" has to be, while there is nothing to clear.
 */
const ToolButton: FC<{
  ref?: Ref<HTMLButtonElement> | undefined
  label: string
  /** Omitted for a button that does something rather than turning something on. */
  active?: boolean
  disabled?: boolean
  /**
   * Why it can do nothing now, said on its tip in place of its label: greyed as `disabled` is, but
   * still focusable and described by the reason. A press opens the tip and does nothing else.
   */
  reason?: string | null | undefined
  onToggle: () => void
  children: ReactNode
}> = ({ ref, label, active, disabled = false, reason = null, onToggle, children }) => {
  const off = disabled || reason !== null
  const reasonId = useId()
  // Opened by a press while it does nothing: a tap has no hover to show the reason on.
  const [pressed, setPressed] = useState(false)
  return (
    <>
      <Tooltip
        tip={reason ?? label}
        side="top"
        sideOffset={8}
        open={reason !== null && pressed ? true : undefined}
        onOpenChange={(open, details) => {
          if (!open && !(reason !== null && details.reason === 'trigger-press')) {
            setPressed(false)
          }
        }}
      >
        <button
          ref={ref}
          type="button"
          aria-label={label}
          // Greyed, it reads as off, as it looks.
          aria-pressed={active === undefined ? undefined : active && !off}
          disabled={disabled}
          aria-disabled={reason === null ? undefined : true}
          aria-describedby={reason === null ? undefined : reasonId}
          onClick={() => (reason === null ? onToggle() : setPressed(true))}
          className={cn(
            'flex size-8 shrink-0 items-center justify-center rounded text-gray-300 transition-colors dark:text-zinc-400',
            'outline-none focus-visible:ring-2 focus-visible:ring-info/75',
            // Stays in place while there is nothing to do, rather than appearing under the pointer the
            // moment there is: a bar that changes width as somebody measures is a bar that moves.
            off ? 'cursor-not-allowed opacity-40' : 'active:translate-y-px',
            active && !off
              ? 'bg-white text-gray-600 shadow dark:bg-zinc-900 dark:text-zinc-100'
              : !off &&
                  'hover:bg-white/40 hover:text-gray dark:hover:bg-zinc-900 dark:hover:text-zinc-100',
          )}
        >
          {children}
        </button>
      </Tooltip>
      {reason === null ? null : (
        <span id={reasonId} className="sr-only">
          {reason}
        </span>
      )}
    </>
  )
}

/** What a package button calls itself now, read as its tip opens: the package words it by state. */
const LabelOf: FC<{ source: RefObject<HTMLElement | null> }> = ({ source }) => (
  <>{source.current?.querySelector('button')?.getAttribute('aria-label') ?? ''}</>
)

/** A mark on a package button's corner, clear of the pointer. */
const MARK = 'pointer-events-none absolute -right-0.5 -top-0.5 size-3'

/**
 * A package button with the kit's tooltip in place of its own. The package draws its label inside
 * the button, positioned off it, and the bar scrolls sideways when it runs out of room — which clips
 * whatever hangs outside it. The kit's tip is portalled, so it shows wherever the bar has scrolled.
 *
 * The package's buttons have no busy or warning state, so a mark sits on one's corner from outside:
 * a spinner while what it shows is on its way (`busy`), or a warning while it shows less than it
 * should, said under its label on the tip and to screen readers (`warning`).
 */
export const Tip: FC<{
  children: ReactElement
  busy?: boolean | undefined
  warning?: string | null
}> = ({ children, busy = false, warning = null }) => {
  const source = useRef<HTMLSpanElement>(null)
  return (
    <Tooltip
      tip={
        warning ? (
          <>
            <LabelOf source={source} />
            <br />
            {warning}
          </>
        ) : (
          <LabelOf source={source} />
        )
      }
      side="top"
      sideOffset={8}
    >
      <span ref={source} aria-busy={busy || undefined} className="relative flex shrink-0">
        {children}
        {busy ? (
          <CircleNotchIcon
            weight="bold"
            aria-hidden
            className={cn(MARK, 'animate-spin text-info')}
          />
        ) : warning ? (
          <>
            <WarningIcon weight="fill" aria-hidden className={cn(MARK, 'text-warning')} />
            <span className="sr-only">{warning}</span>
          </>
        ) : null}
      </span>
    </Tooltip>
  )
}

/**
 * A package button whose control may not work yet. The package's buttons have no disabled state, so
 * this greys one from outside (`src/styles.css`) and its tip says why in place of the button's
 * label. A gated control's click does nothing (`viewerToolbarControls`). Undefined leaves the button
 * off the bar altogether: the page has nothing it could do. Working, it is a `Tip`, `busy` or not.
 */
const Gated: FC<{ reason: string | null | undefined; busy?: boolean; children: ReactElement }> = ({
  reason,
  busy,
  children,
}) =>
  reason === undefined ? null : reason === null ? (
    <Tip busy={busy}>{children}</Tip>
  ) : (
    <Tooltip tip={reason} side="top" sideOffset={8}>
      <span className="viewer-toolbar-gated">{children}</span>
    </Tooltip>
  )

/** The Vise button's tip. */
const VISE_TIP = 'Vise: what holds the part in the open setup'

/** The Arrows button's tip. */
const ARROWS_TIP = 'Arrows: setup directions and 3+2 reach'

/** Under the Stock button's label while its model has not loaded. */
const STOCK_MODEL_FAILED = 'Its model did not load: showing the planned size'

/** A wheel's up-and-down turn as a sideways scroll, on a bar that scrolls only sideways. */
const wheelAlong = (event: WheelEvent<HTMLDivElement>) => {
  const bar = event.currentTarget
  // A menu the bar opens is portalled out of it, but React still carries its wheel up to here: that
  // turn scrolls the menu, not the bar.
  if (!(event.target instanceof Node) || !bar.contains(event.target)) {
    return
  }
  if (bar.scrollWidth > bar.clientWidth && Math.abs(event.deltaY) > Math.abs(event.deltaX)) {
    bar.scrollLeft += event.deltaY
  }
}

/**
 * Centred on the viewer, inset the same on both sides: clear of the in/mm switch both pages keep
 * bottom left, and of what they keep bottom right. Rows stack above the bar.
 */
export const TOOLBAR_CLASS =
  'pointer-events-none absolute inset-x-32 bottom-0 z-20 flex flex-col items-center gap-1.5 p-2'

/**
 * The bar's buttons. Past the band's width the bar scrolls sideways rather than spilling over what
 * sits beside it. A native scroller: the kit's ScrollArea scrolls only up and down. A mouse wheel
 * only turns up and down, so its turn scrolls the bar along while there is more of it to see.
 */
export const ToolbarButtons: FC<{ children: ReactNode }> = ({ children }) => (
  <div
    onWheel={wheelAlong}
    // The part pages' tours point at the bar here.
    data-tour="viewer-tools"
    className="pointer-events-auto max-w-full overflow-x-auto overflow-y-hidden rounded [scrollbar-width:thin]"
  >
    <ViewerToolbar.Controls className={cn(TRAY, 'w-max gap-0.5 p-1 px-1.5')}>
      {children}
    </ViewerToolbar.Controls>
  </div>
)

/**
 * Measuring and sectioning, over the model.
 *
 * Two tools that the viewer package does nearly all of: mounting `<MeasureTool>` in the part or
 * `<SectionTool>` beside it is the whole integration, and what is left is saying which is
 * on. So this is only the switches — the pointer, the snapping, the cut and the labels all belong
 * to the part beneath it.
 *
 * The bar is `@toolpath/viewer`'s `ViewerToolbar`, the one the other Toolpath viewers use, given
 * only the buttons this app has a use for. The row above it, for the tool in hand, is this app's
 * own: the package has no slider or clear button to offer.
 *
 * Laid over the canvas along the bottom, which is where the other Toolpath viewers put theirs, and
 * clear of the costs card in the corner. `pointer-events-none` on the stack and `auto` on each row
 * is what keeps the rest of the model draggable through the gap around it — this sits over a
 * surface whose whole job is being dragged.
 *
 * The two of them run together. The package holds the pointer for however many tools are mounted —
 * a count rather than a flag, so they let go one at a time — and measuring a part you have just cut
 * open is the ordinary reason to cut one open.
 *
 * The gear after the camera's buttons sets how the part answers the mouse (`viewer-settings-button`).
 *
 * The last button, on the page that has toolpaths, plays them back from the selection
 * (`usePlayback`) and gives this slot to the playback bar until it is closed. Greyed while there is
 * nothing there to play.
 */
export const ViewerTools: FC<{
  explode?: ExplodeControls | undefined
  state: ViewerToolState
  /** What each control past the display mesh waits for, and which the page leaves off. */
  gates: ViewerToolGates
  /** Where the stock's model stands: marked on the Stock button, and said in its tray while on. */
  stockStatus?: StockStatus | undefined
  /**
   * Whether there is a vise to show, for the Vise button after Stock: greyed while there is none.
   * Undefined leaves the button off the bar, where the page draws no vise.
   */
  vise?: boolean | undefined
  /**
   * Whether the page draws setup arrows or a 3+2 setup's reach, for the Arrows button after Vise:
   * none, no button.
   */
  arrows?: boolean | undefined
  /** Why the Arrows button has nothing to draw now, greyed and said on its tip; null where it has. */
  arrowsOff?: string | null | undefined
  onChange: (next: ViewerToolState) => void
  /** The viewer the camera buttons move, null until it has loaded. */
  viewerRef: RefObject<ViewerHandle | null>
  /** How many measurements are drawn, which is what the bin has to clear. */
  measurements: number
  onClearMeasurements: () => void
  /** How far the cut has travelled, 0 to 1, or null while there is no cut to move. */
  cutDepth: number | null
  onCutDepth: (depth: number) => void
  onClearCut: () => void
  /** Whether Play has somewhere to start: greyed, with why, while it has not. */
  playable: boolean
  /** Undefined leaves Play off the bar: the page has no toolpaths to play. */
  onPlay?: (() => void) | undefined
  /** The play button: where focus lands when the playback bar is closed and gives way to this. */
  playRef?: Ref<HTMLButtonElement>
  /**
   * Shows and hides the assembly's other pieces round the part, on the Plan page: no button where
   * none is drawn round it (`assemblyControl`).
   */
  assembly?: AssemblyRound | undefined
  /** How the part answers the mouse, which the gear sets. */
  viewerPrefs: ViewerPrefs
  onViewerPrefs: (change: Partial<ViewerPrefs>) => void
}> = ({
  explode,
  state,
  gates,
  stockStatus,
  vise,
  arrows = false,
  arrowsOff = null,
  onChange,
  viewerRef,
  measurements,
  onClearMeasurements,
  cutDepth,
  onCutDepth,
  onClearCut,
  playable,
  onPlay,
  playRef,
  assembly,
  viewerPrefs,
  onViewerPrefs,
}) => {
  const { measuring, sectioning } = state
  /** A cut to move, which is the only part of sectioning that has a control of its own. */
  const sectionControls = sectioning && cutDepth !== null
  const assemblyButton = assembly
    ? assemblyControl(
        assembly.round.map((id) => ({ id })),
        assembly.subject,
        assembly,
      )
    : undefined

  return (
    <ViewerToolbarProvider
      controls={{
        ...viewerToolbarControls(state, onChange, viewerRef, gates),
        ...(assemblyButton ? { assembly: assemblyButton } : {}),
        // Pressed while apart or on the way; greyed while its pieces warm or it cannot come apart.
        ...(explode
          ? {
              explode: {
                pressed: explode.enabled || explode.active,
                disabled: explode.preparing || Boolean(explode.problem),
                onClick: explode.onToggle,
              },
            }
          : {}),
      }}
    >
      <ViewerToolbar className={TOOLBAR_CLASS}>
        {explode && (explode.enabled || explode.active || explode.problem) ? (
          <ExplodeAmount controls={explode} />
        ) : null}
        {/* Stock's tray, only while it shows the planned size in place of a model that failed. */}
        {state.stock && stockStatus === 'unavailable' ? (
          <Tray className="text-xs text-gray-400 dark:text-zinc-300">{STOCK_MISSING}</Tray>
        ) : null}
        {/*
        What the tools in hand are set to, on one line above the bar.

        Above rather than beside: it appears and disappears with the tools, and a bar that grew
        sideways every time somebody started measuring would move the buttons out from under the
        pointer that had just pressed one. Stacked, the bar stays where it was put.

        One line for both, in the order of the switches below: a second floating strip for the
        second tool would stack the model further out of sight, and the two are used together.
      */}
        {sectionControls || measuring ? (
          <Tray>
            {/*
            The cut, once there is one to move. Placing it belongs to the tool — click a face, or
            one of the planes standing behind the part — and this is for afterwards: sweeping the
            cut through the part is how somebody reads what is inside it, where the alternative is
            dragging an arrow in the scene, which means holding the pointer on a moving handle.
          */}
            {sectionControls ? (
              <>
                <Tooltip tip="Cut depth" side="top" sideOffset={8}>
                  <Slider
                    aria-label="Cut depth"
                    value={cutDepth}
                    min={0}
                    max={1}
                    step={0.01}
                    onValueChange={(value) => onCutDepth(value)}
                    className="w-40"
                  />
                </Tooltip>
                <ToolButton label="Clear cut" onToggle={onClearCut}>
                  <TrashIcon className="size-4" aria-hidden />
                </ToolButton>
              </>
            ) : null}

            {sectionControls && measuring ? <ViewerToolbar.Divider /> : null}

            {measuring ? (
              <>
                {/* All of them, where Delete takes the last. A part measured half a dozen times
                  over is hard to read, and clearing it one at a time is not the way out of that. */}
                <ToolButton
                  label="Clear measurements"
                  disabled={measurements === 0}
                  onToggle={onClearMeasurements}
                >
                  <TrashIcon className="size-4" aria-hidden />
                </ToolButton>
              </>
            ) : null}
          </Tray>
        ) : null}

        <ToolbarButtons>
          {/*
              What the part is looked at against, first: these are the furniture of the view rather
              than things done to the part. The banana is not a joke at the expense of the other
              two: a grid sized from the part cannot tell a 12 mm insert from a 900 mm plate, and a
              banana can. In the order the other Toolpath viewers use.
            */}
          <Tip
            busy={state.stock && stockStatus === 'loading'}
            warning={state.stock && stockStatus === 'unavailable' ? STOCK_MODEL_FAILED : null}
          >
            <ViewerToolbar.StockButton />
          </Tip>
          {/* What holds the part in the open setup, where the page draws one. */}
          {vise === undefined ? null : (
            <ToolButton
              label={VISE_TIP}
              active={vise && state.vise}
              disabled={!vise}
              onToggle={() => onChange({ ...state, vise: !state.vise })}
            >
              <ArrowsInLineHorizontalIcon className="size-5" aria-hidden />
            </ToolButton>
          )}
          {/* The setups' arrows and a 3+2 setup's reach, where the page draws them. */}
          {arrows ? (
            <ToolButton
              label={ARROWS_TIP}
              active={state.arrows}
              reason={arrowsOff}
              onToggle={() => onChange({ ...state, arrows: !state.arrows })}
            >
              <ArrowUpIcon className="size-5" aria-hidden />
            </ToolButton>
          ) : null}
          {/* The assembly's other parts round the part, where it has others. */}
          {assemblyButton ? (
            <Tip>
              <ViewerToolbar.AssemblyButton />
            </Tip>
          ) : null}
          <Tip>
            <ViewerToolbar.AxesButton />
          </Tip>
          <Tip>
            <ViewerToolbar.GridButton />
          </Tip>
          <Tip>
            <ViewerToolbar.BananaButton />
          </Tip>

          <ViewerToolbar.Divider />

          {/* Greyed with why where nothing can come apart; spinning while its pieces warm. */}
          {explode ? (
            <Gated reason={explode.problem} busy={explode.preparing}>
              <ViewerToolbar.ExplodeButton />
            </Gated>
          ) : null}

          {/* How the part itself is drawn, each waiting for Toolpath's analysis of its faces and
                features: the direction wash, the sharp corners the DFM rules flag, the threads
                drawn back on, the face under the pointer, the selection with the rest faded, and
                the part as its edges. The Plan page paints the part by its own view toggle, over
                the viewer, and offers no wash here. */}
          <Gated reason={gates.directions}>
            <ViewerToolbar.DirectionsButton />
          </Gated>
          <Gated reason={gates.sharpCorners}>
            <ViewerToolbar.SharpCornersButton />
          </Gated>
          <Gated reason={gates.threads}>
            <ViewerToolbar.ThreadsButton />
          </Gated>
          <Gated reason={gates.hover}>
            <ViewerToolbar.HoverButton />
          </Gated>
          <Gated reason={gates.focus}>
            <ViewerToolbar.FocusButton />
          </Gated>
          <Gated reason={gates.wireframe}>
            <ViewerToolbar.WireframeButton />
          </Gated>

          {/* Then the two that take the pointer over the part. Either, or both: measuring inside
                a part you have cut open is the ordinary reason to have cut it open. */}
          <Tip>
            <ViewerToolbar.SectionButton />
          </Tip>
          <Gated reason={gates.measure}>
            <ViewerToolbar.MeasureButton />
          </Gated>

          <ViewerToolbar.Divider />

          {/* And the way back: framing the part again, the opening view, and straight down. */}
          <Tip>
            <ViewerToolbar.FitButton />
          </Tip>
          <Tip>
            <ViewerToolbar.ResetButton />
          </Tip>
          <Tip>
            <ViewerToolbar.TopButton />
          </Tip>

          <ViewerToolbar.Divider />

          {/* How the camera answers the mouse, beside the camera's own buttons, then Play. */}
          <ViewerSettingsButton prefs={viewerPrefs} onChange={onViewerPrefs} />
          {onPlay ? (
            <>
              <ViewerToolbar.Divider />
              <ToolButton
                ref={playRef}
                label={playable ? 'Play simulation' : 'No toolpath to simulate'}
                disabled={!playable}
                onToggle={onPlay}
              >
                <PlayIcon className="size-5" aria-hidden />
              </ToolButton>
            </>
          ) : null}
        </ToolbarButtons>
      </ViewerToolbar>
    </ViewerToolbarProvider>
  )
}
