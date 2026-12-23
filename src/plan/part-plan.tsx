import { ArrowArcLeftIcon, ArrowArcRightIcon, PlusIcon, StackIcon } from '@phosphor-icons/react'
import { dfmFeatures, type DfmFeature, type FeatureRecord } from '@toolpath/dfm/model'
import { Button, Dialog, Menu, Tooltip, type Loadable } from '@toolpath/ui'
import { ActionsBar } from '../common/actions-bar'
import { useAnnounce } from '../common/announcer'
import { FLASH_MS, FlashChip, type Flash } from '../common/flash-chip'
import { countedName, holeShapeOf } from '../common/hole-names'
import type { HoleSplit } from '../common/hole-splits'
import {
  adoptRowsOf,
  groupRegions,
  holeIndexOf,
  holesBoxRowsOf,
  placeWithSplits,
  splitNote,
  splitOf,
} from './hole-groups'
import {
  dotColor,
  holesRowViewsOf,
  readingCutBy,
  readingFacing,
  readingsByFaces,
  threadLockOf,
  threadViewOf,
  THREADS_IN_PLAN_PART,
  type FolderContext,
  type ThreadContext,
} from './holes-box-view'
import { Loading } from '../common/loading'
import { MessageSlot, ORDER, type SlotItem } from '../common/message-slot'
import { tourAnchor, useOfferTour, type PageTourStep } from '../common/tours'
import {
  activeDirectionOf,
  DIRECTION_COLORS,
  directionIndexOf,
  type FaceAxis,
  type PartPick,
  type RegionHighlight,
} from '@toolpath/viewer'
import {
  memo,
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
  type FC,
  type FocusEvent,
  type ReactNode,
  type RefObject,
  type SyntheticEvent,
} from 'react'
import { createPortal } from 'react-dom'
import {
  AssemblyTree,
  MarkBox,
  PartRow,
  PartRowMarks,
  PlanListPanel,
  useHeldEdits,
} from './assembly-tree'
import {
  recalculatePartPlan,
  retryPart,
  stockProfileApi,
  type ApplyBlocked,
  type PartSummary,
} from '../api'
import { defaultHeldStock } from '../profiles/part-stock-editor'
import { type HoveredResultsRow, refusalItem, resultsBanner, ResultsTree } from './results-tree'
import { allViews, assignmentOf, locate, shownFaces } from '@toolpath/plan/parts'
import {
  applyDraftAction,
  describeClause,
  directionAnalysis,
  type ActionTarget,
  actionsFor,
  type DraftAction,
  type DraftActionKind,
  type DraftSetup,
  type DropAt,
  type FeatureRef,
  type FaceGroup,
  facesByRegion,
  featureTypeLabel,
  notFinishedOf,
  type NotMachinedWhy,
  matchDirection,
  type MachineProcess,
  MAX_SETUPS,
  type PlanDirection,
  type FaceDirection,
  type PlanSetupView,
  readingOf,
  nextName,
  sameDirection,
  frameDirectionsOf,
  frameIdOf,
  framesOf,
  isTagFeature,
  SETUP_PROCESSES,
  setupReaches,
  tiltOf,
  type ShowTarget,
  tagKey,
  holeKindOf,
  holesAmong,
  regionsKey,
  staleThreadsOf,
  statedThreadLookup,
  type HoleGroup,
  type StatedThread,
  whyOf,
  customFeaturesOf,
  customKey,
  planSpecOf,
  roomForSetup,
  refusedSpecOf,
  type SpecFeature,
  type SpecSource,
  staleCustomOf,
  planRunOf,
} from '@toolpath/plan'
import { toolLibrariesOf } from './plan-tool-library'
import {
  firstSetupDirection,
  fixedBoxCheck,
  isPermanentPlanFailure,
  placedAlong,
  stockBodyIndexOf,
  stockEdited,
} from '@toolpath/quoting/inputs'
import {
  isEditLocked,
  isWaiting,
  modelOf,
  onPlanPage,
  PART_STAGE_LABELS,
  partMade,
  partMarked,
  type PartStage,
} from '@toolpath/quoting'
import { type ReadingContext, type ReadingScope, readingsFor } from './clicks'
import { explodePlanOf, ruleFeatureTagsOf } from './explode-plan'
import { blockedWords, moveAssembly, movePart, PlanPageHeld } from '../quotes/quote-status'
import { partSharpCorners, withToolsOnFeatures } from '../common/dfm-flags'
import { readDirectionColors, type DirectionColor } from '../common/direction-colors'
import {
  pickMovesOf,
  reviewRowSetups,
  rowColorReader,
  rowColorsOf,
  rowSetupFrom,
  withPickMove,
  rowColorKey,
  type PickedColors,
  type RowSetup,
} from './row-colors'
import { useRowColors } from './use-row-colors'
import { useSameJson, useSameList } from '../common/use-same-list'
import { useUnits } from '../common/units-context'
import { UnitsToggle } from '../common/units-toggle'
import { featureReasons } from '../estimate/dfm/dfm-explain'
import {
  causesOf,
  groupNotMachined,
  notMachinedDetail,
  notMachinedAdvice,
  notMachinedReason,
  type NotMachinedEntry,
} from '../estimate/dfm/not-machined'
import { dfmPaint, featureHomes, splitDfmPaint } from './dfm-plan'
import { DfmWatchList } from './dfm-watch-list'
import { reversed } from '../common/part-directions'
import { directionName } from './direction-name'
import { ResizablePanel } from '../common/resizable-panel'
import { reportKeyOf } from '../estimate/part-reports'
import { PartViewer, type RegionFrameRequest } from '../estimate/part-viewer'
import { useStockArtifacts } from '../viewer/use-stock-artifacts'
import { useFixtureModel } from '../viewer/use-fixture-model'
import { pinchPointsOf, shownPinchPoints, type ShownPinches } from './pinch-points'
import { countLabel } from '../viewer/assembly-items'
import { tiltReachOf, withAdded } from './tilt-reach-of'
import { initialStockDisplay } from '../estimate/stock-block'
import { stockPreviewNote } from '../estimate/stock-preview'
import { useStageOptions } from './update-plan'
import { FrameSettings, GLASS, SetupSettings, type TiltState } from './folder-details'
import { SetupMachine } from './setup-machine'
import { usePartProfiles } from '../profiles/part-inputs-fields'
import { useProfiles } from '../profiles/use-profiles'
import { stockInputOf } from './part-summary'
import { useLevelFold } from './level-fold'
import { PartDetails } from './part-details'
import { PartFlags } from './part-flags'
import type { Carried } from './use-folder-drag'
import type { PlanDraft } from './plan-draft'
import {
  ASSEMBLY_INFO,
  dropRowOf,
  HOLES,
  levelOf,
  OPEN_REGIONS,
  isTopDrop,
  MARK_DONE,
  PART_INFO,
  PART_ROW,
  rowOfFeature,
  setupOfRow,
  treeSummaries,
} from './tree-rows'
import {
  cssColor,
  LEVEL_ICONS,
  LOCKED,
  parseRowKey,
  MayAddSetupsSwitch,
  PlanTree,
  lookUpRows,
  rowTagsIn,
  type PartGroupRow,
  type PartGroupView,
  type PartTray,
  type PlanEdits,
  type PlanSelection,
  type RowKey,
  type RowNotes,
} from './plan-tree'
import { draftTiltTypes, partRulesOf } from './part-rules'
import type { StockBodies } from './stock-body-picker'
import {
  CHANGED_ELSEWHERE,
  STILL_READING,
  type ApplyResult,
  type EditOptions,
  type EditPlanResult,
  type PlanAssembly,
} from './use-plan-draft'
import {
  createDraftStore,
  holdStock,
  LonePartDraftHost,
  type DraftStore,
  type PartEntry,
  useApplying,
  useDraftStore,
  useHeldAssemblyBodies,
  useOpenInStore,
  usePartEntry,
} from './part-drafts'
import { useSingleClick } from './use-single-click'
import { ConfirmChecklist } from './confirm-checklist'
import { UNAPPLIED, useLendPlanPage } from './plan-page-bridge'
import { hasPlanEdits } from './plan-edits-storage'
import { type PartRefusal, useTreeSlots } from './tree-slots'
import {
  CUSTOM_TYPE,
  customNames,
  customRef,
  customRefs,
  customView,
  isCustomKey,
} from './region-view'
import { normalizePartReport } from '@toolpath/viewer/engine'
import {
  aimFooter,
  backLabel,
  boxOf,
  editingLabel,
  editPencils,
  escapeStep,
  folderOf,
  footerOf,
  groupOut,
  heldDirection,
  hoverRegions,
  isStaged,
  ignoreToggleOf,
  allOpen,
  alsoPinnedTo,
  choiceRow,
  plural,
  pinActionOf,
  pinToMenu,
  pinToTags,
  pickedDirection,
  pickLabel,
  type AimFor,
  type AxisPick,
  readFrom,
  regionStatus,
  sameSet,
  sessionPaint,
  takeOutActions,
  trayPaint,
  unreachableRegions,
  type ClickContext,
  type SessionFrame,
  type SelectionMode,
  type SessionWorld,
  type TrayKind,
} from './region-session'
import { useDirectionAsks } from './use-direction-asks'
import { useTiltAsk } from './use-tilt-ask'
import { useRegionSession } from './use-region-session'
import { AssemblyDefaults } from './assembly-defaults'
import {
  AimBox,
  AimRow,
  type BackClick,
  CardHeader,
  ChoicePopup,
  FeatureBox,
  FolderCard,
  GroupEditBox,
  type AddFramesView,
  PromptBox,
  TrayBox,
  type FeatureBoxView,
  type FolderStaging,
  type GroupChipsView,
  type GroupEditView,
} from './right-column'
import type { ThreadActions, ThreadView } from './threads'
import {
  frameNameIn,
  setupBrings,
  dropping,
  stagedActions,
  stagedDirection,
  stageDrop,
  stageFace,
  stageSetup,
  type StagedFrame,
} from './quick-frames'
import { editTogether, tryActions, type DraftStep } from './edit-together'
import { newSetupSteps, previewNewSetup, type SetupSetting } from './new-setup'
import { mergeThreadRefusals } from './thread-refusals'
import { HolesBox, type HolesBoxActions, type HolesBoxView } from './holes-box'
import { planActions } from './plan-actions'
import { DebugPanel } from './debug-panel'
import type { PlanUiState } from './plan-debug'
import { reportEntryOf, whereIs, type Weighed } from './feature-kind'
import { useFeatureDatasheet } from './use-feature-data'
import { ignoreChanges } from './use-ignore-changes'
import { CoverageBar } from './coverage-bar'
import { frameRequestFor } from './feature-view'
import { NotMachinedList, type RowGroup } from './not-machined-list'
import { NotMachinedPanel } from './plan-tools'
import { pickerView, type PickerPart } from './feature-picker'
import type { FeatureLook } from './feature-details'
import { FeatureSection, type FeatureSectionDetails } from './feature-section'
import { treeSelectionOf, type SelectedFeature } from './selection'
import { useSelection } from './use-selection'
import { useNotMachinedList } from './use-not-machined-list'
import { selectionColorsOf, selectionTheme, useViewMode, viewModesOf } from './view-mode'
import { ViewModeToggle } from './view-mode-toggle'
import { dropArrival } from './settle'
import {
  joinText,
  NOT_MACHINED_REASONS,
  nothingToJoinText,
  type NotMachinedReason,
  planRefusalClauses,
  REASON_TITLE,
  reasonCounts,
  refusalClauseText,
  refusalText,
  regionLabel,
  specClauseWords,
  UNSTATED_PIN,
} from './plan-words'
import { facePaints, holePaints, unreachablePaints } from './face-colors'
import { directionPaletteColor, hatchPlan, paintPlan } from './plan-paint'

/** The id of a setup or frame a Z axis picked would add, as it is shown before Confirm adds it. */
const AIMED = '\u0000aimed'

/** A row of the Not machined list: faces nothing machines, or — `roughedIn` a setup — a feature roughed, not finished. */
type ListRow = FaceGroup & { roughedIn?: number }

/** A feature's name for a tooltip, or Face where there is none to say. */
const labelOrFace = (label: string | undefined): string =>
  label === undefined || label === '' ? 'Face' : label

/** A direction's colour, as the viewer numbers directions; grey for none. */
const colorOfIndex = directionPaletteColor

/** Why the plan can't be edited while Toolpath has yet to plan the part. */
const WORKING = 'Locked while Toolpath works on the part'

/** The Plan page's messages (`MessageSlot`): what an action that failed points at. */
export const PLAN_MESSAGES = 'plan-messages'

/** The actions that move the part between stages: a move refused is theirs. */
const MOVES = new Set(['review', 'edit', 'approve'])

/** The selection orange: a selected feature with no paint of its own — open, left to Toolpath. */
const SELECTED_COLOR = 0xffa31a

/** The right column's narrowest with the Not machined list open: a row's label shows beside its Pin and Ignore. */
const LIST_MIN_WIDTH = 400

/** A box in the right column: the room is shared evenly, and a box with less to show gives the rest back. */
const RIGHT_BOX = 'pointer-events-auto flex min-h-0 max-h-max flex-1 flex-col'

/** A folded box in the right column: its header, whatever the other box wants. */
const RIGHT_BOX_FOLDED = 'pointer-events-auto flex shrink-0 flex-col'

/**
 * Why Isolate can't draw a trimmed feature alone: the viewer isolates the report's features by
 * tag, and the report lists no trimmed one.
 */
const TRIMMED_ISOLATE = 'Isolate can’t show a feature the plan trimmed yet'

/** Where the right-hand column sits over the part: what is open — a folder, Ignore, the part — over the Feature section. */
/** How long Review Plan waits after an Apply for the summary to name the run it sent: at most. */
const SETTLE_MS = 5000

const RIGHT_SLOT = 'pointer-events-none absolute bottom-14 right-6 top-44 z-10 flex items-start'

/** A click read from every direction: no folder open, Review Plan, or a plan that can't change. */
const EVERYWHERE: ReadingScope = { kind: 'all' }

/** A disabled reason's most (Messages and help). */
const REASON_MAX = 60

/**
 * What a Z axis picked on the part adds (D-48): a setup, after the one named, else last, with the
 * settings changed on its card before its axis is picked (D-90); or an empty frame of a 3+2 setup.
 */
type AddTarget =
  | { afterId: string | null; settings?: ReadonlyArray<SetupSetting> }
  | { frameOf: string }

/**
 * Why Review waits while another part's state keeps the assembly in Plan Part: that part by name,
 * where its name leaves the reason short enough.
 */
const stayedReason = (name: string | null): string => {
  const named = name === null ? null : `${name} keeps the assembly in Plan Part`
  return named !== null && named.length <= REASON_MAX
    ? named
    : 'Another part keeps the assembly in Plan Part'
}

/**
 * What the Feature section says of the selected face or feature, above the rest; null for nothing.
 * A feature ignored says so in its status; a face in no feature has none, so says it here.
 */
const featureNoteOf = (
  { tag, region }: Pick<SelectedFeature, 'tag' | 'region'>,
  faces: ReadonlyArray<number>,
  ignored: ReadonlyArray<number>,
): string | null => {
  if (tag === null) {
    return region !== null && ignored.includes(region)
      ? 'Ignored: Toolpath leaves this face as it is.'
      : 'No feature includes this face: Toolpath’s analysis found nothing to machine it as.'
  }
  return faces.length === 0
    ? 'Toolpath’s analysis has no faces for this feature, so there is nothing to show.'
    : null
}

/**
 * The Plan page's two views, one per stage: the person's constraints, where editing lives — Setup
 * Part — and Toolpath's results, its plan as it came back, read-only, with times — Review Plan.
 */
type PlanView = 'constraints' | 'results'

/** A split assembly, as the page of one of its parts (part mode) is handed it. */
export interface AssemblyContext {
  /** Every part of the assembly, this one among them. */
  parts: ReadonlyArray<PartSummary>
  /** Open the assembly's own page: assembly mode. */
  onOpenAssembly: () => void
  /** Open another of its parts. */
  onOpenPart: (part: PartSummary) => void
}

const NO_PARTS: ReadonlyArray<PartSummary> = []

/**
 * The actions a drop makes and the setups they make together, or why it can't land there, in words.
 */
type DropTry =
  | { actions: Array<DraftAction>; landed: ReadonlyArray<DraftSetup> }
  | { refused: string }

/**
 * A part's Plan page: its setups — the ways the part is held, in the order they are machined — over
 * the model, in the prototype's layout.
 *
 * It starts as Toolpath's own plan and is edited here: setups added by clicking a direction on the
 * model, removed, reordered and renamed, with undo and redo. Edits are held in the page until Apply
 * sends them as one plan, or Discard puts the applied plan back; Toolpath plans from the plan as
 * applied. What each setup machines is Toolpath's, read from its plan for that direction. A closed
 * revision is shown, not edited, and neither is a part Toolpath has yet to plan, until it has.
 *
 * The part's draft, what is read of it and its tree are its host's (`PartDraftHost`): in the
 * assembly's shell, kept across part switches, Undo history and all; on its own, a host of this
 * page's, filling a store of its own, the report its viewer's. Shown once the host has published.
 */
const PartPlanShown: FC<PartPlanProps> = (props) => {
  const { part, locked: closed, assembly } = props
  const shell = useDraftStore()
  const [own] = useState(() => createDraftStore({ readsReports: false }))
  const store = shell ?? own
  const planAssembly = useMemo(
    (): PlanAssembly | null =>
      assembly
        ? { id: part.assemblyId, others: assembly.parts.filter((other) => other.id !== part.id) }
        : null,
    [assembly, part.assemblyId, part.id],
  )
  const entry = usePartEntry(store, part.id)
  return (
    <>
      {shell ? null : (
        <LonePartDraftHost store={own} part={part} closed={closed} assembly={planAssembly} />
      )}
      {entry ? <PartPlanPage {...props} entry={entry} store={store} /> : null}
    </>
  )
}

/** The assembly's parts as a page not open reads them: which they are. */
const siblingsKey = (parts: ReadonlyArray<PartSummary>) => parts.map((part) => part.id).join('\n')

/**
 * Whether a page is handed the same assembly: the same opening of its page and parts, and — for the
 * page open, which shows them — the same parts; for a page not open, the same parts by what its
 * held marks read. Another part's re-read leaves a page not open as it was.
 */
const sameAssembly = (
  a: AssemblyContext | undefined,
  b: AssemblyContext | undefined,
  active: boolean,
): boolean => {
  if (a === b) {
    return true
  }
  if (!a || !b || a.onOpenAssembly !== b.onOpenAssembly || a.onOpenPart !== b.onOpenPart) {
    return false
  }
  return active
    ? JSON.stringify(a.parts) === JSON.stringify(b.parts)
    : siblingsKey(a.parts) === siblingsKey(b.parts)
}

/**
 * Whether a page is handed the same as it was: its own part, read the same, however the quote's
 * read made it; its assembly (`sameAssembly`); and the same flags and callback. A quote re-read
 * that changes one part draws that part's page again, and no other.
 */
const samePageProps = (a: PartPlanProps, b: PartPlanProps): boolean =>
  a.active === b.active &&
  a.locked === b.locked &&
  a.onChanged === b.onChanged &&
  (a.part === b.part || JSON.stringify(a.part) === JSON.stringify(b.part)) &&
  sameAssembly(a.assembly, b.assembly, b.active ?? true)

/**
 * A part's Plan page, drawn again only as what it is handed changes (`samePageProps`) or its own
 * entry in the store does: in an assembly's shell, a hover or a publish in another part's page, or
 * another part read again, leaves it alone.
 */
export const PartPlan = memo(PartPlanShown, samePageProps)

interface PartPlanProps {
  part: PartSummary
  locked: boolean
  /** Re-read the quote: the plan now differs from what the part was priced from, or no longer does. */
  onChanged: () => void
  /**
   * The part's assembly, where it is split (part mode): its other parts are ghosted around this
   * one, and the tree is the assembly's, this part's own tree in its place. Omitted for an
   * assembly of one part ×1, whose page is exactly a part's.
   */
  assembly?: AssemblyContext | undefined
  /**
   * The part planned: its page drawn, published to the viewer and taking the keys. In a split
   * assembly's shell every part's page is mounted, the others drawing only their subtree in the
   * assembly's tree (`TreeSlots`) and keeping what they had open for when they are active again.
   */
  active?: boolean
}

/** Its rules where the part's model is not in yet: what the page reads of it, never edited by. */
const NOTHING_READ = partRulesOf(null)

/** The Holes box's rows the part paints and isolates by, by group key (D-15). */
interface HoleFocus {
  hover: string | null
  open: ReadonlySet<string>
  isolated: string | null
  /** A row opened from the part, to scroll to: its key, and when, so the same one scrolls again. */
  reveal?: { key: string; at: number }
}
const NO_HOLE_FOCUS: HoleFocus = { hover: null, open: new Set(), isolated: null }
/** The holes' paint while the Holes box is open: the selection's blue (D-15, D-78). */
const HOLES_BLUE = ((): number => {
  const colors = selectionColorsOf('dfm')
  if (colors === undefined) {
    throw new Error('DFM view has no selection colours')
  }
  return colors.picked
})()

/** Said on what can't be edited while the part's model is still being read. */
const READING = 'Reading the part: it can be edited once its model is in'

/**
 * What the Plan page's tours set up as they walk and put back as they end: view state only — what
 * is open, shown and selected — never the plan, what is staged or Undo (`PartPlanPage`).
 */
interface TourView {
  /** Plan Part: a folder with region tools can be opened without letting staged work go (D-34). */
  canOpenFolder: () => boolean
  /** And Create/Edit can be shown there: the part is analyzed by region. */
  canCreate: () => boolean
  /** Open that folder's card, in Create/Edit where `create`. */
  openFolder: (create: boolean) => void
  /** Add folder's Z axis box can be shown: a folder can be added, and nothing staged would go (D-34). */
  canAim: () => boolean
  /** Show that box, nothing picked in it (D-48). */
  aim: () => void
  /** Close that box again where the tour opened it and nothing is picked in it yet (D-34). */
  leaveAim: () => void
  /** Review Plan: the setup a step shows, opened, if any. */
  setupRow: () => Element | null
  openSetup: () => void
  /** Whether the plan leaves anything, for the Not machined list to show. */
  anyNotMachined: () => boolean
  /** Show the Not machined list, or close it for what it covers. */
  showList: (shown: boolean) => void
  listOpen: () => boolean
  /** Put back what the steps changed. */
  end: () => void
}

/** Where a part's own rows are: its subtree in an assembly's tree, else the page. */
const partRows = (partId: string): ParentNode =>
  document.querySelector(`[data-part-subtree="${partId}"]`) ?? document

/**
 * Plan Part's tour, as the eye travels: the buttons that add a setup, and the Z axis picked for
 * one; a setup's card opened, its Selection Mode and, in Create/Edit, picking regions and what
 * waits for Create feature; the tray; and what Apply sends. A step that opens a box is left out
 * where none can be opened without losing staged work.
 */
const planPartTour = (
  partId: string,
  view: RefObject<TourView | null>,
): ReadonlyArray<PageTourStep> => {
  const folder = {
    available: () => view.current?.canOpenFolder() ?? false,
    enter: () => view.current?.openFolder(false),
  }
  const creating = {
    available: () => view.current?.canCreate() ?? false,
    enter: () => view.current?.openFolder(true),
  }
  /** A step about the list or the page: Add setup's box, opened by its step, goes again. */
  const unaimed = { enter: () => view.current?.leaveAim() }
  return [
    {
      id: 'setups',
      anchor: tourAnchor('plan-add'),
      title: 'Add setup',
      body: 'A setup is one way the part is held. A 3+2 setup tilts between frames, each a direction its features are cut from.',
      side: 'right',
      docs: 'plan-part#setups-and-frames',
      ...unaimed,
    },
    {
      id: 'aim',
      anchor: tourAnchor('plan-aim'),
      title: 'Setup Z',
      body: 'Click a flat face for its normal or a hole for its axis. Flip reverses it.',
      side: 'left',
      docs: 'plan-part#z-axis',
      available: () => view.current?.canAim() ?? false,
      enter: () => view.current?.aim(),
    },
    {
      id: 'mode',
      anchor: tourAnchor('plan-mode'),
      title: 'Selection Mode',
      body: 'Adopt pins a feature Toolpath found. Create/Edit makes or edits one by region; a feature staged in Adopt comes along.',
      side: 'left',
      docs: 'plan-part#selection-mode',
      ...folder,
    },
    {
      id: 'create',
      anchor: tourAnchor('plan-staging'),
      title: 'Create feature',
      body: 'A click adds a region and those between it and your picks; Alt-click takes it alone, Shift-click its feature. Nothing changes until Create feature.',
      side: 'left',
      docs: 'plan-part#pick-regions',
      ...creating,
    },
    {
      id: 'tray',
      // The tray's two rows together.
      anchor: () =>
        partRows(partId).querySelector('[data-part-group="open"]')?.parentElement ?? null,
      title: 'Toolpath Decides and Ignore',
      body: 'Toolpath Decides leaves regions to the plan; Ignore marks regions already at their final surface, so none is cut. Press a row to pick its regions.',
      side: 'right',
      docs: 'plan-part#toolpath-decides-and-ignore',
      ...unaimed,
    },
    {
      id: 'apply',
      anchor: tourAnchor('plan-apply'),
      title: 'Apply and Review',
      body: 'Edits are held until Apply sends them to Toolpath for a new plan. With nothing held, Review moves on without sending.',
      align: 'end',
      docs: 'plan-part',
      ...unaimed,
    },
  ]
}

/**
 * Review Plan's tour: the setups Toolpath made, a setup opened, and one it added; what the plan
 * leaves, its list shown; the rules the plan breaks, and Explode on the viewer's bar.
 */
const reviewPlanTour = (
  partId: string,
  view: RefObject<TourView | null>,
): ReadonlyArray<PageTourStep> => [
  {
    id: 'setups',
    anchor: () => view.current?.setupRow() ?? null,
    title: 'Setups',
    body: 'Open a setup for the features it machines and their tools; the part turns to the way it is held.',
    side: 'right',
    docs: 'review-plan#setups',
    enter: () => view.current?.openSetup(),
  },
  {
    id: 'added',
    anchor: () => partRows(partId).querySelector('[data-results-tree] [data-added-folder]'),
    title: 'Added by Toolpath',
    body: 'A setup Toolpath added after yours, cut from a direction none of yours faces.',
    side: 'right',
    docs: 'review-plan#added-setups',
  },
  {
    id: 'not-machined',
    anchor: tourAnchor('plan-not-machined'),
    title: 'Not machined',
    body: 'Features the plan leaves, by reason, each with what to change. The coverage bar opens this list.',
    side: 'left',
    docs: 'review-plan#not-machined',
    available: () => view.current?.anyNotMachined() ?? false,
    enter: () => view.current?.showList(true),
  },
  {
    id: 'rules',
    anchor: tourAnchor('plan-dfm'),
    title: 'Rules',
    body: 'Features, tools and operations that break your rules. Pick one to find it on the part.',
    side: 'left',
    docs: 'review-plan#rules',
    // Under the Not machined list while it is open.
    available: () => view.current?.listOpen() === true || tourAnchor('plan-dfm')() !== null,
    enter: () => view.current?.showList(false),
  },
  {
    id: 'explode',
    anchor: () =>
      document.querySelector('[data-tour="viewer-tools"] [data-viewer-toolbar-action="explode"]'),
    title: 'Explode',
    body: 'Pulls each machined feature out along the direction that cuts it; in the Rules view, only those that break a rule.',
    side: 'top',
    docs: 'review-plan',
  },
]

/** Said where holes can't be taken out of a group: splits are kept by the analysis that read them. */
const NO_ANALYSIS_TO_SPLIT = 'Holes can be taken out of a group once the part is analyzed.'
/** The toolbar's Arrows, with no setup or frame open to draw under a view but Directions (D-88). */
const NO_ARROWS_TO_SHOW = 'No setup or frame open: open one, or view by Directions'

/** Feature rows, each folder's feature once, in their order. */
const uniqueRows = <R extends { setupId: string; tag: string }>(
  rows: ReadonlyArray<R>,
): Array<R> => {
  const seen = new Set<string>()
  return rows.filter((row) => {
    const key = `${row.setupId}:${tagKey(row.tag)}`
    if (seen.has(key)) {
      return false
    }
    seen.add(key)
    return true
  })
}

const PartPlanPage: FC<PartPlanProps & { entry: PartEntry; store: DraftStore }> = ({
  part,
  locked: closed,
  onChanged,
  assembly,
  active = true,
  entry: { draft: partDraft, inputs, details: page, planIsOfApplied, unpinned },
  store,
}) => {
  /** The assembly's tree, kept by its shell: this part's subtree drawn in its place there. */
  const treeSlots = useTreeSlots()
  const siblings = useMemo(
    () => assembly?.parts.filter((other) => other.id !== part.id) ?? NO_PARTS,
    [assembly, part.id],
  )
  /**
   * The other parts holding edits — in their drafts, or kept in the browser — a stock body among
   * them: marked in the tree, and applied with these.
   */
  const othersHeld = useHeldEdits(siblings)
  /**
   * The file's bodies, for a part of a split assembly: what its stock body is chosen from, each
   * part cut from the body its draft holds (`withHeldStock`).
   */
  const assemblyPartIds = useMemo(() => assembly?.parts.map((each) => each.id) ?? [], [assembly])
  const assemblyBodies = useHeldAssemblyBodies(
    assembly ? store : null,
    assembly && active ? part.assemblyId : null,
    assemblyPartIds,
  )
  const { bodies } = assemblyBodies
  /**
   * The part an assembly's Apply was refused for, and why: its row in the tree marked. The shell's,
   * where it keeps the tree: the assembly panel's Apply marks it too.
   */
  const [ownRefused, setOwnRefused] = useState<PartRefusal | null>(null)
  const refusedPart = treeSlots ? treeSlots.refused : ownRefused
  const setRefusedPart = treeSlots ? treeSlots.setRefused : setOwnRefused
  // Held while Toolpath reads the part's model. Once it is read the plan is edited with Toolpath's
  // plan, or its times, still on the way: the server keeps a save made then, and plans it as soon
  // as the run under way lands.
  // The part read from its host's reads (`usePartInputs`), and its rules: none to edit by until its
  // model is in, when nothing here is edited (`READING`).
  const {
    report,
    sheets,
    invalidTags,
    tiltFeatures,
    viewerWithout,
    model,
    enginePlan: planInHand,
    summary,
    dfm: dfmInHand,
    hasTimes,
    directions,
    reportBehind,
    features,
    featureOf,
    isTrimmed,
    materialFree,
    movedTo,
    stage,
    takeReport,
    refreshReport,
    faceGraph,
    takeFaceGraph,
    takeEstimate,
    retryResults,
    moveTo: showStage,
  } = inputs
  const reading = inputs.rules === null
  const partRules = inputs.rules ?? NOTHING_READ
  // The part's inputs — material, machine, crib, stock, rule sets — read nothing of its model: they
  // are edited, undone and applied whether its rules are read or not, and whether it is planned or
  // not, but for a closed revision and while Toolpath reads the model (`isEditLocked`).
  const inputsLocked = closed || isEditLocked(part.state, part.planned)
  const inputsTip = closed ? LOCKED : WORKING
  // The plan itself goes by the part's rules, from its model: it waits for them too (`READING`).
  const locked = inputsLocked || reading
  const lockedTip = inputsLocked
    ? inputsTip
    : inputs.load.state === 'error'
      ? inputs.load.message
      : READING
  /**
   * What the tree has active: a folder's id, the part row (`PART_ROW`), or its details
   * (`PART_INFO`), which Plan Part opens on (D-28).
   */
  const [openId, setOpenIdState] = useState<string>(stage === 'review' ? PART_ROW : PART_INFO)
  /**
   * The folder the part is turned to face: the open one, however it was opened — but for Ignore,
   * and the part's details opened at a refused input, which leave the part as it was. A click on
   * the part opens no folder: the part stays where the pointer left it.
   */
  const [heldId, setHeldId] = useState<string | null>(null)
  /**
   * The tree row the pointer is on: a folder in Constraints, a setup or frame in Results. Its arrow
   * bounces.
   */
  const [hoveredRow, setHoveredRow] = useState<
    { kind: 'folder'; id: string } | HoveredResultsRow | null
  >(null)
  /**
   * Which view is up is the part's stage: Review Plan is Toolpath's results, read-only; Plan Part
   * is the constraints, where editing lives. The part moves between them from the lanes, its
   * menu, the actions bar's Review here, or Apply — never by a switch of this page's own.
   */
  // Its stage: the last Apply's (`showStage`) until the quote is read again, which would otherwise offer
  // a Review of a part already there.
  const view: PlanView = stage === 'review' ? 'results' : 'constraints'
  const inResults = view === 'results'
  /** A Request plan or Try again on its way: its answer, then the reads after it, awaited. */
  const [askingToolpath, setAskingToolpath] = useState(false)
  /** An Apply on its way among the assembly's parts, from any of them or its panel. */
  const applyingAny = useApplying(store)
  /**
   * The calculation the summary named as an Apply answered. Its run is sent after the answer, so
   * reads made at once can still say the last one: they wait for the summary to name another, or
   * `SETTLE_MS` at most, where the Apply sent nothing.
   */
  const [appliedAt, setAppliedAt] = useState<string | null>(null)
  useEffect(() => {
    if (appliedAt === null) {
      return
    }
    const timer = setTimeout(() => setAppliedAt(null), SETTLE_MS)
    return () => clearTimeout(timer)
  }, [appliedAt])
  const settling = askingToolpath || applyingAny || appliedAt === inputs.resultsKey
  // Waiting on a calculation: an Apply or ask on its way, then the plan, estimate and folders of
  // the calculation the summary names (`resultsLoad`), Toolpath at work among them.
  const awaitingResults = settling || inputs.resultsLoad.state !== 'ready'
  /** A read of them failed, nothing on its way: Retry is what is left. */
  const resultsFailed = !settling && inputs.resultsLoad.state === 'error'
  /**
   * Review Plan's calculated panels — the setups, coverage, Not machined, DFM, the feature's details,
   * the run's stock — wait as loaders meanwhile, and nothing on the part is picked from them. The
   * model stays to look at, and Edit Plan to go back by.
   */
  const resultsPending = inResults && awaitingResults
  /**
   * Approve Plan waits on the reads too. Not on Toolpath at work: the move then offers an estimate
   * without times, as the lanes' does (`moveFor`).
   */
  const resultsUnread =
    settling || (!isWaiting(part.state) && inputs.resultsLoad.state !== 'ready')
      ? resultsFailed
        ? 'The plan and its checks could not be read: Retry them'
        : 'The plan and its checks are still being read'
      : null
  // The plan and checks this page reads by, one place: none of the last run's while Review Plan's
  // wait (`resultsPending`), so nothing drawn or worked out below can say them as current. Plan
  // Part reads the plan in hand for its rules, whatever is on its way.
  const enginePlan = resultsPending ? null : planInHand
  const dfm = resultsPending ? null : dfmInHand
  /** The run Review Plan shows the results of; none in Plan Part, or while they are read. */
  const resultRun =
    active && inResults && !resultsPending && summary.state === 'ready'
      ? (summary.payload.artifactRun ?? null)
      : null
  // The last run's stock is a result: Review Plan draws it, Plan Part never does.
  const stockMesh = useStockArtifacts(
    part.id,
    summary.state === 'ready' &&
      !stockEdited(summary.payload.stock.policy, summary.payload.baseline)
      ? resultRun
      : null,
    [],
  )
  /** The Results view's open setup, by its place in Toolpath's plan; null, the part active. */
  const [openSetup, setOpenSetupState] = useState<number | null>(null)
  /** The Results tree's row last pressed, by id: a frame of the open setup is the frame open. */
  const [pressedRow, setPressedRow] = useState<string | null>(null)
  /**
   * The open setup as Toolpath's plan has it, a frame of it open or the setup: its vise and pinch
   * points are drawn.
   */
  const openPlanSetup =
    inResults && openSetup !== null
      ? (enginePlan?.setups.find((setup) => setup.idx === openSetup) ?? null)
      : null
  const viseGlb = useFixtureModel(part.id, resultRun, openPlanSetup?.idx ?? null)
  /** Rows picked together in the tree — painted on the model, and what Delete removes. */
  const [picked, setPicked] = useState<ReadonlySet<RowKey>>(new Set())
  const [aiming, setAiming] = useState(false)
  /** What the Z axis being picked adds (`aiming`): a setup, after the one named. */
  const [adding, setAdding] = useState<AddTarget>({ afterId: null })
  /**
   * A setup's machine change just refused, and the draft it was refused on: said under its Machine
   * while the draft is that one, so any later edit, Undo or reload clears it.
   */
  const [machineRefusal, setMachineRefusal] = useState<{
    setupId: string
    text: string
    on: PlanDraft
  } | null>(null)
  /**
   * The workspace's materials, machines, libraries and rule sets: the part's details' and each
   * folder's, read once.
   */
  const partProfiles = usePartProfiles(inputs.machines)
  /** Shift held: hover lights what a Shift-click takes, following Shift without a move (D-31). */
  const [shiftHeld, setShiftHeld] = useState(false)
  /** Alt held: drawing a feature, hover lights the face alone, as an Alt-click takes it. */
  const [altHeld, setAltHeld] = useState(false)
  /**
   * A setup whose direction is picked again on the part (Pick on part): the next arrow clicked is
   * its workholding orientation.
   */
  const [tiltingId, setTilting] = useState<string | null>(null)
  // Picked in its own card (`folderCard`), so only while that is the one open.
  const tilting = tiltingId === openId ? tiltingId : null
  /** Add frames on a 3+2 setup's card: the frames staged there, by its id (`quickFrame`). */
  const [stagedFrames, setStagedFrames] = useState<{
    setupId: string
    frames: ReadonlyArray<StagedFrame>
  }>(() => ({ setupId: '', frames: [] }))
  /**
   * A setup on Move Setups to Frames shown on the part: its features painted in its colour beside
   * the open 3+2 setup's, by the 3+2 setup's id, to show what is in that setup.
   */
  const [shownJoin, setShownJoin] = useState<{ setupId: string; id: string } | null>(null)
  /** A frame on Add frames clicked, had or listed: its line standing out, by its row's key. */
  const [shownFrame, setShownFrame] = useState<{ setupId: string; key: string } | null>(null)
  /**
   * A face clicked on a 3+2 setup's card that another setup already faces: whether to move that
   * setup in, or add a new frame, asked in the card.
   */
  const [framePrompt, setFramePrompt] = useState<{
    setupId: string
    other: string
    direction: PlanDirection
    pick: AxisPick
  } | null>(null)
  /** Add frames' work put down: its list, its prompt, and what it shows on the part. */
  const clearAddFrames = () => {
    setStagedFrames({ setupId: '', frames: [] })
    setFramePrompt(null)
    setShownJoin(null)
    setShownFrame(null)
  }
  /** Add frames' list nudging: something tried to leave with frames staged (D-34). */
  const [framesNudging, setFramesNudging] = useState(false)
  const framesNudgeTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  /**
   * A Z axis being picked, as the page shows it (D-48): none while the plan is locked, where its box
   * is too, until it unlocks.
   */
  const picking = !locked && (aiming || tilting !== null)
  /** A Z axis picked for a new setup (Add setup), or for a new frame (Add frame). */
  const addingSetup = aiming && tilting === null && !('frameOf' in adding)
  const addingFrame = aiming && tilting === null && 'frameOf' in adding
  /**
   * Ignore is open. In Plan Part a click on the part ignores what it reads, held for Apply (MP-25);
   * in Review Plan it only shows what is ignored (D-65).
   */
  const ignoreOpen = openId === MARK_DONE
  const openTray = openId === OPEN_REGIONS
  const holesOpen = openId === HOLES
  /**
   * The Holes box's rows under the pointer, opened and drawn alone, by group key (D-15): the page's,
   * as the part's paint and a click on it read them. Fresh each time the box opens.
   */
  const [holeFocus, setHoleFocus] = useState<HoleFocus>(NO_HOLE_FOCUS)
  const holesFocus = holesOpen ? holeFocus : NO_HOLE_FOCUS
  /**
   * The part's stock being edited in its summary: the page's, so a click off the part leaves the
   * edit alone (IN-19). It ends with the summary — a folder opened, or a tool turned on.
   */
  const [editingStock, setEditingStock] = useState(false)
  /**
   * Each opening of the stock editor, counted: its changes are one undo step (`coalesce`), and the
   * next opening's another.
   */
  const [stockSession, setStockSession] = useState(0)
  /** What is wrong with the stock as typed in the open editor, which Apply waits for; null for none. */
  const [stockProblem, setStockProblem] = useState<string | null>(null)
  const editStock = (editing: boolean) => {
    if (editing) {
      setStockSession((n) => n + 1)
      setStockProblem(null)
    }
    setEditingStock(editing)
  }
  const featureHeading = useRef<HTMLHeadingElement>(null)
  /** What the pointer is over on the part, to light up what a click there would pin. */
  const [hovered, setHovered] = useState<PartPick | null>(null)
  /** A reading the Feature section offers, lit on the part while the pointer is on it. */
  const [hoveredReading, setHoveredReading] = useState<string | null>(null)
  /** The zoom asked for — a feature's, or a Not machined row's — until the next thing is selected. */
  const [frame, setFrame] = useState<RegionFrameRequest | null>(null)
  /**
   * An Apply that went in but not all the way: the part whose state kept the assembly in Plan Part,
   * with that part's state as it was (it is said until that changes), and what any part held
   * back. Said in the page's messages until the next edit or Apply.
   */
  const [partly, setPartly] = useState<{
    blocked: (ApplyBlocked & { state: string | null }) | null
    notes: ReadonlyArray<string>
  } | null>(null)
  /** A move of the part refused: said, as an Apply refused is, in either view, until the next edit. */
  const [moveError, setMoveError] = useState<string | null>(null)
  /**
   * What the page changed in the plan by itself, by folder — pins of invalid geometry taken out, pins
   * of trimmed features made the folder's own — marked on the folder's row until the next edit.
   */
  const [changedBy, setChangedBy] = useState<ReadonlyMap<string, string>>(new Map())
  /** Said to screen readers, for what changes away from where the person is. */
  const announce = useAnnounce()
  // The part moved between Plan Part and Review Plan — by Apply, Review, Edit Plan or elsewhere —
  // is said once, as its stage changes: not as the page opens, nor for another part opened. A move
  // asked for that did not happen changes nothing, so says nothing.
  const stageSaid = useRef({ partId: part.id, stage })
  useEffect(() => {
    const was = stageSaid.current
    stageSaid.current = { partId: part.id, stage }
    if (was.partId === part.id && was.stage !== stage) {
      announce(`Moved to ${PART_STAGE_LABELS[stage]}`)
    }
  }, [part.id, stage, announce])
  /** A refusal or a warning, said for a moment where the pointer last went down (MAP64). */
  const [flash, setFlash] = useState<Flash | null>(null)
  const { units } = useUnits()
  const { confirm } = Dialog.useDialog()
  /**
   * Whether this is the part open now, read as an event comes. In an assembly's shell, the store's
   * part: made active at once, before the address — and so `active` — moves on, so a key or press
   * in the meantime acts on the part coming, never the part going. On its own, the page's `active`.
   */
  const inShell = useDraftStore() !== null
  const activeNow = useRef(active)
  activeNow.current = active
  const openNow = useCallback(
    () => (inShell ? store.activeId() === part.id : activeNow.current),
    [inShell, store, part.id],
  )
  /** Whether the page listens on the window at all: the part open, as the store says, in a shell. */
  const openInStore = useOpenInStore(store, part.id)
  const listening = !resultsPending && (inShell ? openInStore : active)
  // Where the pointer last went down: where a flash is said.
  const pointer = useRef<{ x: number; y: number } | null>(null)
  useEffect(() => {
    if (!listening) {
      return
    }
    const down = (event: PointerEvent) => {
      if (openNow()) {
        pointer.current = { x: event.clientX, y: event.clientY }
      }
    }
    window.addEventListener('pointerdown', down, true)
    return () => window.removeEventListener('pointerdown', down, true)
  }, [listening, openNow])
  useEffect(() => {
    if (!flash) {
      return
    }
    const timer = setTimeout(() => setFlash(null), FLASH_MS)
    return () => clearTimeout(timer)
  }, [flash])
  /** Say what came of a click, a drop or an edit, for a moment where the pointer last went down. */
  const sayAtPointer = (text: string) => setFlash({ text, at: pointer.current, key: Date.now() })
  /** Say no to a click, a drop or an edit, where the pointer last went down (`sayAtPointer`). */
  const refuse = (text: string) => sayAtPointer(text)
  // Toolpath is working on the part: its plan, or its times.
  const planning = isWaiting(part.state)
  /** Toolpath failed it for good: sent again it fails again, so its words say what to change. */
  const failedForGood = 'error' in part.state && isPermanentPlanFailure(part.state.error)
  const {
    state: draftState,
    editPlan: editDraft,
    editInputs: editDraftInputs,
    editHoleSplits: editDraftHoleSplits,
    undo: undoDraft,
    redo: redoDraft,
    canUndo,
    canRedo,
    reload: reloadDraft,
    apply,
    discard,
    applying,
    saveError,
    refusedField,
    saved,
    unsaved,
    history,
    toApply,
    // Every edit is held here until Apply sends the plan whole, or Discard puts it back (MP-25).
  } = partDraft
  /**
   * What an edit, Undo or Redo puts behind it: a move refused, an Apply that went in part of the
   * way, and the marks of what the page changed by itself.
   */
  const edited = () => {
    setMoveError(null)
    setPartly(null)
    setChangedBy((was) => (was.size === 0 ? was : new Map()))
  }
  // An edit made where nothing was held — on this page or, in an assembly's shell, through its
  // store — is the next edit too: a move refused and an Apply's partial success are behind it.
  const wasUnsaved = useRef(unsaved)
  useEffect(() => {
    if (unsaved && !wasUnsaved.current) {
      setMoveError(null)
      setPartly(null)
    }
    wasUnsaved.current = unsaved
  }, [unsaved])
  const editPlan: typeof editDraft = (action, options) => {
    edited()
    return editDraft(action, options)
  }
  const editInputs: typeof editDraftInputs = (inputs, options) => {
    edited()
    return editDraftInputs(inputs, options)
  }
  const editHoleSplits: typeof editDraftHoleSplits = (change, options) => {
    edited()
    return editDraftHoleSplits(change, options)
  }
  // Undone and redone are said: what changed can be anywhere on the part or in the tree.
  const undo = () => {
    if (canUndo) {
      edited()
      undoDraft()
      announce('Undone')
    }
  }
  const redo = () => {
    if (canRedo) {
      edited()
      redoDraft()
      announce('Redone')
    }
  }
  const draft = draftState.state === 'ready' ? draftState.draft : null
  // The part planned offers its view's tour: Plan Part's once it can be edited, Review Plan's once
  // its results are read. What their steps open and put back is `tourView`, set below.
  const tourView = useRef<TourView | null>(null)
  const endTour = useCallback(() => tourView.current?.end(), [])
  const planTour = useMemo(() => planPartTour(part.id, tourView), [part.id])
  useOfferTour(
    'plan-part',
    planTour,
    active && !inResults && draft !== null && model !== null && !locked,
    endTour,
  )
  const reviewTour = useMemo(() => reviewPlanTour(part.id, tourView), [part.id])
  useOfferTour('review-plan', reviewTour, active && inResults && !resultsPending, endTour)
  // Toolpath refused the plan as stated: each statement it could not honor, to put right here.
  const refused =
    part.state.kind === 'plan_failed' || part.state.kind === 'update_failed'
      ? planRefusalClauses(part.state.error)
      : null
  /** A plan spec refused, which counts each setup once; a setup plan counts a 3+2 setup's frames. */
  const refusedSpec =
    (part.state.kind === 'plan_failed' || part.state.kind === 'update_failed') &&
    part.state.error.startsWith('refused_plan_spec:')

  // The page's asks for directions' analyses, and where each direction stands with them (D-56, D-79).
  const {
    analyze,
    analysisOf,
    standingOf,
    refusalOf,
    settled: directionsSettled,
  } = useDirectionAsks({ part, directions, reportBehind, onChanged, refuse })
  const failedOf = (direction: PlanDirection) => standingOf(direction) === 'failed'
  // The page's ask for the part read at its 3+2 setups' tilt: the largest of their machines', as
  // they stand here, saved or not, so its Adopt offers what its tilt directions read.
  const tiltAsk = useTiltAsk({ part, report, reportBehind, refreshReport, onChanged, refuse })
  const tiltMachines = (draft?.setups ?? []).flatMap((setup) =>
    setup.process === '3+2' && setup.machineProfileId ? [setup.machineProfileId] : [],
  )
  const neededTilt = Math.max(
    0,
    ...(draft?.setups ?? []).map((setup) =>
      setup.process === '3+2' ? tiltOf(setup, partRules.maxTiltOf) : 0,
    ),
  )
  /** Ask for the part read at the 3+2 setups' tilt, where it is needed and not asked yet. */
  const ensureTilt = () => {
    if (!locked && neededTilt > 0) {
      tiltAsk.ensure(neededTilt, tiltMachines)
    }
  }
  /*
    An edit of the person's that can make a 3+2 setup need a tilt the report was not read for —
    adding one, turning one 3+2, choosing it a machine that tilts more — asks for it as the draft
    shows the edit; never a page opening, a draft read or restored, or a stage moved.
  */
  const tiltEdited = useRef(false)
  useEffect(() => {
    if (tiltEdited.current) {
      tiltEdited.current = false
      ensureTilt()
    }
    // As the draft an edit made is shown; `ensureTilt` is new each render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft])
  /**
   * Ask for that as the draft shows this edit. Not where the draft stays as it was — refused, not
   * taken (read-only, loading), or saying what it said: nothing would show it but the next edit.
   */
  const askTiltAfter = (done: EditPlanResult | null) => {
    tiltEdited.current = done !== null && !('refused' in done) && done.before !== done.after
  }
  /** Where the part's read at a 3+2 setup's tilt stands; `analyzed` for a 3 axis one. */
  const tiltStandingOf = (setup: DraftSetup) =>
    setup.process === '3+2' && neededTilt > 0 ? tiltAsk.standingOf(neededTilt) : 'analyzed'
  /** Where a 3+2 setup's tilt directions' features stand (`TiltStatus`); absent once in, or 3 axis. */
  const tiltStateOf = (setup: DraftSetup): TiltState | undefined => {
    const standing = tiltStandingOf(setup)
    return standing === 'analyzing'
      ? { analyzing: true }
      : standing === 'failed'
        ? {
            analyzing: false,
            refusal: tiltAsk.refusal,
            onRetry: locked ? undefined : () => tiltAsk.retry(neededTilt, tiltMachines),
          }
        : undefined
  }
  /**
   * The page's one selection (`useSelection`): the folder open — in Results, Toolpath's setup —
   * and the feature the right column's Feature section shows and the part lights. A feature
   * selected off the part takes the folder along: the open one where it holds the feature, else
   * its home.
   */
  const select = useSelection({
    featureOf,
    // The part row selected is no folder, as nothing open is.
    openId: openId === PART_INFO ? PART_ROW : openId,
    openSetup,
    inResults,
    holds: (folder, tag) => page.find.holds(folder, tag),
    homeFolderOf: (tag) =>
      inResults ? (page.find.resultSetup(tag)?.idx ?? null) : (homeOf(tag)?.id ?? null),
    // Read from the folder's way, or every way where it has none.
    selectionOf: (tag, folder) =>
      tagSelection(tag, scopeOf(folders.find((each) => each.id === folder))),
    // The part turns to face the folder's direction; the camera is left where it is.
    openFolder: (id) => setOpenId(id),
    openResultSetup: (idx) => openResultSetup(idx),
    // A new feature selected: the zoom asked of the last, and its reading under the pointer, go.
    clearFrame: () => {
      setFrame(null)
      setHoveredReading(null)
    },
    // The viewer isolates by the report's tags: a trimmed feature cannot be drawn alone.
    isolable: (tag) => !isTrimmed(tag),
  })
  const selectedFeature = select.selected.feature
  const selectedTag = selectedFeature?.tag ?? null
  /** The feature drawn alone, or null. */
  // The viewer isolates by the report's tags: never a trimmed one. `isolable` ends Isolate as a
  // trimmed feature is selected; Isolate pressed on one, or a trimmed reading chosen, can still set
  // it, which this check covers.
  const isolatedTag =
    selectedFeature?.isolated && selectedTag && !isTrimmed(selectedTag) ? selectedTag : null
  /**
   * Features a Show lit together, with the one it selected: a checklist line's (`show`), or the
   * features a tool's or a pass's DFM flag is about (`flag`, its key). Lit while that one stays
   * selected and nothing is picked: any other selection, pick or click off ends it.
   */
  const [shownSet, setShownSet] = useState<{
    tags: ReadonlyArray<string>
    selected: string | null
    flag?: string | undefined
  } | null>(null)
  const shownNow =
    shownSet !== null &&
    picked.size === 0 &&
    selectedTag !== null &&
    shownSet.selected?.toLowerCase() === selectedTag.toLowerCase()
      ? shownSet
      : null
  // Once ended, it is gone: selecting that feature again later lights it alone.
  useEffect(() => {
    if (shownSet !== null && shownNow === null) {
      setShownSet(null)
    }
  }, [shownSet, shownNow])
  const shownTags = shownNow?.tags ?? null
  /** Put the selected feature down: the zoom asked of it goes with it, and the list's row closes. */
  const clearFeature = () => select.selectFeature(null)
  // Features left out of the part go from what is selected, picked and lit as they are left out.
  // Read when the list changes, not as the selection does: the selection is read as it is then.
  const dropInvalid = useEffectEvent((invalid: ReadonlyArray<string>) => {
    const dropped = new Set(invalid)
    const isDropped = (tag: string) => dropped.has(tag.toLowerCase())
    if (selectedTag && isDropped(selectedTag)) {
      select.selectFeature(null)
    }
    setPicked((was) => {
      const kept = [...was].filter((key) => {
        const row = parseRowKey(key)
        return row.kind !== 'feature' || !isDropped(row.tag)
      })
      return kept.length === was.size ? was : new Set(kept)
    })
    setHoveredReading((was) => (was && isDropped(was) ? null : was))
  })
  useEffect(() => {
    if (invalidTags.length > 0) {
      dropInvalid(invalidTags)
    }
  }, [invalidTags])
  /**
   * What the one readings rule (`readingsFor`) needs of the part and the plan: the view's features
   * (`planDetails`), where Results offers every trimmed feature and Constraints only an assigned one.
   */
  const readingContext = useMemo(
    (): ReadingContext => ({
      features: inResults ? page.results.features : page.constraints.features,
      featureOf,
      // The row a feature is assigned under: a 3 axis setup, or a 3+2 setup's frame.
      assignedIn: (tag) => {
        const home = draft ? assignmentOf(draft.setups, tag) : null
        return draft && home ? rowOfFeature(draft.setups, home.setupId, { tag: home.tag }) : null
      },
    }),
    [inResults, page, featureOf, draft],
  )
  /**
   * A feature selected by tag — a row's, a flag's — nothing edited: it is the one meant, and the
   * features sharing its faces, read in `scope`, are its readings.
   */
  const tagSelection = (tag: string, scope: ReadingScope): Omit<SelectedFeature, 'isolated'> => {
    const spelled = featureOf(tag)?.tag ?? tag
    const at = { regions: partRules.regionsOf(spelled), prefer: spelled }
    const read = (inResults ? planReadingAt(at) : readingsFor(at, scope, readingContext)).tags
    return {
      tag: spelled,
      region: null,
      readings: read.includes(spelled) ? read : [spelled],
      chosen: true,
    }
  }
  /**
   * The scope a folder's clicks and rows are read in: its own way — a 3+2 setup's, every way it
   * reaches — or every way where it has none.
   */
  const scopeOf = (folder: PlanSetupView | undefined): ReadingScope => {
    const setup = folder && draft?.setups.find((each) => each.id === folder.id)
    if (setup?.process === '3+2') {
      const tilt = tiltOf(setup, partRules.maxTiltOf)
      return {
        kind: 'folder',
        id: setup.id,
        direction: setup.direction,
        reaches: (direction) => setupReaches(setup, tilt, direction),
      }
    }
    const direction = folder?.orientations[0]?.direction
    return folder && direction ? { kind: 'folder', id: folder.id, direction } : EVERYWHERE
  }

  /*
    The colours picked for the part's setup and frame rows (`parts.rowColors`, `useRowColors`:
    saved one after another, each shown at once), and those an earlier release picked for its
    directions (`parts.directionColors`), read as a fallback; outside Apply, Undo and fingerprints.
  */
  const { rowColors: rowPicks, saveRowColor } = useRowColors(part.id, part.rowColors, refuse)
  // Read as the server reads them: what is not a direction and a colour is dropped.
  const savedDirectionColors = JSON.stringify(readDirectionColors(part.directionColors))
  const picks = useMemo(
    (): PickedColors => ({
      rows: rowPicks,
      directions: readDirectionColors(JSON.parse(savedDirectionColors)),
    }),
    [rowPicks, savedDirectionColors],
  )
  /** A direction's place among the part's, as the viewer numbers them; -1 for none. */
  const directionIndex = useCallback(
    (direction: PlanDirection) => (model ? directionIndexOf(model, direction) : -1),
    [model],
  )

  /**
   * Toolpath's plan as the Results view lays it out: its setups named by the folders they were
   * planned from — the constraints as applied, and only while the plan is of them: with edits
   * held, or a plan of an earlier version, it is `Setup N` throughout and no frame is left out —
   * with the tools that cut each row. No times: they are the Estimate's.
   */
  // The Plan page from Toolpath's data (`page`, the host's `planDetails`): the constraints,
  // Toolpath's plan — named by the folders it was planned from only while it is of the draft — the
  // lookups and the paint, worked out once per change to what they read.
  // The tree is the person's constraints alone: the draft's setups and frames, with what is pinned
  // in them.
  const setups = page.constraints.setups
  const results = page.results
  const resultSetups = results.setups
  const openResult =
    openSetup === null ? null : (resultSetups.find((setup) => setup.idx === openSetup) ?? null)
  /** Toolpath's setups as their faces show: one planned from a 3+2 setup in its frames. */
  const faceSetups = results.faceSetups
  /** The open setup as its faces show (`faceSetups`): a 3+2 one has no way of its own, as in Plan Part. */
  const openResultFaces = faceSetups.find((setup) => setup.id === openResult?.id)
  /**
   * The setups the rows' colours are read from (`rowColorsOf`), in tree order: in Plan Part the
   * draft's; in Review Plan the saved ones — each 3+2 setup with the ways Toolpath tilted it to
   * (`tilted`), coloured after every stated row — then each setup Toolpath added (`added`), held
   * along its first direction.
   */
  const rowSetups = useMemo((): Array<RowSetup> => {
    if (!inResults) {
      return (draft?.setups ?? []).map(rowSetupFrom)
    }
    // The saved setups the Results tree lists: none where the plan is not of them.
    return reviewRowSetups(
      saved?.setups ?? [],
      new Set(results.tree.map((view) => view.id)),
      resultSetups,
    )
  }, [inResults, draft, saved, resultSetups, results.tree])
  const { rowSetupOf, rowColors, looseColors, rowColor, colorOf } = useMemo(
    () =>
      rowColorReader({
        rowSetups,
        resultSetups,
        picks,
        palette: DIRECTION_COLORS,
        directionIndex,
        directionCount: model?.candidateDirections.length ?? 0,
      }),
    [rowSetups, resultSetups, picks, directionIndex, model],
  )
  /** A setup's or frame's colour, as its row, dot and card draw it; null for one with no colour. */
  const viewColorOf = useCallback(
    (
      view: Pick<PlanSetupView, 'setupId' | 'isFrame'> & {
        orientations: ReadonlyArray<FaceDirection>
      },
    ): number | null =>
      rowColor(view.setupId, view.isFrame ? view.orientations[0]?.direction : undefined) ??
      (view.orientations[0] ? colorOf(view.orientations[0]) : null),
    [rowColor, colorOf],
  )
  /**
   * The one arrow a setup or frame draws, by the part's direction index: a 3+2 setup's hold, for
   * it and each of its frames; else its first direction. -1 for none.
   */
  const arrowOf = useCallback(
    (view: Pick<PlanSetupView, 'setupId' | 'orientations' | 'isFrame'>): number => {
      const setup = rowSetupOf.get(view.setupId)
      // A frame's own way, not its setup's machine Z: the frame's own arrow instead.
      return setup?.process === '3+2' && !view.isFrame
        ? directionIndex(setup.direction)
        : (view.orientations[0]?.directionIndex ?? -1)
    },
    [rowSetupOf, directionIndex],
  )
  /**
   * The arrows' colours: each of the part's directions in the colour of the first setup held along
   * it, else — analyzed — its loose colour; one Toolpath has not analyzed and no setup faces stays
   * grey (`planArrows`).
   */
  // The same while they read the same, so an edit that recolours nothing leaves the viewer.
  const arrowColors = useSameJson(
    useMemo(
      () =>
        (model?.candidateDirections ?? []).flatMap((direction, index): Array<DirectionColor> => {
          const facing = rowSetups.find((setup) => sameDirection(setup.direction, direction))
          const color =
            (facing ? rowColors.get(facing.id) : undefined) ??
            (directionAnalysis(direction, directions) === 'analyzed'
              ? looseColors[index]
              : undefined)
          return color === undefined ? [] : [{ direction, color }]
        }),
      [model, rowSetups, rowColors, looseColors, directions],
    ),
  )
  /** Pick a row's colour — a setup's, or a frame's (`rowColorKey`) — or with null give it back its own. */
  const pickRow = (row: string, color: number | null) => saveRowColor({ row, color })
  // An empty frame turned keeps its picked colour, its id changing with its direction: on Pick on
  // part, and on the Undo, Redo or Discard that turns it back or again (`pickMovesOf`).
  const draftSetupsWere = useRef<ReadonlyArray<DraftSetup> | null>(null)
  useEffect(() => {
    const before = draftSetupsWere.current
    draftSetupsWere.current = draft?.setups ?? null
    if (before && draft && before !== draft.setups) {
      pickMovesOf(before, draft.setups, rowPicks).forEach(saveRowColor)
    }
  }, [draft, rowPicks, saveRowColor])

  const draftSetups = draft?.setups
  /** The tree's rows: setups, and each 3+2 setup's frames. */
  const tree = setups
  // Every row of the tree, in tree order, and those that hold features from one direction: the
  // frames, and each 3 axis setup.
  const folders = useMemo(() => allViews(tree), [tree])
  const frames = useMemo(
    () => folders.filter((folder) => folder.orientations.length > 0),
    [folders],
  )
  /** A setup's machine, as the workspace lists it: its name and the processes it runs. */
  const machineOf = (machineProfileId: string | undefined) =>
    partProfiles.machines.profiles.find((machine) => machine.id === machineProfileId) ?? null
  /** The workspace's stock profiles, for the part's summary: its stock by name. */
  const stockProfiles = useProfiles(stockProfileApi.list)
  /** The part's one-line summary in the tree: its stock and material, as held. */
  const partSummary = draft
    ? [
        stockInputOf(
          draft.inputs.stock.policy,
          stockProfiles.profiles.find((each) => each.id === draft.inputs.stock.profileId)?.name ??
            null,
        ).name,
        partProfiles.materials.profiles.find((each) => each.id === draft.inputs.materialId)?.name,
      ]
        .filter(Boolean)
        .join(' · ')
    : undefined
  /** Each row's one-line summary (`treeSummaries`). */
  const summaries = useMemo(
    () =>
      treeSummaries(draftSetups ?? [], {
        machine: (id) =>
          partProfiles.machines.profiles.find((machine) => machine.id === id)?.name ?? null,
      }),
    [draftSetups, partProfiles.machines.profiles],
  )
  // The open folder is the Constraints view's: in Results, the open setup stands where it would.
  const open =
    view === 'constraints' ? (folders.find((folder) => folder.id === openId) ?? null) : null
  /**
   * The open setup, or the setup of the frame open, as stated: a 3+2 one's reach is drawn round the
   * part, with its frames as its tree lists them. In Results, the saved setup Toolpath's open setup
   * was planned from, none where the plan is not of the saved setups.
   */
  /** The open row's place in the draft: its setup, and its frame where it is one. */
  const openAt = open && draft ? locate(draft.setups, open.id) : undefined
  const openSetupAt = inResults
    ? saved?.setups.find((setup) => setup.id === openResult?.fromSetup)
    : openAt?.setup
  const openTreeSetup = inResults
    ? results.tree.find((setup) => setup.id === openSetupAt?.id)
    : undefined
  /** A 3+2 setup's frames as its reach numbers them: in Results as its tree lists them. */
  const framesOnReach = (setupId: string, setup: DraftSetup) =>
    inResults
      ? (results.tree
          .find((each) => each.id === setupId)
          ?.frames.flatMap(({ id, name, orientations }) =>
            orientations.map(({ direction }) => ({ id, name, direction })),
          ) ?? [])
      : framesOf(setup)
  const reachFrames = openSetupAt ? framesOnReach(openSetupAt.id, openSetupAt) : []
  /*
    The frame open: in Plan Part the open folder; in Review Plan the frame of the open setup
    pressed, a feature's row pressing its frame.
  */
  const pressedFrame = inResults
    ? openTreeSetup?.frames.find((each) => each.id === pressedRow && each.idx === openSetup)
    : undefined
  const openFrame = inResults ? (pressedFrame?.id ?? null) : (openAt?.frame?.id ?? null)
  // What Review Plan's faces show open (`faceSetups`): the frame pressed, else Toolpath's setup.
  const openResultId = pressedFrame?.id ?? openResult?.id ?? null
  const reaching = openSetupAt?.process === '3+2' ? openSetupAt : null
  // The open setup's arrow, or every setup's — in Results, Toolpath's: one each (`arrowOf`), a 3+2
  // setup's its machine Z, the way it is held. A 3+2 setup or frame open draws none: its machine Z
  // and frames are lines on its reach (`tiltReach`). None are drawn while picking a Z axis, and every
  // setup's, with a view to choose, only under Directions (`viewerArrows`, D-88).
  const arrows = useMemo(() => {
    const shown =
      view === 'results' ? (openResult ? [openResult] : resultSetups) : open ? [open] : tree
    return shown.map(arrowOf).filter((i) => i >= 0)
  }, [tree, open, view, openResult, resultSetups, arrowOf])

  /**
   * Arrive at `target` — a folder, or none — straight from an edit: `target` opens, with
   * `selection`'s feature selected; a feature selected already stays.
   */
  const arrive = (target: string, selection: PlanSelection | null = null) => {
    setOpenId(target)
    if (selection) {
      // As its row pressed would: read from the folder's way — the feature's own, for a folder
      // the edit just added. The edit named the folder: it is not looked for again.
      const folder = folders.find((each) => each.id === target)
      const direction = featureOf(selection.tag)?.direction
      select.placeFeature(
        tagSelection(
          selection.tag,
          folder || !direction ? scopeOf(folder) : { kind: 'folder', id: target, direction },
        ),
      )
    }
  }
  /**
   * Open one of Toolpath's setups in the Results view — or none, the part active: a stock edit
   * closes, a list open stays; the part turns to face it, the camera left where it is, as for a
   * folder.
   */
  const openResultSetup = (idx: number | null) => {
    setOpenSetupState(idx)
    setOpenIdState(PART_ROW)
    setEditingStock(false)
  }
  /**
   * The part cut from this part's own body, as the drafts hold it, if any: in Plan Part, it is
   * cleared from its menu — held in that part's draft as the stock a new part takes
   * (`defaultHeldStock`: the workspace's first stock profile by name).
   */
  const stockHolder = bodies?.find((body) => body.ownPartId === part.id)?.stockFor[0]
  const holderPart = assembly?.parts.find((other) => other.id === stockHolder)
  const holderName = holderPart?.name
  // An unmarked holder has no draft to hold its stock in: it is marked first.
  const holderUnmarked = holderPart !== undefined && !partMarked(holderPart)
  const removeAsStock = async (holder: string) => {
    const stock = await stockProfileApi.list().then(defaultHeldStock, () => null)
    const why = stock
      ? holdStock(store, holder, holderName ?? 'That part', stock)
      : 'Could not read the stock settings: try again.'
    if (why) {
      refuse(why)
    }
  }
  /** How this part's shape is marked, in the assembly's tree: its checkbox, and Unmark. */
  const marking = treeSlots?.marking ?? null
  const shape = marking?.shapeOf(part.id) ?? null
  const markBox =
    marking && shape !== null ? (
      <MarkBox
        name={part.name}
        marked
        lockedTip={marking.lockedTip}
        onChange={(marked) => marking.change(shape, marked)}
      />
    ) : null
  const removeStock =
    stockHolder && stage === 'setup' && !inputsLocked ? (
      <Menu.Item
        disabled={holderUnmarked}
        onClick={() => void removeAsStock(stockHolder)}
        description={holderUnmarked ? `Mark ${holderPart.name} as a part first` : undefined}
      >
        Remove as stock for {holderName ?? 'another part'}
      </Menu.Item>
    ) : null
  const unmark =
    marking && shape !== null && marking.lockedTip === null ? (
      <Menu.Item onClick={() => marking.change(shape, false)}>
        Unmark: leave it a body, not quoted
      </Menu.Item>
    ) : null
  /** The part row's menu items of its stock and marking; null where none applies. */
  const stockActions =
    removeStock || unmark ? (
      <>
        {removeStock}
        {unmark}
      </>
    ) : null
  /** The stock its draft holds, as Apply will send it; null while its draft is read. */
  const heldPolicy = draft ? draft.inputs.stock.policy : null
  /** The part of the shape this part is cut from, as held, if it is cut from a body of its file. */
  const stockIndex =
    summary.state === 'ready'
      ? stockBodyIndexOf(draft ? heldPolicy : summary.payload.stock.policy)
      : null
  const stockPartId =
    stockIndex === null ? null : (bodies?.find((body) => body.index === stockIndex)?.partId ?? null)
  const dfmFlags = useMemo(() => dfm?.flags ?? [], [dfm])
  // What the DFM list shows and the model paints: a tool's flag folded into the features it cuts.
  const shownFlags = useMemo(() => withToolsOnFeatures(dfmFlags), [dfmFlags])
  // The toolbar's Sharp corners: what the shop's rules flag, from the stored check.
  const sharpCorners = useMemo(() => partSharpCorners(dfm), [dfm])
  /** The DFM flag of a Not machined row's feature, where it has one. */
  const flagOfRow = (row: FaceGroup) => {
    const tag = row.tag
    return tag ? dfmFlags.find((each) => each.tag?.toLowerCase() === tag.toLowerCase()) : undefined
  }
  /** What Toolpath's plan did with a Not machined row's feature: for a row roughed, not finished. */
  const whyOfRow = (row: ListRow): NotMachinedWhy =>
    row.roughedIn === undefined
      ? whyOf(
          row.tag,
          enginePlan?.setups ?? [],
          row.tag ? (featureOf(row.tag)?.direction ?? null) : null,
          {
            regions: row.faces.map((face) => face.region),
            trimmed: enginePlan?.trimmedFeatures ?? [],
          },
        )
      : { kind: 'notFinished', setup: row.roughedIn }
  /**
   * Why a Not machined row is not machined (DFM messaging DM-1, Plan mode UI MP-21), as the list
   * groups it, with its own few words.
   */
  const reasonOfRow = (row: ListRow): { reason: NotMachinedReason; detail: string | null } => {
    const why = whyOfRow(row)
    const flag = flagOfRow(row)
    const causes = causesOf(row.tag, enginePlan?.issues)
    const reason = notMachinedReason({ why, flag, causes })
    return { reason, detail: notMachinedDetail({ reason, why, flag, causes }) }
  }
  /** A tool's or a pass's features, named once each in the order it cuts them: its flag's row says them. */
  const featuresNamed = (tags: ReadonlyArray<string>): string | null => {
    const names = [...new Set(tags.map((tag) => featureOf(tag)?.label ?? 'Feature'))]
    return names.length > 0 ? names.join(', ') : null
  }
  /** The DFM flag of the selected feature, by key: its row reads picked, and its paint is lit. */
  const pickedKey =
    shownNow?.flag ??
    (selectedTag
      ? dfmFlags.find((flag) => flag.tag?.toLowerCase() === selectedTag.toLowerCase())?.key
      : undefined) ??
    null
  // The selected feature's flag as the list shows it, with its tools' hits; or the tool's picked,
  // listed under its tool though folded into its features.
  const pickedFlag =
    shownFlags.find((flag) => flag.key === pickedKey) ??
    dfmFlags.find((flag) => flag.key === pickedKey) ??
    null
  const homes = useMemo(() => featureHomes(setups), [setups])
  const holeSplits = draft?.holeSplits
  const preparationId = partRules.preparationId ?? null
  // The threads the Holes box sets, drawn on the part's holes as they are set.
  const draftThreads = draft?.threads
  const statedThreads = useMemo(
    () => ({ threads: draftThreads ?? [], preparationId }),
    [draftThreads, preparationId],
  )
  /** The thread stated on a hole, by its faces, under the part's analysis. */
  const statedOn = useMemo(
    () => statedThreadLookup(draftThreads, preparationId),
    [draftThreads, preparationId],
  )
  /*
    The part's holes as groups (D-12): in Plan Part by the folder a hole is pinned in, else ignored
    or left to Toolpath; in Review Plan by the setup Toolpath cuts it in.
  */
  const holeIndex = useMemo(() => {
    const ignored = new Set(page.constraints.done)
    const placeOf = (tag: string): string => {
      if (inResults) {
        return page.find.resultSetup(tag)?.id ?? 'unplanned'
      }
      const regions = featureOf(tag)?.regions ?? []
      const home = homes.get(tagKey(tag))
      const place = home
        ? home.id
        : regions.length > 0 && regions.every((region) => ignored.has(region))
          ? 'ignored'
          : 'open'
      // A hole taken out of its group by hand is a group of its own (D-13).
      return placeWithSplits(tag, regions, place, holeSplits ?? [], preparationId)
    }
    return holeIndexOf(features.values(), placeOf)
  }, [features, featureOf, homes, page, inResults, holeSplits, preparationId])
  // What each feature row's badge and its details say: its rules broken, and those of the tools and
  // operations that cut it (D-19, D-20). What nothing cuts, the row says itself.
  const dfmReasonsOf = (tag: string) => {
    const reasons = featureReasons(dfmFlags, tag, units)
    return reasons.length > 0 ? reasons : undefined
  }

  /** What the page changed by itself and has not said yet: said while the part is open. */
  const unsaid = useRef<Array<string>>([])
  /**
   * Mark what the page changed by itself on the folders it changed, and say it once, here or as the
   * part is next open: the change stands, undone by Undo like any edit.
   */
  const markChanged = (folders: ReadonlyMap<string, string>, said: string) => {
    setChangedBy((was) => new Map([...was, ...folders]))
    unsaid.current = [...unsaid.current, said]
  }
  useEffect(() => {
    if (active && unsaid.current.length > 0) {
      unsaid.current.forEach(announce)
      unsaid.current = []
    }
  })
  // Pins on features Toolpath says have invalid geometry are taken off by the part's host, open or
  // not (`useInvalidPinsDropped`): their folders are marked here, as they go or as the part is
  // next open.
  const pinsEditable = !locked && !inResults
  // A pin of one of the plan's trimmed features — copied in by Auto plan
  // from a plan that stated regions — is no feature of the part's: on a part with a preparationId it
  // becomes one of its folder's own features, its regions and type as the plan cut them, an edit
  // held for Apply. Without one it stays a pin, which a setupPlan states (D-39).
  const trimmedPinned = useMemo(() => {
    if (!draft || !model || !partRules.preparationId) {
      return []
    }
    const partTags = new Set(model.features.map((feature) => tagKey(feature.tag)))
    const trimmed = new Map(
      (enginePlan?.trimmedFeatures ?? []).map((feature) => [tagKey(feature.featureTag), feature]),
    )
    return draft.setups.flatMap((setup) =>
      setup.features.filter(isTagFeature).flatMap(({ tag }) => {
        const feature = trimmed.get(tagKey(tag))
        return !partTags.has(tagKey(tag)) && feature !== undefined
          ? [{ key: `${rowOfFeature(draft.setups, setup.id, { tag })}|${tagKey(tag)}`, feature }]
          : []
      }),
    )
  }, [draft, model, enginePlan, partRules.preparationId])
  // Auto plan states them so itself; this is for a draft that already held such pins. Each pin is
  // converted once: Undo or Discard putting one back is the person's say-so, and stands.
  const convertedTrimmed = useRef(new Set<string>())
  useEffect(() => {
    const pins = trimmedPinned.filter((pin) => !convertedTrimmed.current.has(pin.key))
    if (!pinsEditable || pins.length === 0) {
      return
    }
    pins.forEach((pin) => convertedTrimmed.current.add(pin.key))
    // Not the person's edit: what it marks stays.
    editDraft({ kind: 'trimmedAsOwn', trimmed: pins.map((pin) => pin.feature) })
    const converted = (count: number) =>
      count === 1
        ? 'A pin is now a custom feature, as the plan cut it'
        : `${count} pins are now custom features, as the plan cut them`
    const byFolder = new Map<string, number>()
    for (const pin of pins) {
      const id = pin.key.slice(0, pin.key.indexOf('|'))
      byFolder.set(id, (byFolder.get(id) ?? 0) + 1)
    }
    markChanged(
      new Map([...byFolder].map(([id, count]) => [id, converted(count)])),
      converted(pins.length),
    )
    // Read when what is pinned or planned changes; `editDraft` and `markChanged` are new each render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pinsEditable, trimmedPinned])
  useEffect(() => {
    if (unpinned) {
      markChanged(new Map(unpinned.folders.map((each) => [each.id, each.text])), unpinned.text)
    }
  }, [unpinned])
  /** Every feature pinned, by lower case. */
  const pinned = page.constraints.assigned
  /** Every tag Toolpath's plan cuts, by lower case: what the results view machines. */
  const machinedTags = page.results.machined
  /** The constraints over each face — pinned, ignored, or open: the paint, the coverage bar and the tray count. */
  const coverage = page.constraints.coverage
  /** The regions left to Toolpath — Toolpath Decides' — as the tree lists and the tray paints them. */
  const openRegions = useMemo(
    () => coverage?.faces.open.map((face) => face.region) ?? [],
    [coverage],
  )
  /** The faces ignored as the page shows them: those numbered by the kernel the part is read by. */
  const ignoredNow = page.constraints.done
  /*
    The plan and the part as Plan Part's region session reads them
    (`region-session.ts`), and the session itself (`useRegionSession`): what a click takes in each
    place, what's staged, the pop-up and the leave rule.
  */
  // No preparationId (D-39): a part analyzed before region plans works as main does.
  const noprep = !partRules.preparationId
  // Custom features made on an older analysis (D-44): their regions are numbered by it.
  const staleCustom = useMemo(
    () => (draft ? staleCustomOf(draft.setups, partRules.preparationId ?? null) : []),
    [draft, partRules],
  )
  const sessionWorld = useMemo((): SessionWorld => {
    const readings = (model?.features ?? []).map((feature) => ({
      key: feature.tag,
      regions: feature.regionIdxs,
      direction: featureOf(feature.tag)?.direction ?? feature.machiningDirection,
      type: feature.featureType,
      label: featureTypeLabel(feature.featureType),
      unplannable: partRules.unplannable?.(tagKey(feature.tag)) === true,
    }))
    // The tilt directions' features: only a 3+2 setup reaching them offers them (`folderReadings`).
    const tiltReadings = tiltFeatures.map((feature) => ({
      key: feature.tag,
      regions: feature.regionIdxs,
      direction: feature.machiningDirection,
      type: feature.featureType,
      label: featureTypeLabel(feature.featureType),
      tilt: true,
    }))
    // Each setup, its features each from its direction; a 3+2 setup reaching what its machine
    // tilts to.
    const sessionFolders = (draft?.setups ?? []).map((setup): SessionFrame => {
      const tilt = tiltOf(setup, partRules.maxTiltOf)
      return {
        id: setup.id,
        name: setup.name,
        direction: setup.direction,
        ...(setup.process === '3+2'
          ? {
              reaches: (direction: PlanDirection) => setupReaches(setup, tilt, direction),
              frameOf: (direction: PlanDirection) => frameNameIn(setup, direction),
            }
          : {}),
        tools: true,
        held: setup.features.map((feature, index) => {
          const direction = feature.direction ?? setup.direction
          if (isTagFeature(feature)) {
            const type = featureOf(feature.tag)?.type ?? null
            return {
              key: featureOf(feature.tag)?.tag ?? feature.tag,
              ref: { tag: feature.tag },
              regions: partRules.regionsOf(feature.tag),
              type,
              label: type !== null && type !== '' ? featureTypeLabel(type) : 'Feature',
              direction,
            }
          }
          const key = customKey(setup.id, index)
          return {
            key,
            ref: { custom: index },
            regions: feature.custom.regions,
            type: null,
            label: featureOf(key)?.label ?? 'Custom feature',
            direction,
            stale: staleCustom.some((each) => each.setupId === setup.id && each.index === index),
          }
        }),
      }
    })
    const trimmed = (enginePlan?.trimmedFeatures ?? []).map((feature) => ({
      regions: feature.regionIdxs,
      direction: featureOf(feature.featureTag)?.direction ?? feature.machiningDirection,
      type: feature.featureType,
    }))
    return {
      readings,
      tiltReadings,
      folders: sessionFolders,
      ignored: ignoredNow,
      directionName,
      preparationId: partRules.preparationId ?? null,
      trimmed,
      holeGroupOf: holeIndex.othersOf,
    }
  }, [
    model,
    tiltFeatures,
    enginePlan,
    draft,
    featureOf,
    partRules,
    ignoredNow,
    staleCustom,
    holeIndex,
  ])
  /** The session's readings by their faces: where a hole's group can be put (D-20). */
  const readingsOfFaces = useMemo(
    () => readingsByFaces(sessionWorld.readings),
    [sessionWorld.readings],
  )
  /** The part's regions, by their numbers. */
  const partRegions = useMemo(() => (model?.regions ?? []).map((region) => region.idx), [model])
  /**
   * A setup whose direction Toolpath is still analyzing has no tools yet (D-56), nor one it failed
   * to analyze (D-79). A 3+2 setup stages features from every analyzed way it reaches, whatever
   * its own's state.
   */
  const awaitsTools = useCallback(
    (setup: DraftSetup) => {
      const standing = setup.process === '3axis' ? standingOf(setup.direction) : null
      return standing === 'analyzing' || standing === 'failed'
    },
    [standingOf],
  )
  const sessionAt = useMemo((): ClickContext['at'] => {
    // Review Plan stages nothing: its trays only show (D-65).
    if (locked || !draft || inResults) {
      return { kind: 'locked' }
    }
    // A Z axis being picked takes the clicks, whatever is open (D-48, D-50).
    if (aiming || tilting) {
      return { kind: 'aim', folderId: tilting }
    }
    if (openId === OPEN_REGIONS) {
      return { kind: 'tray', tray: 'open' }
    }
    if (openId === MARK_DONE) {
      return { kind: 'tray', tray: 'ignore' }
    }
    // A folder awaiting its tools: its clicks select, as Inspect's do, rather than staging what no
    // box shows.
    const at =
      openId === PART_ROW || openId === PART_INFO ? undefined : locate(draft.setups, openId)
    if (at && awaitsTools(at.setup)) {
      return { kind: 'inspect' }
    }
    // A setup stages its features; a frame of a 3+2 setup its setup's, from the frame's direction.
    return at
      ? { kind: 'folder', id: at.setup.id, ...(at.frame ? { direction: at.frame.direction } : {}) }
      : { kind: 'inspect' }
  }, [locked, draft, inResults, openId, aiming, tilting, awaitsTools])
  /** With the part isolated, the faces drawn: a click drawing a feature crosses only these. */
  const isolatedRegions = useMemo(
    () => (isolatedTag ? new Set(partRules.regionsOf(isolatedTag)) : null),
    [isolatedTag, partRules],
  )
  /** The 3+2 setup whose features are staged, in it or in a frame of it. */
  const sessionTilted =
    sessionAt.kind === 'folder'
      ? draft?.setups.find((setup) => setup.id === sessionAt.id && setup.process === '3+2')
      : undefined
  const session = useRegionSession({
    tiltOut: sessionTilted !== undefined && tiltStandingOf(sessionTilted) !== 'analyzed',
    // A click on a face is an edit begun, as staging one is (`stagedInTiltedSetup`).
    onMiss: () => {
      if (sessionTilted) {
        ensureTilt()
      }
    },
    world: sessionWorld,
    draft,
    rules: partRules,
    at: sessionAt,
    noprep,
    editPlan,
    refuse,
    adjacency: faceGraph,
    visible: isolatedRegions,
    onTakeHolesOut: (_group, holes) => takeHolesOut(holes),
    onSelect: (candidate, region) => {
      // With the Holes box open, a click on a hole opens its group's row there instead (D-20).
      const row = holesOpen && candidate ? holesRowOf(candidate.key) : undefined
      if (row) {
        setHoleFocus((was) => ({
          ...was,
          open: new Set([...was.open, row.key]),
          reveal: { key: row.key, at: Date.now() },
        }))
        return
      }
      select.placeFeature({
        tag: candidate?.key ?? null,
        region,
        readings: candidate ? [candidate.key] : [],
        chosen: true,
      })
    },
  })
  // Rows with custom features made on an older analysis (D-44).
  const staleFolders = useMemo(
    () =>
      new Set(
        staleCustom.map((each) =>
          draft ? rowOfFeature(draft.setups, each.setupId, { custom: each.index }) : each.setupId,
        ),
      ),
    [staleCustom, draft],
  )
  /**
   * The plan spec a draft states, as the server states it on Apply (`optionsOf`): from the report's
   * own features, not the custom ones the page lists beside them. Null for a part analyzed before
   * region plans, which sends no plan spec.
   */
  const specInputs = useMemo(() => {
    const preparationId = partRules.preparationId ?? null
    if (!model || preparationId === null) {
      return null
    }
    const features = normalizePartReport(report).features.map((feature): SpecFeature => ({
      featureTag: feature.tag,
      regionIdxs: feature.regionIdxs,
      featureType: feature.featureType,
      machiningDirection: feature.machiningDirection,
    }))
    return { preparationId, features }
  }, [model, report, partRules])
  /** The plan spec the draft states: what Apply would send. */
  const draftSpec = useMemo(
    () =>
      draft && specInputs ? planSpecOf(draft, specInputs.preparationId, specInputs.features) : null,
    [draft, specInputs],
  )
  /** Pins the plan can't state, by row and tag: the server refuses Apply until they're pinned again. */
  const unstated = useMemo(
    () =>
      new Set(
        (draftSpec?.unstated ?? []).map(
          ({ setupId, tag }) =>
            `${draft ? rowOfFeature(draft.setups, setupId, { tag }) : setupId}\n${tagKey(tag)}`,
        ),
      ),
    [draftSpec, draft],
  )
  /**
   * Toolpath's refusal of the plan, clause by clause, in the page's words. A plan spec's clause that
   * names a setup marks its folder, and the row of the feature it names (D-26): its places count in
   * the spec as sent, which is the draft as applied, never the edits since. Stated threads the
   * Engine refused are one line per hole group (D-25).
   */
  const refusal = useMemo(() => {
    if (!refused) {
      return null
    }
    /** The spec as sent the clauses count in (`refusedSpecOf`). */
    const sent = saved ? refusedSpecOf(saved, specInputs) : null
    // The applied draft's own features named as its list names them (D-83).
    const savedNames = customNames(
      customView(saved, model?.features ?? []).features.filter(
        (feature) => feature.featureType === CUSTOM_TYPE,
      ),
      model?.features ?? [],
      draftTiltTypes(saved?.setups, directions.analyzed),
    )
    /** The row a sent feature is listed as, and its name: a pin by its tag, a custom one by its key. */
    const rowOf = ({ setupId, feature }: SpecSource) => {
      if ('tag' in feature) {
        return { tag: feature.tag, label: featureOf(feature.tag)?.label ?? null }
      }
      // A source is one of the applied draft's own: its setup and feature are there. Its key moves
      // with its place, which edits since may change: its regions name it.
      const tag = customKey(setupId, feature.custom)
      const own = saved?.setups.find((each) => each.id === setupId)?.features[feature.custom]
      return {
        tag,
        label: savedNames.get(tag.toLowerCase()) ?? null,
        regions: own && !isTagFeature(own) ? own.custom.regions : undefined,
      }
    }
    /** The tree row a sent feature is listed under in the applied draft: its setup, or frame. */
    const sourceRow = ({ setupId, feature }: SpecSource): string =>
      saved ? rowOfFeature(saved.setups, setupId, feature) : setupId
    const lines = mergeThreadRefusals(
      refused,
      holeIndex.groups,
      statedThreadLookup(saved?.threads, preparationId),
      units,
    )
    return lines.map((clause) => {
      if (clause.kind === 'thread') {
        return { text: clause.text, mark: null }
      }
      if (clause.kind !== 'clause' || clause.setup === undefined) {
        return {
          text: refusalClauseText(
            clause.kind === 'clause' && draft
              ? describeClause(
                  clause.text,
                  draft,
                  (tag) => featureOf(tag)?.label ?? null,
                  model?.features.map((feature) => feature.tag) ?? [],
                  refusedSpec ? 'planSpec' : 'setupPlan',
                )
              : clause,
          ),
          mark: null,
        }
      }
      const sentSetups = sent?.setups ?? []
      const setup = sentSetups[clause.setup]
      const source =
        clause.feature === undefined ? undefined : sent?.sources[clause.setup]?.[clause.feature]
      const row = source ? rowOf(source) : null
      const words = specClauseWords(
        { text: clause.text, setup: clause.setup, feature: clause.feature },
        (at) => sentSetups[at]?.name ?? null,
        row?.label ?? null,
      )
      return {
        text: words.text,
        mark: setup
          ? {
              folderId: source ? sourceRow(source) : setup.id,
              tag: row?.tag ?? null,
              regions: row && 'regions' in row ? row.regions : undefined,
              reason: words.reason,
            }
          : null,
      }
    })
  }, [
    refused,
    refusedSpec,
    saved,
    specInputs,
    draft,
    featureOf,
    model,
    directions,
    holeIndex,
    preparationId,
    units,
  ])
  const rowNotes: RowNotes = {
    also: (folderId, tag) => {
      const setupId = draft ? setupOfRow(draft.setups, folderId) : folderId
      const held = sessionWorld.folders
        .find((folder) => folder.id === setupId)
        ?.held.find((each) => tagKey(each.key) === tagKey(tag))
      return held ? alsoPinnedTo(sessionWorld, setupId, held.regions) : []
    },
    stale: (folderId) =>
      staleFolders.has(folderId) ? 'Made on an older analysis: re-create it.' : null,
    changed: (folderId) => changedBy.get(folderId) ?? null,
    staleRow: (tag) => staleCustom.some((each) => customKey(each.setupId, each.index) === tag),
    split: (tag) => splitTip(tag),
    unstated: (folderId, tag) =>
      unstated.has(`${folderId}\n${tagKey(tag)}`) ? UNSTATED_PIN : null,
    // While the page's messages say Toolpath refused the plan.
    refused: (folderId, tag) =>
      part.plan === 'failed'
        ? (refusal ?? [])
            .flatMap(({ mark }) =>
              mark?.folderId === folderId &&
              (mark.tag === null
                ? tag === null
                : tag !== null &&
                  (mark.regions && isCustomKey(tag)
                    ? sameSet(featureOf(tag)?.regions ?? [], mark.regions)
                    : tagKey(mark.tag) === tagKey(tag)))
                ? [mark.reason]
                : [],
            )
            .join(' ') || null
        : null,
  }
  /** The leave rule (D-34): true where it holds what the caller is about to do, so it stops. */
  const held = () => !inResults && (session.hold() || holdFrames())
  /** The leave rule for Add frames' list: frames staged hold the leaving, the list nudging. */
  const holdFrames = (): boolean => {
    if (framesStaged.length === 0) {
      return false
    }
    setFramesNudging(true)
    if (framesNudgeTimer.current) {
      clearTimeout(framesNudgeTimer.current)
    }
    framesNudgeTimer.current = setTimeout(() => setFramesNudging(false), 2500)
    return true
  }
  /** Take features out of a row's setup, as one undo step with the rest of the `coalesce` run. */
  const takeOut = (id: string, tags: ReadonlyArray<string>, coalesce: string) => {
    if (!draft) {
      return
    }
    const refs: Array<FeatureRef> = [
      ...customRefs(tags).map((ref) => ({ custom: ref.index })),
      ...tags.filter((tag) => !isCustomKey(tag)).map((tag) => ({ tag })),
    ]
    for (const action of takeOutActions(setupOfRow(draft.setups, id), refs)) {
      editPlan(action, { coalesce })
    }
  }
  /**
   * Take holes out of their group (D-13), one step: each a group of its own, left to Toolpath —
   * taken out of the folder it was pinned in, which the split remembers for Add back. Whether done.
   */
  const takeHolesOut = (
    holes: ReadonlyArray<{ tag: string; regions: ReadonlyArray<number> }>,
  ): boolean => {
    if (!preparationId) {
      refuse(NO_ANALYSIS_TO_SPLIT)
      return false
    }
    const coalesce = crypto.randomUUID()
    const placed = holes.map((hole) => ({ ...hole, home: homes.get(tagKey(hole.tag)) ?? null }))
    // Every folder holding a hole lets it go, not only the first: it is left to Toolpath.
    const pins = holes.flatMap((hole) => pinsOf(hole.tag))
    if (pins.length > 0) {
      const done = editPlan({ kind: 'remove', ids: [], features: pins }, { coalesce })
      if (!done || 'refused' in done) {
        if (done) {
          refuse(done.refused)
        }
        return false
      }
    }
    const taken = new Set(holes.flatMap((hole) => hole.regions))
    // Splits of an older analysis name other faces now: let go as these are written.
    return editHoleSplits(
      (splits) => [
        ...splits.filter(
          (split) =>
            split.preparationId === preparationId &&
            !split.regions.some((region) => taken.has(region)),
        ),
        ...placed.map(({ regions, home }) => ({
          regions: [...regions].sort((a, b) => a - b),
          preparationId,
          from: home?.id ?? null,
        })),
      ],
      { coalesce },
    )
  }
  /** Every setup's pin of a feature, by the tag as that setup spells it. */
  const pinsOf = (tag: string): Array<{ tag: string; setupId: string }> =>
    (draft?.setups ?? []).flatMap((setup) =>
      setup.features
        .filter(isTagFeature)
        .filter((each) => tagKey(each.tag) === tagKey(tag))
        .map((each) => ({ tag: each.tag, setupId: setup.id })),
    )
  /**
   * A hole taken out of its group back in it (D-21), one step: pinned again in the folder it was
   * taken from, and its split dropped. That folder gone, it is said, and the hole left to Toolpath;
   * pinned in a folder since, it stays there, and that is said.
   */
  const addBack = (tag: string, split: HoleSplit) => {
    const coalesce = crypto.randomUUID()
    const folder = split.from ? folders.find((each) => each.id === split.from) : undefined
    const pinnedSince = homes.get(tagKey(tag))
    if (pinnedSince) {
      sayAtPointer(`Back in its group, kept in ${pinnedSince.name}, where it was pinned since.`)
    } else if (folder && draft) {
      // A hole read from both ends goes back as the folder reads it: the other reading is refused.
      const facing = sessionWorld.folders.find(
        (each) => each.id === setupOfRow(draft.setups, folder.id),
      )
      const direction = folder.orientations[0]?.direction ?? facing?.direction
      const reading = direction && readingFacing(readingsOfFaces, split.regions, direction)
      const done = facing
        ? editPlan(pinActionOf(facing, [reading?.key ?? tag], sessionWorld), { coalesce })
        : null
      if (done && 'refused' in done) {
        refuse(done.refused)
        return
      }
    } else if (split.from) {
      sayAtPointer('The setup it was taken from is gone: back in its group, left to Toolpath.')
    }
    editHoleSplits(
      (splits) =>
        splits.filter(
          (each) =>
            each.preparationId !== split.preparationId || !sameSet(each.regions, split.regions),
        ),
      { coalesce },
    )
  }
  /** A hole taken out of its group by hand (D-13): where from, as its split mark says; null for none. */
  const splitTip = useCallback(
    (tag: string): string | null => {
      const group = holeIndex.groupOf(tag)
      const split = splitOf(featureOf(tag)?.regions ?? [], holeSplits ?? [], preparationId)
      return group && split
        ? splitNote(holeIndex, group, split, featureOf(tag)?.label ?? 'Hole', folders)
        : null
    },
    [holeIndex, featureOf, holeSplits, preparationId, folders],
  )
  /** A hole's group as its feature box says it (D-21): its holes, its pencil, where it was taken from. */
  const groupBoxOf = (tag: string, group: HoleGroup): FeatureBoxView['holes'] => {
    const split = splitOf(featureOf(tag)?.regions ?? [], holeSplits ?? [], preparationId)
    return {
      count: group.holes.length,
      // A part with no preparationId has no editing (D-39): no pencil, as a feature has none.
      onEditGroup:
        noprep || locked || inResults || group.holes.length < 2
          ? null
          : () => {
              // Edited in the setup it is pinned in (one at most), as from its row; pinned nowhere,
              // in its own box.
              const home = sessionWorld.folders.find((folder) =>
                folder.held.some((item) => tagKey(item.key) === tagKey(tag)),
              )
              editGroupFrom(group, tag, home?.id)
            },
      split: split
        ? {
            from: splitNote(holeIndex, group, split, featureOf(tag)?.label ?? 'Hole', folders),
            onAddBack: locked || inResults ? null : () => addBack(tag, split),
          }
        : null,
    }
  }
  /**
   * An edit opened from a pencil of what a folder holds (`key`): the folder opens with it
   * (workflow 6) — a 3+2 setup's in its frame, the frame facing the way it is cut from.
   */
  const editIn = (
    folderId: string,
    key: string,
    start: (frame: PlanDirection | undefined) => void,
  ) => {
    const folder = sessionWorld.folders.find((each) => each.id === folderId)
    const item = folder?.reaches
      ? folder.held.find((each) => tagKey(each.key) === tagKey(key))
      : undefined
    const frame = folder && item ? heldDirection(folder, item) : undefined
    const opens = frame ? frameIdOf(folderId, frame) : folderId
    start(frame)
    clearFeature()
    if (openId !== opens) {
      setOpenId(opens)
    } else {
      // The edit's box holds the right column: a Z axis being picked ends, as `setOpenId` ends it.
      setAiming(false)
      setTilting(null)
    }
  }
  /** A held feature opened for editing from a pencil, in its folder. */
  const editFrom = (
    folderId: string,
    feature: { key: string; ref: FeatureRef; regions: ReadonlyArray<number>; label: string },
  ) =>
    editIn(folderId, feature.key, (frame) => session.startEdit(folderId, feature, folderId, frame))
  /**
   * A hole group opened for editing from a pencil of its hole `tag` (D-21): in the folder holding
   * it, as a feature's edit is; with no `folderId`, pinned nowhere, or in a folder awaiting its
   * tools, which would drop an edit opened into it, in a box of its own where the page is.
   */
  const editGroupFrom = (group: HoleGroup, tag: string, folderId: string | undefined) => {
    if (held()) {
      return
    }
    const edit = {
      key: group.key,
      name: countedName(featureOf(tag)?.label ?? 'Hole', group.holes.length, true),
      holes: group.holes,
    }
    const setup = draft?.setups.find((each) => each.id === folderId)
    if (folderId === undefined || !setup || awaitsTools(setup)) {
      session.startGroupEdit(edit)
    } else {
      editIn(folderId, tag, (frame) => session.startGroupEdit({ ...edit, into: folderId }, frame))
    }
  }
  /** Back to Inspect, nothing open: a box's ✕, the active folder or tray pressed again. */
  const toInspect = () => {
    if (held()) {
      return
    }
    closeCard()
  }
  /** The card closed, nothing asked: after a Confirm, whose staging is not cleared yet. */
  const closeCard = () => {
    session.clearMiss()
    clearFeature()
    setOpenId(PART_ROW, undefined, false)
  }
  /** Inspect's prompt, where focus goes as a card's Confirm closes it (`closingOn`). */
  const promptHeading = useRef<HTMLHeadingElement>(null)
  /**
   * A card's Confirm (Create feature, Save, Take holes out, Ignore 2 regions…), in every card alike
   * but a Z axis's (`confirmAim`): done, the card closes; refused, it stays open. The footer goes
   * with the card: the focus it held goes to the prompt in the card's place, so the keys go on.
   */
  const closingOn = (done: () => boolean) => () => {
    if (!done()) {
      return
    }
    closeCard()
    // Once the prompt is drawn, and only where the focus went with the footer.
    requestAnimationFrame(() => {
      if (document.activeElement === document.body) {
        promptHeading.current?.focus()
      }
    })
  }
  /**
   * The faces ignored as applied: the constraints Toolpath's plan is made from, which Review Plan
   * lists — an edit held since is not the plan's yet.
   */
  const ignoredApplied = page.results.done
  /**
   * What Toolpath's plan makes of each face — machined, or not. The Results view's coverage: its
   * paint and bar, the Not machined list, the confirm checklist and the DFM check read it; null
   * before the plan is read. What the stock body leaves at shape is read from the timed run's stock
   * (`materialFree`), only while that run is the plan shown.
   */
  const resultCoverage = page.results.coverage
  /**
   * What each feature is weighed by, as the view's coverage bar weighs its faces: the selected
   * feature's kind. In Results with no plan of Toolpath's read, there is nothing of its to weigh by,
   * and the constraints are.
   */
  const byResults = inResults && enginePlan !== null
  const weighed: Weighed = useMemo(
    () =>
      byResults
        ? { machined: machinedTags, done: ignoredApplied, materialFree }
        : { assigned: pinned, done: ignoredNow },
    [byResults, machinedTags, pinned, ignoredApplied, ignoredNow, materialFree],
  )
  /** The Not machined list's rows: faces gathered under the features that would machine them. */
  const rows = results.notMachined
  /**
   * The list's rows: those, then each feature the plan roughs but never finishes, by its faces —
   * listed, not counted as not machined: its faces are cut.
   */
  const listRows: ReadonlyArray<ListRow> = useMemo(() => {
    const byRegion = facesByRegion(resultCoverage)
    const unfinished = notFinishedOf(enginePlan?.setups ?? []).flatMap(({ tag, setup }) => {
      const faces = (featureOf(tag)?.regions ?? []).flatMap((region) => {
        const face = byRegion.get(region)?.face
        return face ? [face] : []
      })
      return faces.length > 0
        ? [{ tag, faces, area: faces.reduce((sum, face) => sum + face.area, 0), roughedIn: setup }]
        : []
    })
    return [...rows, ...unfinished]
  }, [rows, resultCoverage, enginePlan, featureOf])
  /**
   * Each list row's reason and its own few words, by its place in the list. Read once per plan and
   * flags, not on each render: the page renders as the pointer moves over the part.
   */
  const rowReasons = useMemo(
    () => listRows.map(reasonOfRow),
    // `reasonOfRow` reads the plan, the flags and the features, as these say.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [listRows, enginePlan, dfmFlags, featureOf],
  )
  /** How many features each reason leaves, in the reasons' order: the tree's rows. */
  const reasonTally = useMemo(
    () =>
      NOT_MACHINED_REASONS.flatMap((reason) => {
        const count = rowReasons.filter((each) => each.reason === reason).length
        return count > 0 ? [{ reason, count }] : []
      }),
    [rowReasons],
  )
  /**
   * The same, of what nothing machines alone: what a count of features not machined says it is of.
   * What is roughed but not finished is listed beside, never counted in.
   */
  const uncutTally = reasonTally.filter(({ reason }) => reason !== 'notFinished')
  /** How many features the plan roughs but never finishes: listed after what nothing machines. */
  const unfinishedCount = listRows.length - rows.length
  /**
   * The counts' tooltip: what nothing machines, by reason, then what is roughed but not finished
   * apart, so the reasons add up to the count beside them.
   */
  const tallyTip = [
    uncutTally.length > 0 ? reasonCounts(uncutTally) : null,
    unfinishedCount > 0 ? `also ${unfinishedCount} not finished` : null,
  ]
    .filter(Boolean)
    .join('; ')
  /**
   * Two rows alike: features of one kind and one name — a hole's says its bore and depth — from one
   * direction. A face no feature includes is like nothing.
   */
  const alikeRows = (a: FaceGroup, b: FaceGroup): boolean => {
    const one = a.tag ? featureOf(a.tag) : null
    const other = b.tag ? featureOf(b.tag) : null
    if (!one || !other || one.type !== other.type || one.label !== other.label) {
      return false
    }
    return sameDirection(one.direction, other.direction)
  }
  /** The reason the tree last asked the list to show, anew each time; gone as the list closes. */
  const [reveal, setReveal] = useState<{ reason: NotMachinedReason; at: number } | null>(null)
  /**
   * What Review Plan reads at faces: the feature as the plan has it, never a reading from a direction
   * the plan does not use. Faces the plan cuts read as the features cutting them — a trimmed one as
   * the plan trimmed it. Faces nothing cuts read as the feature the Not machined list gathers them
   * under, which would machine them, then the others read from the plan's own directions; else the
   * faces alone. With no plan read, every direction's, as Plan Part reads them (`readingsFor`):
   * choosing among them is how a feature is pinned.
   */
  const planReadingAt = (at: {
    regions: ReadonlyArray<number>
    ranked?: ReadonlyArray<string>
    prefer?: string | null
  }): { tags: Array<string>; default: string | null } => {
    const every = readingsFor(at, EVERYWHERE, readingContext)
    // No plan of Toolpath's read: nothing to tell its features from another reading by.
    if (!enginePlan) {
      return every
    }
    const same = (a: string | null | undefined, b: string) =>
      a ? a.toLowerCase() === b.toLowerCase() : false
    const cut = every.tags.filter((tag) => machinedTags.has(tag.toLowerCase()))
    if (cut.length > 0) {
      const named = (tag: string | null | undefined) => cut.find((each) => same(tag, each))
      return { tags: cut, default: named(at.prefer) ?? named(every.default) ?? cut[0]! }
    }
    const row = rows.find((each) => each.faces.some((face) => at.regions.includes(face.region)))
    const planned = enginePlan.setups.flatMap((setup) => (setup.direction ? [setup.direction] : []))
    const fromPlan = every.tags.filter((tag) => {
      const direction = featureOf(tag)?.direction
      return direction !== undefined && planned.some((each) => sameDirection(each, direction))
    })
    const tags = [...(row?.tag ? [row.tag] : []), ...fromPlan.filter((tag) => !same(row?.tag, tag))]
    const preferred = tags.find((tag) => same(at.prefer, tag))
    return { tags, default: preferred ?? tags[0] ?? null }
  }
  /** The selected feature's Not machined row, where the list has it: its details say why, and the fix. */
  const selectedNotMachinedRow = selectedTag
    ? listRows.find((row) => row.tag?.toLowerCase() === selectedTag.toLowerCase())
    : undefined
  // The bar's Ignored count matches its stripe: the regions coverage reads as ignored.
  const counts = page.constraints.counts
  /** The Results view's bar: in features, as the list counts them. */
  const resultCounts = results.counts
  const list = useNotMachinedList()
  const setListHover = list.setHover
  /**
   * The pinch points drawn in the open setup: the selected feature's, where the setup leaves it
   * unmachined, and every unmachined feature's while the Not machined list is open.
   */
  const openSetupName = openResult?.name ?? null
  const pinches = useMemo(
    (): ShownPinches | null =>
      openPlanSetup
        ? {
            points: shownPinchPoints(openPlanSetup, selectedTag, list.open),
            direction: openPlanSetup.direction,
          }
        : null,
    [openPlanSetup, selectedTag, list.open],
  )
  // The tree's ask is of the list open then: closed, it goes, so the list opened again starts at its top.
  useEffect(() => {
    if (!list.open) {
      setReveal(null)
    }
  }, [list.open])
  /*
    What the model is painted by, one view at a time (`view-mode.ts`): the one chosen on the toggle,
    kept as the work moves (D-77). DFM flags and what is not machined are results, so DFM and Not
    Machined are Review Plan's alone. They load after the page opens and a recheck can change them:
    with nothing to paint, DFM waits rather than turning off.
  */
  const offeredModes = useMemo(() => viewModesOf({ results: inResults }), [inResults])
  const viewMode = useViewMode(offeredModes)
  /**
   * Whether there is a plan to paint by: Plan Part's frames, or in Review Plan Toolpath's plan
   * with what it makes of each face (`resultCoverage`), which needs the part's report too. Until
   * both are read no view has anything to paint, and Not Machined bare would read as nothing left
   * (D-66). It alone shows the view toggle, and so decides whether setups' arrows wait for
   * Directions (D-88).
   */
  const hasPlan = inResults ? enginePlan !== null && resultCoverage !== null : frames.length > 0
  const paintMode = viewMode.mode
  /** Blue under DFM (D-78), on the viewer's picks, selection and hover; elsewhere its orange. */
  const viewerTheme = useMemo(() => selectionTheme(selectionColorsOf(paintMode)), [paintMode])
  const dfmPainted = inResults && paintMode === 'dfm'
  /** Selected with the Not machined list open shows what Not Machined would (D-66). */
  const notMachinedPainted =
    inResults && (paintMode === 'notMachined' || (paintMode === 'selected' && list.open))
  /*
    As another part is made active, what was passing here goes: a flash, what the
    pointer was on — on the part, in the tree or in the list — a reading lit and a zoom asked
    for. What was open, selected and picked stays, for when this part is active again.
  */
  useEffect(() => {
    if (active) {
      return
    }
    setFlash(null)
    setHovered(null)
    setHoveredRow(null)
    setHoveredReading(null)
    setFrame(null)
    setListHover(null)
  }, [active, setListHover])
  /**
   * Opening a folder, by any way there is, closes Ignore and a stock edit; what the folder left
   * behind held stays held for Apply, and a list open stays. `then` follows once the folder is
   * open. The part turns to face it, unless `turn` is false: Ignore opening, or the part's details
   * opened at a refused input, leave the part as it was.
   */
  const setOpenId = (id: string, then?: () => void, turn = true) => {
    // Add frames' work is its card's: another card opened, or none, puts it down.
    if (id !== openId) {
      clearAddFrames()
    }
    // The picking box holds the right column (D-48): another box opened ends it.
    setAiming(false)
    setTilting(null)
    if (id !== PART_ROW) {
      setEditingStock(false)
      // Plan Part's right column shows one box (D-28): the box opened replaces the list.
      if (!inResults) {
        list.close()
      }
    }
    setOpenIdState(id)
    if (turn) {
      setHeldId(id)
    }
    then?.()
  }
  const listButton = useRef<HTMLButtonElement>(null)
  /** Put down what is picked or on, before a tool is turned on (IN-4). */
  const clearTools = () => {
    setAiming(false)
    setTilting(null)
    setPicked(new Set())
    setEditingStock(false)
  }
  /*
    As the part moves between Plan Part and Review Plan, what the tree had picked and the feature
    selected are the one view's — its readings and its kind are read by the view — and are put
    down. The Not machined list is the Results view's, so it closes with it; a stock edit is
    Constraints', and closes with that; Ignore, open in either — to edit in Plan Part, to see in
    Review Plan (D-65) — closes with both. The view chosen stays (D-77). Before the browser
    draws, so the part never shows one view's paint in the other.
  */
  const wasView = useRef(view)
  const putDownView = useEffectEvent(() => {
    setPicked(new Set())
    clearFeature()
    topFold.reset()
    // What is open is the view's own: in Results nothing is open to pin into, and Review Plan's
    // Ignore only shows, so Plan Part never opens on an Ignore it did not open (D-65): it opens on
    // the part's details, as the page does (D-28).
    setOpenIdState(view === 'constraints' ? PART_INFO : PART_ROW)
    // A Z axis picked again goes with its card: nothing is held then (D-34).
    setTilting(null)
    setHeldId(null)
    setPressedRow(null)
    if (view === 'constraints') {
      list.close()
      // Back in Plan Part from Review Plan — not on to Estimate or Quote — with no setups stated,
      // the plan just reviewed comes too: Auto plan, held, a look (`reviewed`), which holds
      // nothing up and goes on the move on. Not made as the person's edit (`edited`): the marks of
      // what the page changed by itself stay, and a refusal — edits held, say — is said nowhere.
      const action = stage === 'setup' && !locked && stateable ? fromPlanAction(true) : null
      if (action) {
        editDraft(action, { reviewed: true })
      }
    } else {
      setEditingStock(false)
    }
  })
  useLayoutEffect(() => {
    if (wasView.current === view) {
      return
    }
    wasView.current = view
    putDownView()
  }, [view])
  /**
   * Open the Not machined list: no folder or Ignore open, nothing picked, a setup open staying; at
   * a row, its feature is selected as any list row's is, else none is. The list is the Results view's —
   * what Toolpath's plan leaves — and Review Plan's alone.
   */
  const openList = (at: number | null = null) => {
    // It replaces Plan Part's box: the leave rule (D-34).
    if (held()) {
      return
    }
    setOpenIdState(PART_ROW)
    setHeldId(null)
    clearTools()
    list.show()
    if (at === null) {
      clearFeature()
    } else {
      selectListRow(listRows[at])
    }
  }
  /** Close it from its own controls: focus goes back to its button. */
  const closeList = () => {
    list.close()
    setFrame(null)
    listButton.current?.focus()
  }
  const toggleList = () => (list.open ? closeList() : openList())
  /**
   * Open a tray — Toolpath Decides, or Ignore — as the one thing on (no folder open, nothing picked
   * or selected), or close it: opened as a folder is (`setOpenId`), the part not turned.
   */
  const toggleOpenTray = () => {
    if (held()) {
      return
    }
    setOpenId(
      openTray ? PART_ROW : OPEN_REGIONS,
      () => {
        clearFeature()
        setPicked(new Set())
      },
      false,
    )
  }
  /** Open the Holes box as the one thing on, or close it, as a tray box opens (D-11). */
  const toggleHoles = () => {
    if (held()) {
      return
    }
    if (inResults) {
      openResultSetup(null)
      list.close()
    }
    setOpenId(
      holesOpen ? PART_ROW : HOLES,
      () => {
        clearFeature()
        setPicked(new Set())
        setHoleFocus(NO_HOLE_FOCUS)
      },
      false,
    )
  }
  /**
   * Ignore is edited in Plan Part alone — an ignore is a constraint; Review Plan opens it only to
   * show what is ignored, in place of a setup or the Not machined list (D-65).
   */
  const toggleIgnore = () => {
    if (held()) {
      return
    }
    if (inResults) {
      openResultSetup(null)
      list.close()
    }
    setOpenId(
      ignoreOpen ? PART_ROW : MARK_DONE,
      () => {
        clearFeature()
        setPicked(new Set())
      },
      false,
    )
  }
  /*
    What the tours' steps open, and what was shown before they did, to put back as the tour ends.
    View state only: a folder opened as its row is pressed, Selection Mode, the Not machined list, a
    setup, Review Plan's Ignore. Never over staged work, which opening another box would let go (D-34).
  */
  const tourBefore = useRef<{
    view: PlanView
    openId: string
    heldId: string | null
    mode: SelectionMode
    feature: SelectedFeature | null
    listOpen: boolean
    openSetup: number | null
    aiming: boolean
    tilting: string | null
    adding: AddTarget
    /** The setup the person added since, and the mode its card is left in: its card stays (D-90). */
    added: { id: string; mode: SelectionMode } | null
  } | null>(null)
  /** Whether Add setup's box is open because the tour's step opened it (`tourOpenedAim`). */
  const tourAimed = useRef(false)
  const rememberForTour = () => {
    if (tourBefore.current?.view !== view) {
      tourBefore.current = {
        view,
        openId,
        heldId,
        mode: session.mode,
        feature: selectedFeature,
        listOpen: list.open,
        openSetup,
        aiming,
        tilting,
        adding,
        added: null,
      }
    }
  }
  /**
   * Add setup's box open because the tour opened it, not the person: a pick in it waits for Confirm,
   * so the tour adds, asks and undoes nothing (D-90).
   */
  const tourOpenedAim = () => tourAimed.current && addingSetup
  /** The row a tour opens: the one open, else the first with region tools (D-27). */
  // A setup: every setup's card shows Selection Mode.
  const toursIn = (folder: PlanSetupView) => !folder.parentId
  const tourFolder = open && toursIn(open) ? open : folders.find(toursIn)
  /** The setup a tour shows: the one open, else the first Toolpath made. */
  const tourPlanned = allViews(results.tree).find(
    (group) => group.idx !== null && (openSetup === null || group.idx === openSetup),
  )
  const tourSetup = tourPlanned
  const canOpenTourFolder = () =>
    !inResults && !locked && tourFolder !== undefined && !isStaged(session.staged) && !editingStock
  tourView.current = {
    canOpenFolder: canOpenTourFolder,
    canCreate: () => canOpenTourFolder() && !noprep,
    openFolder: (create) => {
      if (!canOpenTourFolder() || tourFolder === undefined) {
        return
      }
      rememberForTour()
      // As its row pressed opens it: the feature box it would stand behind goes (D-28), and so does
      // a Z axis box, nothing picked in it.
      setAiming(false)
      setTilting(null)
      if (openId !== tourFolder.id || selectedFeature !== null) {
        session.clearMiss()
        select.selectFolder(tourFolder.id)
      }
      if (create && !noprep) {
        session.setMode('create')
      }
    },
    canAim: () =>
      !inResults &&
      !locked &&
      draft !== null &&
      Boolean(model) &&
      roomForSetup(draft.setups) &&
      !isStaged(session.staged) &&
      !editingStock,
    aim: () => {
      if (!tourView.current?.canAim()) {
        return
      }
      rememberForTour()
      // As Add folder opens it, for a new setup last; a tilt's box, open already, is the same box.
      if (!aiming && tilting === null) {
        tourAimed.current = true
        setMachineRefusal(null)
        setAdding({ afterId: null })
        setAiming(true)
      }
    },
    leaveAim: () => {
      // Only a box the tour opened, and never with a pick in it: that is staged work (D-34).
      if (tourOpenedAim() && !isStaged(session.staged)) {
        tourAimed.current = false
        setAiming(false)
      }
    },
    setupRow: () =>
      tourSetup
        ? partRows(part.id).querySelector(`[data-results-tree] [data-setup-row="${tourSetup.id}"]`)
        : null,
    openSetup: () => {
      if (inResults && openSetup === null && tourSetup && !editingStock) {
        rememberForTour()
        openResultSetup(tourSetup.idx)
      }
    },
    anyNotMachined: () => inResults && rows.length > 0,
    showList: (shown) => {
      if (inResults && shown !== list.open) {
        rememberForTour()
        if (shown) {
          // In Ignore's place, as its button opens it (`openList`): Review Plan's Ignore only shows.
          setOpenIdState(PART_ROW)
          list.show()
        } else {
          list.close()
        }
      }
    },
    listOpen: () => list.open,
    end: () => {
      const before = tourBefore.current
      tourBefore.current = null
      tourAimed.current = false
      if (!before || before.view !== view) {
        return
      }
      if (inResults) {
        if (openSetup !== before.openSetup) {
          openResultSetup(before.openSetup)
        }
        // Review Plan's Ignore, open to be seen (D-65), closed by a setup or the list opening.
        if (openId !== before.openId) {
          setOpenIdState(before.openId)
        }
      } else {
        // Work staged since stays where it is: going back would let it go (D-34).
        if (isStaged(session.staged)) {
          return
        }
        // A setup added since, still there, keeps its card open to work on, in place of what was
        // open before it (D-90).
        const { added } = before
        if (added && draft?.setups.some((setup) => setup.id === added.id)) {
          setOpenId(added.id)
          clearFeature()
          session.setMode(added.mode)
          return
        }
        setOpenIdState(before.openId)
        setHeldId(before.heldId)
        setAiming(before.aiming)
        setTilting(before.tilting)
        // A new setup's card as it was, the settings held on it included.
        setAdding(before.adding)
        session.setMode(before.mode)
        select.restore(before.feature)
      }
      if (list.open !== before.listOpen) {
        if (before.listOpen) {
          list.show()
        } else {
          list.close()
        }
      }
    },
  }
  /**
   * A tree row for each reason of the Not machined group, with how many features it leaves: the
   * tree says why, and the list which features.
   */
  const reasonRows: Array<PartGroupRow> = useMemo(
    () =>
      reasonTally.map(({ reason, count }) => ({
        key: reason,
        label: REASON_TITLE[reason],
        type: undefined,
        count,
        // Its features by name for its tooltip: a face no feature includes as a face, so they count up.
        features: listRows.flatMap((row, at) =>
          rowReasons[at]!.reason === reason
            ? [labelOrFace(row.tag ? featureOf(row.tag)?.label : undefined)]
            : [],
        ),
      })),
    [reasonTally, listRows, rowReasons, featureOf],
  )
  /** Open the Not machined list at a reason the tree lists, its group unfolded and brought into view. */
  const showReason = (index: number) => {
    const reason = reasonTally[index]?.reason
    // The reasons are Review Plan's, where the leave rule holds nothing back: the list opens.
    if (!reason) {
      return
    }
    if (!list.open) {
      openList()
    }
    setReveal((now) => ({ reason, at: (now?.at ?? 0) + 1 }))
  }
  /** A tree row for each region of the Ignore group: its id, under a face glyph (no feature). */
  const regionRowsOf = (regions: ReadonlyArray<number>): Array<PartGroupRow> =>
    regions.map((region) => ({
      key: String(region),
      label: regionLabel([region]),
      type: 'face',
      region,
    }))

  /**
   * Toolpath Decides' rows: the holes left to it, identical ones as one row named for the group
   * (`holesAmong`), then a row for each region no such hole has.
   */
  const openRowsOf = (regions: ReadonlyArray<number>): Array<PartGroupRow> => {
    // A hole taken out of its group is a row of its own.
    const { rows, rest } = holesAmong(
      [...features.values()],
      regions,
      (row) => holeIndex.groupOf(row.tag)?.key ?? '',
    )
    return [
      ...rows.map(({ row, tags }) => ({
        key: `holes:${row.tag}`,
        label: countedName(row.label, tags.length, true),
        type: row.type,
        tags,
        split: splitTip(row.tag),
      })),
      ...regionRowsOf(rest),
    ]
  }

  /** A hole as its datasheet draws it; null for a feature that is no hole, or one not read yet. */
  const sheetValues = inputs.sheetValues
  const drawnHoleOf = useCallback(
    (tag: string) => {
      const feature = featureOf(tag)
      return feature ? holeShapeOf(feature.type, sheetValues?.[tagKey(tag)], null) : null
    },
    [featureOf, sheetValues],
  )
  /**
   * The Holes box's rows (D-9): each group of identical holes, each hole once. Only holes their
   * datasheets draw: the box, its heading, the tray and the paint list the same.
   */
  const holesRows = useMemo(
    () =>
      holesBoxRowsOf(holeIndex, (tag) =>
        inResults ? page.find.resultSetup(tag) !== null : homes.has(tagKey(tag)),
      ).filter((row) => drawnHoleOf(row.group.holes[0]!.tag) !== null),
    [holeIndex, inResults, page, homes, drawnHoleOf],
  )
  /** How many holes the Holes box lists. */
  const holesCount = holesRows.reduce((sum, row) => sum + row.group.holes.length, 0)
  /** A group's name: "4× M6×1 tapped hole ↧12 mm". */
  const groupName = useCallback(
    (group: HoleGroup) =>
      countedName(featureOf(group.holes[0]!.tag)?.label ?? 'Hole', group.holes.length, true),
    [featureOf],
  )
  /** The Holes tray row's rows: a group each, which a press selects. */
  const holesTrayRows: Array<PartGroupRow> = holesRows.map((row) => ({
    key: `holes:${row.key}`,
    label: groupName(row.group),
    type: featureOf(row.group.holes[0]!.tag)?.type,
    tags: row.group.holes.map((hole) => hole.tag),
    split: splitTip(row.group.holes[0]!.tag),
  }))
  /** The Holes box's rows by the faces of each of their holes (`regionsKey`), the first row kept. */
  const holesRowByFaces = useMemo(() => {
    const byFaces = new Map<string, (typeof holesRows)[number]>()
    for (const row of holesRows) {
      for (const hole of row.group.holes) {
        const key = regionsKey(hole.regions)
        if (hole.regions.length > 0 && !byFaces.has(key)) {
          byFaces.set(key, row)
        }
      }
    }
    return byFaces
  }, [holesRows])
  /** The Holes box's row holding the hole with this tag, read from either way; undefined for none. */
  const holesRowOf = (tag: string) => holesRowByFaces.get(regionsKey(featureOf(tag)?.regions ?? []))

  /**
   * A click off the part (IN-19, IN-59) puts the selected feature down. A tool on — an arrow being
   * chosen — keeps the click; before the model is in, a click is nothing.
   */
  const clickOffNow = () => {
    if (picking || !model) {
      return
    }
    clearFeature()
  }
  // Forwarded as a click on the part is, so the viewer is handed one function for the page's life.
  const clickOffRef = useRef(clickOffNow)
  useLayoutEffect(() => {
    clickOffRef.current = clickOffNow
  })
  const clickOff = useCallback(() => clickOffRef.current(), [])
  /**
   * Select what a Not machined row is of — which opens the row: its feature, as any feature is
   * selected off the part, or — where no feature includes them — its first face.
   */
  const selectListRow = (of: FaceGroup | undefined) => {
    if (!of) {
      return
    }
    if (of.tag) {
      select.selectFeature(of.tag, { region: of.faces[0]!.region })
      return
    }
    select.placeFeature({
      tag: null,
      region: of.faces[0]!.region,
      readings: [],
      chosen: true,
    })
  }

  /**
   * Select an Ignore row's region, nothing edited — as a folder's feature row selects: what a click
   * there while ignoring reads (`readingsFor`, Ignore's order), the face itself where no feature
   * includes it.
   */
  const selectIgnored = (region: number) => {
    // In Plan Part a tray row is its region, shown alone.
    if (!inResults) {
      select.placeFeature({ tag: null, region, readings: [], chosen: true })
      return
    }
    const read = readingsFor({ regions: [region] }, { kind: 'ignore' }, readingContext)
    select.placeFeature({
      tag: read.default,
      region,
      readings: read.tags,
      chosen: read.tags.length < 2,
    })
  }

  /** The folder a feature is pinned in, by tag in any case, with the tag as the plan spells it. */
  const homeOf = (tag: string) => homes.get(tag.toLowerCase()) ?? null
  /** The setup Toolpath machines a feature in, as a home: the Results view's answer to `homeOf`. */
  const resultHomeOf = (tag: string) => {
    const setup = page.find.resultSetup(tag)
    return setup ? { id: setup.id, name: setup.name, tag: planTag(tag) } : null
  }
  /** Each tag as Toolpath's plan spells it, by lower case. */
  const planSpelling = useMemo(
    () =>
      new Map(
        (enginePlan?.setups ?? [])
          .flatMap((setup) => setup.actions.flatMap((action) => action.featureTags))
          .map((tag) => [tag.toLowerCase(), tag]),
      ),
    [enginePlan],
  )
  /** A tag as the plan spells it — its rows, else Toolpath's plan — which the report may spell otherwise. */
  const planTag = (tag: string) => homeOf(tag)?.tag ?? planSpelling.get(tag.toLowerCase()) ?? tag
  /** The tree's row for the selection: the selected feature where a folder lists it. */
  const treeSelection = treeSelectionOf(select.selected, folders, homeOf)
  /** A feature's direction, as the viewer numbers them; -1 for none. */
  const directionIndexOfTag = (tag: string) => {
    const feature = featureOf(tag)
    return model && feature ? directionIndexOf(model, feature.direction) : -1
  }
  /**
   * A feature's colour, as the part paints it: its row's — the setup or frame it is stated in, in
   * Review Plan the one Toolpath machines it in — else, stated nowhere, its direction's loose colour.
   */
  const colorOfTag = (tag: string) => {
    const feature = featureOf(tag)
    const setupId = inResults
      ? page.find.resultSetup(tag)?.id
      : page.find.assignmentOf(tag)?.setupId
    return feature
      ? colorOf({ direction: feature.direction, directionIndex: directionIndexOfTag(tag), setupId })
      : colorOfIndex(-1)
  }
  /** What a feature is called and drawn with; undefined for a tag the part has no feature of. */
  const lookOf = (tag: string): FeatureLook | undefined => {
    const feature = featureOf(tag)
    return feature
      ? { label: feature.label, color: cssColor(colorOfTag(tag)), profile: feature.profile }
      : undefined
  }
  const selectedDirection = selectedTag ? directionIndexOfTag(selectedTag) : -1
  /** Where the selected feature is, as the view weighs it; null for none, or one the model has not. */
  /**
   * The part's features as its details know them: the report's, then the plan's trimmed ones — which
   * the report does not list, though the plan cuts them — in the report's shape.
   */
  const detailFeatures = useMemo(
    () => [
      ...(model?.features ?? []),
      ...(enginePlan?.trimmedFeatures ?? []).map((feature) => ({
        tag: feature.featureTag,
        featureType: feature.featureType,
        machiningDirection: feature.machiningDirection,
        regionIdxs: feature.regionIdxs,
      })),
    ],
    [model, enginePlan],
  )
  const selectedModelFeature = selectedTag
    ? detailFeatures.find((feature) => feature.tag === selectedTag)
    : undefined
  const selectedWhere = selectedModelFeature
    ? whereIs(selectedModelFeature, {
        weighed,
        // Named by what it is weighed by: Toolpath's setup, or — the constraints — its folder.
        homeOf: byResults ? resultHomeOf : homeOf,
      })
    : null

  /** The constraints changed since Toolpath's results, the messages' and the checklist's word alike. */
  const resultsChanged = results.changed
  // The checklist behind a move on: the plan's own checks, and what Toolpath's plan leaves to look at.
  const confirmList = results.confirm
  /** Toolpath's refusal, clause by clause, in the person's own terms: the page's messages'. */
  const refusedClauses = refusal?.map(({ text }) => text) ?? null
  /**
   * Ask Toolpath again, from the page's messages: the quote's stream follows the job; a refusal is
   * said by the pointer. One ask at a time: a second click while the first is out is nothing.
   */
  const asking = useRef(false)
  const askToolpath = (ask: () => Promise<unknown>) => {
    if (asking.current) {
      return
    }
    asking.current = true
    setAskingToolpath(true)
    void ask()
      .then(
        () => {
          // What was shown is of the run before: read the run asked for, and the quote.
          retryResults()
          onChanged()
        },
        (err: unknown) =>
          refuse(err instanceof Error ? err.message : 'Toolpath could not take the request.'),
      )
      .finally(() => {
        asking.current = false
        setAskingToolpath(false)
      })
  }
  /**
   * Whether the part holds plan edits not yet applied — a stock body among them: its draft's, or
   * — not read yet — those kept in the browser for it.
   */
  const heldHere = draftState.state === 'ready' ? toApply : hasPlanEdits(part.id)
  /** Why an assembly's Apply was refused for this part, if it was. */
  const refusedHere = refusedPart?.partId === part.id ? refusedPart.reason : null
  /** Its edits held, marked on its row in the assembly's tree while another part is planned. */
  const heldMark = treeSlots !== null && !active && heldHere
  /** The part's marks on its tree's root row, in an assembly's tree: edits, refusal, count, pipeline. */
  const partNote = assembly ? (
    <>
      <PartRowMarks part={part} held={heldMark} refused={refusedHere} />
      {markBox}
    </>
  ) : undefined
  /**
   * The press or focus that made this part active, until its click lands: its row, read as not
   * pressed as it began, opens the part's details rather than closing them (D-28).
   */
  const claimedNow = useRef(false)
  /** Make this part the active one, as something in its subtree is pressed or focused: whether it is. */
  const claim = () => {
    const claimed = treeSlots?.activate(part.id) ?? true
    if (claimed && !active) {
      claimedNow.current = true
    }
    return claimed
  }
  // While active, a move to another part waits as opening another folder does (D-34).
  useEffect(() => {
    if (!active || !treeSlots) {
      return
    }
    treeSlots.setLeaveRule(held)
    return () => treeSlots.setLeaveRule(null)
  })
  /**
   * Whether `target` is its row's mark box (`MarkBox`): marking or unmarking the part is no work
   * in it, so never makes it active — an unmark in assembly mode opens nothing.
   */
  const onMarkBox = (target: EventTarget) =>
    target instanceof Element && target.closest('[data-mark-box]') !== null
  /**
   * As `claim`, for focus come from elsewhere in the page — a key or press moving it there, from
   * another part's rows or the panel's head or foot (Shift+Tab from its Apply). Focus from nowhere
   * — the window focused again, Back — leaves the part as it is.
   */
  const claimFocus = (event: FocusEvent<HTMLElement>) => {
    const from = event.relatedTarget
    if (from instanceof Node && from.ownerDocument.contains(from) && !onMarkBox(event.target)) {
      claim()
    }
  }
  /** A press the active part's leave rule held: it does nothing here either, its click too. */
  const heldPress = useRef(false)
  /** As `claim`, keeping where the pointer went down: where a flash is said. */
  const claimAt = (
    event: SyntheticEvent & { clientX: number; clientY: number; target: EventTarget },
  ) => {
    if (onMarkBox(event.target)) {
      return
    }
    pointer.current = { x: event.clientX, y: event.clientY }
    // A press of its own: whether it makes the part active is this press's, not the last's.
    claimedNow.current = false
    heldPress.current = !claim()
    if (heldPress.current) {
      event.preventDefault()
      event.stopPropagation()
    }
  }
  const dropHeldClick = (event: SyntheticEvent) => {
    if (heldPress.current) {
      heldPress.current = false
      event.preventDefault()
      event.stopPropagation()
    }
  }
  /**
   * The left column's tree: in a split assembly, the assembly's, this part's own tree (or, while
   * that is read, its row with `placeholder` beneath) in its place among its parts; alone, the
   * part's own, as ever. In the assembly's shell, its tree is the shell's (`TreeSlots`) and this is
   * the part's place in it; on its own, the page draws the assembly's tree, the same element
   * whether the part's is read or not, so it is not drawn afresh as the plan lands.
   */
  const inAssemblyTree = (partTree: ReactNode, placeholder?: ReactNode) =>
    treeSlots ? (
      <>
        {partTree ?? (
          <PartRow
            part={part}
            selected={active}
            onOpen={claim}
            held={heldMark}
            refused={refusedHere}
          />
        )}
        {placeholder}
      </>
    ) : assembly ? (
      <AssemblyTree
        name={part.assemblyName}
        parts={assembly.parts}
        selectedPartId={part.id}
        onOpenAssembly={assembly.onOpenAssembly}
        onOpenPart={assembly.onOpenPart}
        held={othersHeld}
        refused={refusedPart}
        placeholder={placeholder}
      >
        {partTree}
      </AssemblyTree>
    ) : (
      // A part alone: its assembly above it, pressed for the assembly's Defaults.
      <AssemblyTree
        name={part.assemblyName}
        parts={[part]}
        selectedPartId={part.id}
        assemblyActive={openId === ASSEMBLY_INFO}
        onOpenAssembly={() => {
          if (!held()) {
            select.selectFolder(null)
            setOpenId(openId === ASSEMBLY_INFO ? PART_ROW : ASSEMBLY_INFO, undefined, false)
          }
        }}
        placeholder={placeholder}
      >
        {partTree}
      </AssemblyTree>
    )
  const retryPlan = () => askToolpath(() => retryPart(part.id))
  const requestPlan = () => askToolpath(() => recalculatePartPlan(part.id))
  /**
   * Go to what a check is about: the Not machined list, or one of Toolpath's setups — the Results
   * view's, where the checklist runs. A folder is Plan Part's, which the checklist offers no Show
   * to (`showsInReview`).
   */
  /**
   * Light features together (`shownSet`), the first selected — in its setup, where one is said —
   * over anything picked before. Each call lights afresh: the tree opens them again, though folded
   * by hand since.
   */
  const showTogether = (
    tags: ReadonlyArray<string>,
    options: { in?: number; flag?: string } = {},
  ) => {
    const [first] = tags
    if (!first) {
      return
    }
    setPicked(new Set())
    select.selectFeature(first, options.in === undefined ? undefined : { in: options.in })
    setShownSet({ tags: [...tags], selected: first, flag: options.flag })
  }
  const show = (target: ShowTarget) => {
    if (target.kind === 'notMachined') {
      // The list, its first feature's row selected, and every feature it lists lit.
      const at = rows.findIndex((row) => row.tag !== null)
      openList(Math.max(at, 0))
      if (at >= 0) {
        showTogether(rows.flatMap((row) => (row.tag ? [row.tag] : [])))
      }
      return
    }
    if (target.kind === 'planned') {
      // The first setup the line finds a feature in, open; every feature the line counts lit,
      // wherever it is, the first selected there.
      openResultSetup(target.idx)
      showTogether(target.tags, { in: target.idx })
    }
  }
  /** The Shows Review Plan offers: a stated setup's is Plan Part's, so none is. */
  const showsInReview = (target: ShowTarget): boolean => target.kind !== 'setup'

  /*
    Lent to the part's status control while the page is open (D34): moved on to Review Plan from
    there, the edits held here are applied, by this page's Apply; any other move on is refused
    while they are held, and from Review Plan to Estimate asks through the checklist — whose Show
    comes back here. The part moves on to Estimate from the quote's lanes or its menu, never from
    this page; to Review Plan by Apply, or the actions bar's Review.
  */
  useLendPlanPage(
    active
      ? {
          partId: part.id,
          // Held edits are not the plan yet: the part is not moved on them. Locked, they can't be
          // applied or discarded, so they stop nothing — kept, as they are, for once it unlocks.
          // Region work staged isn't in them yet: a move from the lanes waits for it too (D-34).
          held:
            toApply && !inputsLocked
              ? UNAPPLIED
              : !inResults && isStaged(session.staged)
                ? 'Confirm or Discard first.'
                : null,
          // Only while this is the part open: never on the part going, as another is made active.
          apply:
            (toApply || othersHeld.size > 0) && !inputsLocked
              ? () =>
                  !openNow()
                    ? Promise.resolve({ kind: 'declined' })
                    : held()
                      ? Promise.reject(new PlanPageHeld('Confirm or Discard first.'))
                      : applyPlan()
              : null,
          beforeConfirm: async () => {
            if (!openNow()) {
              return false
            }
            // On to Estimate from the lanes as from Approve Plan: not on results not read yet.
            if (resultsUnread) {
              throw new PlanPageHeld(resultsUnread)
            }
            if (results.allClear) {
              return true
            }
            // Set by the checklist as it is answered.
            const shown: { target: ShowTarget | null } = { target: null }
            const go = await confirm(
              <ConfirmChecklist
                checks={confirmList}
                shows={showsInReview}
                onShow={(chosen) => (shown.target = chosen)}
              />,
            )
            if (!go && shown.target) {
              show(shown.target)
            }
            return go
          },
        }
      : null,
  )

  /** The nearest row a removed one was in that is still there: its setup, or the part. */
  const survivorOf = (id: string, gone: ReadonlySet<string>): string => {
    let at = folders.find((folder) => folder.id === id)
    while (at && gone.has(at.id)) {
      const parentId = at.parentId
      at = parentId ? folders.find((folder) => folder.id === parentId) : undefined
    }
    return at?.id ?? PART_ROW
  }
  /** The rows inside these, themselves included: what goes when they are removed. */
  const rowsWithin = (ids: ReadonlyArray<string>): Set<string> =>
    new Set(allViews(folders.filter((folder) => ids.includes(folder.id))).map((each) => each.id))

  /** Delete every setup, after asking. */
  const removeAll = async () => {
    if (held()) {
      return
    }
    const ok = await confirm(
      <Ask
        danger
        title="Delete all setups?"
        message="Every setup and frame goes with what is pinned in them, and Toolpath plans the part as it would. Undo puts them back."
        action="Delete all"
      />,
    )
    if (ok) {
      // Every setup, as the plan is now.
      editPlan((latest) => ({
        kind: 'remove',
        ids: latest.setups.map((setup) => setup.id),
      }))
      arrive(PART_ROW)
    }
  }
  const edits: PlanEdits | undefined =
    locked || !draft
      ? undefined
      : {
          onRemove: (id) => {
            if (held()) {
              return
            }
            // The open row removed, itself or with a row it is in: the nearest row it was in that
            // survives opens (FLD14).
            const gone = rowsWithin([id])
            if (refuseIf(editPlan({ kind: 'remove', ids: [id] }))) {
              return
            }
            if (gone.has(openId)) {
              arrive(survivorOf(openId, gone))
            }
          },
          onRemoveAll: () => void removeAll(),
          onMove: (id, by) => {
            refuseIf(editPlan({ kind: 'moveWithin', id, by }))
          },
          onDrop: (carried, at) => {
            const checked = tryDrop(carried, at)
            if (!checked) {
              return
            }
            if ('refused' in checked) {
              refuse(checked.refused)
              return
            }
            // Reordering within a level doesn't wait (D-34); a row dropped in a frame pins it there,
            // and a frame moved to another setup changes what holds it.
            const parentIn = (setups: ReadonlyArray<DraftSetup>, id: string) => {
              const found = locate(setups, id)
              return found?.frame ? found.setup.id : null
            }
            const reorder =
              checked.actions.every((action) => action.kind !== 'joinSetup') &&
              carried.every(
                (each) =>
                  each.kind === 'folder' &&
                  parentIn(draft.setups, each.id) === parentIn(checked.landed, each.id),
              )
            if (!reorder && held()) {
              return
            }
            // However many are carried, one step undo takes back.
            const coalesce = crypto.randomUUID()
            for (const action of checked.actions) {
              const result = editPlan(action, { coalesce })
              if (!result) {
                return
              }
              if ('refused' in result) {
                refuse(result.refused)
                return
              }
            }
            setPicked(new Set())
            // The first moved row opens (FLD29); a moved feature's frame — where it lands — opens
            // with the feature selected. Not over staged work, which opening another box throws away.
            const [lead] = carried
            if (lead !== undefined && !isStaged(session.staged)) {
              const { target, selection } = dropArrival(lead, checked.landed, at)
              arrive(target, selection)
            }
          },
          dropCheck: (carried, at) => {
            const next = tryDrop(carried, at)
            if (!next || 'refused' in next) {
              return next
            }
            // What a setup dropped on a 3+2 setup's row adds to it, read from the plan it makes.
            const join = next.actions.find((action) => action.kind === 'joinSetup')
            const before = join && draft.setups.find((setup) => setup.id === join.setupId)
            const after = join && next.landed.find((setup) => setup.id === join.setupId)
            return before && after ? { joins: joinText(before, after) } : null
          },
          onRename: (id, name) => editPlan({ kind: 'rename', id, name }),
          // A setup's or frame's colour, saved on the part (`parts.rowColors`): a 3+2 setup's
          // and its frame's facing the way it is held are one (`rowColorKey`).
          onRecolor: (id, color) => {
            const at = locate(draft.setups, id)
            if (at) {
              pickRow(rowColorKey(at.setup, at.frame?.direction), color)
            }
          },
          // A feature's regions edited from its row: its frame opens
          // with "Editing <feature>" (workflow 6). A part with no preparationId has no editing (D-39).
          onEditFeature: noprep
            ? undefined
            : (folderId, tag) => {
                if (held()) {
                  return
                }
                // A row in a frame is its setup's feature: the setup lists it.
                const setupId = setupOfRow(draft.setups, folderId)
                const folder = sessionWorld.folders.find((each) => each.id === setupId)
                const feature = folder?.held.find((each) => tagKey(each.key) === tagKey(tag))
                if (feature) {
                  editFrom(setupId, feature)
                }
              },
          // A hole group's pencil opens its edit (D-21) in the row's folder, as a feature's does;
          // none with no preparationId (D-39), as a feature's.
          onEditGroup: noprep
            ? undefined
            : (rowId, tags) => {
                const [first] = tags
                const group = first === undefined ? null : holeIndex.groupOf(first)
                if (first !== undefined && group) {
                  editGroupFrom(group, first, setupOfRow(draft.setups, rowId))
                }
              },
          // A row's ✕ takes the feature out of that frame at once (D-19); another holding it keeps it.
          onTakeOut: (id, tags) => {
            if (!held()) {
              takeOut(id, tags, crypto.randomUUID())
            }
          },
        }

  /**
   * Auto setups and Auto plan: Toolpath's plan stated as setups facing each of its setups
   * (`setupsFromPlan`) — and, with Auto plan, every feature pinned where it was planned
   * (`planFromResults`), their faces no longer ignored as any pin's — as one held edit. Offered
   * while the draft has no setups and the plan in hand is of the draft as saved, edits held or
   * not, with setups to read; null otherwise. Each of Toolpath's setups keeps the machine, crib
   * and workholding it was planned with (`madeFrom`): its stated setup's, else the part's own.
   */
  const stateable = draft?.setups.length === 0 && planIsOfApplied && resultSetups.length > 0
  /** What the plan in hand was made from, where it is of the draft as saved. */
  const madeFrom =
    planIsOfApplied && saved
      ? {
          setups: saved.setups,
          own: {
            machineProfileId: saved.inputs.machineProfileId ?? '',
            toolCrib: saved.inputs.toolCrib,
          },
        }
      : null
  /** Auto setups' or Auto plan's action, where it can be made now; null otherwise. */
  const fromPlanAction = (assignments: boolean): DraftAction | null =>
    held() || !madeFrom
      ? null
      : {
          kind: 'fromPlan',
          planned: resultSetups,
          assignments,
          idSeed: crypto.randomUUID(),
          madeFrom,
          // What the plan cut as stated by region comes in as frames' own.
          ...(assignments ? { trimmed: enginePlan?.trimmedFeatures ?? [] } : {}),
          checks: page.constraints.checkContext,
        }
  const fromPlan = (assignments: boolean) => {
    const action = fromPlanAction(assignments)
    if (!action || !draft) {
      return
    }
    // Two of Toolpath's setups joined is said as of its plan, not as of a setup of the draft's.
    const tried = applyDraftAction(draft, action, partRules)
    if ('refused' in tried && tried.refused.kind === 'directionsJoined') {
      refuse(
        'Two of Toolpath’s setups would cut one direction on the same machine, tool crib and workholding. Add the setups by hand.',
      )
      return
    }
    refuseIf(editPlan(action))
  }
  const autoFolders = stateable ? () => fromPlan(false) : null
  const autoPlan = stateable ? () => fromPlan(true) : null

  /*
    The part's own lists, under it in the tree: in Review Plan what Toolpath does not machine — a
    result, the Results tree's alone — then the faces ignored as applied, read-only; in Plan Part
    the faces ignored, held edits and all. Not machined, and Ignore in Plan Part, pressed, open
    their panel or close it; each is counted once coverage is known.
  */
  // The Holes row, where the part has holes (D-11).
  const holesGroup: Array<PartGroupView> =
    holesRows.length > 0
      ? [
          {
            kind: 'holes',
            rows: holesTrayRows,
            active: active && holesOpen,
            // Its holes, each once, not its rows: a row is a group of them.
            count: holesCount,
          },
        ]
      : []
  const resultGroups: Array<PartGroupView> = draft
    ? [
        ...holesGroup,
        {
          kind: 'notMachined',
          rows: resultCoverage ? reasonRows : null,
          active: active && list.open,
          count: rows.length,
          tip: reasonTally.length > 0 ? tallyTip : undefined,
        },
        {
          kind: 'ignored',
          rows: coverage ? regionRowsOf(ignoredApplied) : null,
          active: active && ignoreOpen,
          // View-only here: an ignore is a constraint, edited in Plan Part (D-65).
          tip: 'Ignored regions, read-only here',
        },
      ]
    : []
  const constraintGroups: Array<PartGroupView> = draft
    ? [
        ...holesGroup,
        {
          kind: 'open',
          rows: coverage ? openRowsOf(openRegions) : null,
          active: active && openTray,
        },
        {
          kind: 'ignored',
          rows: coverage ? regionRowsOf(ignoredNow) : null,
          active: active && ignoreOpen,
        },
      ]
    : []
  // Ignore is edited in Plan Part alone: Review Plan opens it to be seen, its rows select their
  // region, and nothing changes (D-65).
  const ignoreEditable = edits !== undefined && !inResults
  const tray: PartTray = {
    onToggleList: toggleList,
    onShowNotMachined: showReason,
    onToggleIgnoring:
      ignoreEditable || (inResults && ignoredApplied.length > 0) || ignoreOpen
        ? toggleIgnore
        : undefined,
    onToggleOpen: ignoreEditable || openTray ? toggleOpenTray : undefined,
    onToggleHoles: toggleHoles,
    onClearIgnored:
      ignoreEditable && ignoredNow.length > 0
        ? () => {
            if (!held()) {
              ignore.clear()
            }
          }
        : undefined,
    onShowIgnored: model
      ? (region) => {
          if (!held()) {
            selectIgnored(region)
          }
        }
      : undefined,
    onShowFeature: model
      ? (tag) => {
          if (!held()) {
            select.selectFeature(tag)
          }
        }
      : undefined,
    onUnignore: ignoreEditable
      ? (region) => {
          if (!held()) {
            ignore.unignore([region])
          }
        }
      : undefined,
    listButton,
  }

  /** What a click on a face reads in `scope` (`readingsFor`): `prefer` its default, where it is read. */
  const readAt = (pick: PartPick, scope: ReadingScope, prefer: string | null = null) =>
    readingsFor({ regions: [pick.region], ranked: pick.ranked, prefer }, scope, readingContext)

  /**
   * Where a setup dropped here lands among the setups, once it has left them: before the setup it is
   * dropped before, else after the setup of the row it is dropped on. A drop at the top is first or
   * last.
   */
  const landingFor = (
    setups: ReadonlyArray<DraftSetup>,
    at: DropAt,
    movedId: string,
  ): number | null => {
    const others = setups.filter((each) => each.id !== movedId)
    if (isTopDrop(at)) {
      return at.zone === 'first' ? 0 : others.length
    }
    const target = locate(setups, at.id)
    if (!target) {
      return null
    }
    const index = others.findIndex((each) => each.id === target.setup.id)
    return index + (at.zone === 'before' && !target.frame ? 0 : 1)
  }

  /**
   * What dropping these rows and features here makes of the plan: the actions, each made on the
   * plan the one before it made — a row landing after the one carried before it, so they keep
   * their order — and the plan they make together. Or why one of them can't land there; null for a
   * drop that does nothing, such as a row onto itself.
   */
  const tryDrop = (carried: ReadonlyArray<Carried>, at: DropAt): DropTry | null => {
    if (!draft) {
      return null
    }
    let landed = draft
    let place = at
    const actions: Array<DraftAction> = []
    for (const each of carried) {
      if (each.kind === 'row' && at.zone !== 'inside') {
        return { refused: 'Features go into a setup.' }
      }
      const action = dropAction(landed.setups, each, each.kind === 'folder' ? place : at)
      if (!action) {
        continue
      }
      const result = applyDraftAction(landed, action, partRules)
      if ('refused' in result) {
        // A setup dropped on a 3+2 setup's row, refused as no action: it states nothing to add.
        const nothing = action.kind === 'joinSetup' && result.refused.kind === 'notAnAction'
        return {
          refused: nothing
            ? nothingToJoinText(each.kind === 'folder' ? each.name : '')
            : refusalText(result.refused, {
                setups: landed.setups,
                maxTiltOf: partRules.maxTiltOf,
              }),
        }
      }
      landed = result.draft
      actions.push(action)
      // Setups dropped on a setup's row each join it; those placed land one after another.
      if (each.kind === 'folder' && action.kind !== 'joinSetup') {
        place = { id: each.id, zone: 'after' }
      }
    }
    return actions.length > 0 ? { actions, landed: landed.setups } : null
  }

  /** What a setup's machine runs: every milling process with no machine. */
  const processesOf = (setup: DraftSetup | undefined): ReadonlyArray<MachineProcess> =>
    machineOf(setup?.machineProfileId)?.processes ?? SETUP_PROCESSES

  /**
   * The action dropping a row or a feature here makes on `setups`: a setup moved, or dropped on a
   * 3+2 setup's row made its frames, or a feature moved into the setup of the row it is dropped on —
   * keeping its direction — or assigned there.
   */
  const dropAction = (
    setups: ReadonlyArray<DraftSetup>,
    carried: Carried,
    at: DropAt,
  ): DraftAction | null => {
    if (carried.kind === 'folder') {
      // Dropped inside a 3+2 setup, a setup becomes its frames; inside any other, it lands after it.
      if (
        at.zone === 'inside' &&
        setups.some((each) => each.id === at.id && each.process === '3+2')
      ) {
        // Carried among the rows picked with it, the setup dropped on stays as it is.
        return carried.id === at.id ? null : { kind: 'joinSetup', id: carried.id, setupId: at.id }
      }
      const index = dropRowOf(at) === carried.id ? null : landingFor(setups, at, carried.id)
      return index === null ? null : { kind: 'move', id: carried.id, index }
    }
    const feature = featureOf(carried.tag)
    if (!feature || isTopDrop(at)) {
      return null
    }
    const setupId = setupOfRow(setups, at.id)
    const home = assignmentOf(setups, carried.tag)
    if (home?.setupId === setupId) {
      return null
    }
    return home
      ? {
          kind: 'moveFeatures',
          features: [{ setupId: home.setupId, feature: { tag: home.tag } }],
          setupId,
        }
      : { kind: 'assignInto', tag: carried.tag, direction: feature.direction, setupId }
  }

  /** Say why an edit was refused, where it was. */
  const refuseIf = (done: EditPlanResult | null): boolean => {
    if (done && 'refused' in done) {
      refuse(done.refused)
      return true
    }
    return done === null
  }

  /** A setup's direction picked again (Pick on part) — or why not. Whether it was done. */
  const tilt = (setupId: string, direction: PlanDirection, options?: EditOptions): boolean => {
    const done = editPlan({ kind: 'setDirection', setupId, direction }, options)
    askTiltAfter(done)
    return !refuseIf(done)
  }

  // Ignore's row ✕ and Clear ignored faces.
  const ignore = ignoreChanges({ draft, editPlan, context: partRules })
  /** The plan as it is, as a reading's detail says where each feature is. */
  const now = useMemo(() => readingOf(folders, coverage), [folders, coverage])
  /** What the picker needs of the part: each reading's name and colour. */
  const pickerPart: PickerPart = {
    // A trimmed reading by its own name, as its rows read it.
    featureLabel: (tag) => featureOf(tag)?.label ?? 'Feature',
    colorOf: (tag) => cssColor(colorOfTag(tag)),
  }
  // What the page points at goes when what it points at does — an undo can take a folder back out
  // from under it (MAP62). What an open folder that goes held stays held for Apply. The selected
  // feature stays through all of it — its folder gone, it reads Open — and goes only where the
  // part's model has no such feature.
  const selectedGone = model !== null && selectedTag !== null && featureOf(selectedTag) === null
  // A folder goes only once it was there: one just added reaches `folders` a draw after it opens.
  /*
    A setup's own feature is keyed by its place among the setup's features (`customKey`), which an
    edit before it moves: the one selected is followed by its regions to its new key. Where it moved,
    the key it had names no feature, or another: the remap is what the selection follows, not that.
  */
  const selectedOwn = useRef<{ tag: string; regions: ReadonlyArray<number> } | null>(null)
  /** The selected own feature's new key where an edit moved it, its regions kept; else null. */
  const followOwn = (): string | null => {
    const ref = selectedTag ? customRef(selectedTag) : null
    const was = selectedOwn.current
    if (!selectedTag || !ref || !draft) {
      selectedOwn.current = null
      return null
    }
    const regions = featureOf(selectedTag)?.regions
    if (was?.tag === selectedTag && !(regions && sameSet(regions, was.regions))) {
      const moved = customFeaturesOf(draft.setups).find(
        (each) => each.setupId === ref.setupId && sameSet(each.regions, was.regions),
      )
      if (moved && moved.key !== selectedTag) {
        selectedOwn.current = { tag: moved.key, regions: was.regions }
        return moved.key
      }
    }
    selectedOwn.current = regions ? { tag: selectedTag, regions } : null
    return null
  }
  const seenFolders = useRef(folders)
  // `clearFeature` is new each render; all it calls are state setters.
  const clearFeatureNow = useEffectEvent(clearFeature)
  useEffect(() => {
    const was = seenFolders.current.find((folder) => folder.id === openId)
    if (was && !folders.some((folder) => folder.id === openId)) {
      // A frame that went — its last feature out, Undo, its setup turned — falls back to its setup,
      // where that stays; anything else to the part.
      const setup =
        was.parentId === null ? undefined : folders.find((folder) => folder.id === was.parentId)
      setOpenIdState(setup ? setup.id : PART_ROW)
      // Its Z axis being picked again in its card goes with it: nothing is held then (D-34).
      if (tilting === openId) {
        setTilting(null)
      }
    }
    seenFolders.current = folders
    const moved = followOwn()
    if (moved) {
      select.placeFeature({ tag: moved, region: null, readings: [moved], chosen: true })
    } else if (selectedGone) {
      clearFeatureNow()
    }
    // `followOwn` and `select` are new each render; they read what the deps say.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [folders, openId, selectedGone, draft, selectedTag])
  /** The part an Apply names as keeping the assembly in Plan Part: one of its parts, or this alone. */
  const blockerOf = (partId: string): PartSummary | null =>
    (assembly?.parts ?? [part]).find((each) => each.id === partId) ?? null
  /**
   * Apply what is held: the whole plan, once any direction asked about has been given to Toolpath,
   * so the plan never names one it does not have. Applied, the quote reads the part again: the
   * server moved it on to Review Plan with the persist, so the page shows Results as the part's
   * new stage comes back, which is said to screen readers. Applied but not moved on — another
   * part's state kept the assembly in Plan Part — or with some part's edits held back, the page's
   * messages say so (`partly`). Refused, `saveError` says why in them, the edits kept. The one
   * Apply, the button's and a move on to Review Plan's from the lanes or a menu (`movePart`): a
   * stock the button waits on refuses it, with the button's reason.
   */
  const applyPlan = async (): Promise<ApplyResult> => {
    if (applyBlocked) {
      return { kind: 'refused', reason: applyBlocked }
    }
    setRefusedPart(null)
    setPartly(null)
    const result = await apply(directionsSettled)
    if (result.kind === 'refused' && result.partId && result.partId !== part.id) {
      setRefusedPart({ partId: result.partId, reason: result.reason })
    }
    if (result.kind === 'applied') {
      const { blocked, notes = [] } = result
      // Until it changes: the part kept the assembly where it is by its state.
      const blocking = blocked ? blockerOf(blocked.partId) : null
      setPartly(
        blocked || notes.length > 0
          ? {
              blocked: blocked
                ? { ...blocked, state: blocking ? JSON.stringify(blocking.state) : null }
                : null,
              notes,
            }
          : null,
      )
      // The save moved the part on — but for a part counted 0, which leaves its assembly where it
      // is: shown in its stage at once, the summary to follow — with the inputs it applied, which
      // Review Plan reads.
      showStage(result.stage)
      // Review Plan waits for the run applied: its plan, estimate and folders read afresh, once
      // the summary names it.
      if (result.stage === 'review') {
        setAppliedAt(inputs.resultsKey)
      }
      retryResults()
      onChanged()
    }
    return result
  }
  // An Apply refused for one of the part's inputs: the part's details open, at the input.
  // Only as a refusal comes in: the page is not held at the details after.
  const openDetails = useEffectEvent(() => setOpenId(PART_INFO, undefined, false))
  useEffect(() => {
    if (refusedField) {
      openDetails()
    }
  }, [refusedField])
  /**
   * Move the part to a stage from here — through the same move the lanes and its menu make, so
   * they agree: Plan Part's Review, and Review Plan's Edit Plan (back to Plan Part)
   * and Approve Plan (on to Estimate, through the page's checklist and the without-times offer, as
   * any move forward from Review Plan). A refusal is said in the page's messages; a move made, to
   * screen readers: one between Plan Part and Review Plan as the part's stage changes (below), one
   * off the page here, unless a question on the way was answered no — the checklist put away, an
   * unsend declined — and nothing moved.
   */
  const stageOptions = useStageOptions()
  const moveTo = async (to: PartStage): Promise<boolean> => {
    setMoveError(null)
    // A question on the way answered no: set as the questions are answered.
    const answers = { stopped: false }
    const heeded =
      <T extends Array<unknown>>(ask: (...args: T) => Promise<boolean>) =>
      async (...args: T) => {
        const yes = await ask(...args)
        answers.stopped ||= !yes
        return yes
      }
    const asked = stageOptions(part.id, assembly ? 'assembly' : undefined)
    const options = {
      ...asked,
      ...(asked.planPage
        ? {
            planPage: {
              ...asked.planPage,
              beforeConfirm: heeded(asked.planPage.beforeConfirm),
            },
          }
        : {}),
      ...(asked.askUnsend ? { askUnsend: heeded(asked.askUnsend) } : {}),
      ...(asked.askUnsendPlan ? { askUnsendPlan: heeded(asked.askUnsendPlan) } : {}),
    }
    try {
      if (assembly) {
        const lead = assembly.parts.find(partMade) ?? part
        await moveAssembly({ lead, parts: assembly.parts }, to, options)
      } else {
        await movePart(part, to, options)
      }
      if (!onPlanPage(to) && !answers.stopped) {
        announce(`Moved to ${PART_STAGE_LABELS[to]}`)
      }
      onChanged()
      return true
    } catch (err) {
      setMoveError(
        err instanceof Error ? err.message : `Could not move the part to ${PART_STAGE_LABELS[to]}`,
      )
      return false
    }
  }

  /** How to get a Not machined row's feature machined: what to change, in words. */
  const adviceOfRow = (row: ListRow): string => {
    const tag = row.tag
    const direction = tag ? (featureOf(tag)?.direction ?? null) : null
    const facing = direction && draft ? page.find.assignTarget(direction) : null
    return notMachinedAdvice({
      tag,
      why: whyOfRow(row),
      flag: flagOfRow(row),
      causes: causesOf(tag, enginePlan?.issues),
      directionName: direction ? directionName(direction) : null,
      folderFacing:
        facing && draft ? (folders.find((folder) => folder.id === facing)?.name ?? null) : null,
      // Toolpath may add a setup where no setup is stated, or the plan says it may.
      mayAddFolders: draft ? draft.setups.length === 0 || draft.mayAddSetups : null,
    })
  }
  /**
   * The list's groups, a group per reason, each line's items its rows: the fix a group's features
   * share said once over them.
   */
  const listGroups: Array<RowGroup> = useMemo(
    () =>
      list.open
        ? groupNotMachined(
            listRows.map((row, at): NotMachinedEntry<number> => ({
              item: at,
              ...rowReasons[at]!,
              advice: adviceOfRow(row),
            })),
            (a, b) => alikeRows(listRows[a]!, listRows[b]!),
          )
        : [],
    // `adviceOfRow` reads the plan, the flags, the draft and its folders; `alikeRows` the features.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [list.open, listRows, rowReasons, enginePlan, dfmFlags, draft, folders, featureOf],
  )
  /** Put the plan back as applied, which Undo takes back. */
  const discardPlan = () => {
    // The top bar's Discard throws staged work away too: the leave rule doesn't stop it (D-35).
    session.discard()
    clearAddFrames()
    // A step too, as Undo is: what the last edit or Apply left marked or said is behind it.
    edited()
    discard()
  }

  /*
    A click acts once the double-click window passes — a double click only moves the centre of
    rotation — and never turns the part or opens a folder or setup. It selects what it reads, which
    the Feature section shows: the picker where it read more than one feature, else the feature's
    details. In an open folder of features, a left click pins what is not in the folder — what is
    stays, selected — and a right click takes out what is, held for Apply (`assignInto`); with
    Ignore open, a left click ignores what the panel's mode takes and a right click lets it go
    (`ignoreClick`). Anywhere else — the part's row, Review Plan, a plan that can't change — a left
    click only selects, read from every direction, and a right click is nothing. With the Not
    machined list open, a click on a face it lists opens its row too.
  */
  /**
   * The row a face nothing machines is listed under, or -1. Only those rows: a feature roughed but
   * not finished is listed by faces that are cut, which a click there reads as any cut face.
   */
  const rowOf = useCallback(
    (region: number) => rows.findIndex((row) => row.faces.some((face) => face.region === region)),
    [rows],
  )
  /**
   * The list's open row, derived: while the list is open, the selected feature's own row where it
   * holds the face it was read from; else the row that face is listed under; else the selected
   * feature's row. Features share faces: its own row first, so the line pressed is the one open.
   */
  const openRow = useMemo(() => {
    if (!list.open || !selectedFeature) {
      return null
    }
    const region = selectedFeature.region
    const tagged = (row: ListRow) =>
      row.tag !== null && row.tag.toLowerCase() === selectedTag?.toLowerCase()
    const own = listRows.findIndex(
      (row) => tagged(row) && (region === null || row.faces.some((face) => face.region === region)),
    )
    const byFace = region === null ? -1 : rowOf(region)
    const at = own >= 0 ? own : byFace >= 0 ? byFace : listRows.findIndex(tagged)
    return at >= 0 ? at : null
  }, [list.open, selectedFeature, selectedTag, listRows, rowOf])
  /** Select what a click on a face reads — from every direction in Plan Part, as the plan has it in Review Plan — nothing edited. */
  const selectFace = (pick: PartPick, prefer: string | null = null) => {
    const read = inResults
      ? planReadingAt({ regions: [pick.region], ranked: pick.ranked, prefer })
      : readAt(pick, EVERYWHERE, prefer)
    select.placeFeature({
      tag: read.default,
      region: pick.region,
      readings: read.tags,
      // One reading, or the one a list's row names: which was meant is known.
      chosen:
        read.tags.length < 2 ||
        (prefer !== null && read.default?.toLowerCase() === prefer.toLowerCase()),
    })
  }
  const pickFeatureNow = model
    ? (pick: PartPick) => {
        // The second click of a double click would only undo the first.
        if (pick.doubled) {
          return
        }
        // While a Z axis is picked, a click reads the face's own axis (D-48); a right click, nothing.
        if (picking) {
          const hidden =
            isolatedTag !== null && !partRules.regionsOf(isolatedTag).includes(pick.region)
          if (!pick.modifiers.secondary && !hidden) {
            pickAxisOf(pick.region, pick.faceAxis ?? null)
          }
          return
        }
        // Plan Part's clicks are the region session's; a right click is nothing there. Review Plan
        // only selects.
        const remove = pick.modifiers.secondary
        if (!inResults) {
          if (remove) {
            return
          }
          // Isolated, the rest of the part isn't drawn: a click on it is a click off the part.
          if (isolatedTag && !partRules.regionsOf(isolatedTag).includes(pick.region)) {
            clickOff()
            return
          }
          if (picked.size > 0) {
            setPicked(new Set())
          }
          // A 3+2 setup's card: a click adds a frame facing the face, with its feature.
          if (quickFramesSetup) {
            const readings = readAt(pick, EVERYWHERE).tags
            // The feature selected clicked again: kept as it is, its Isolate and reading too.
            if (selectedTag !== null && readings.includes(selectedTag)) {
              return
            }
            clearFeature()
            quickFrame(quickFramesSetup, pick.region, pick.faceAxis ?? null, readings)
            return
          }
          // A feature picked over a folder or tray box: a click on the part goes back, and does
          // what the mode does (Back).
          if (sessionAt.kind === 'folder' || sessionAt.kind === 'tray') {
            clearFeature()
          }
          session.click(
            pick.region,
            pick.modifiers.shift,
            pick.pointer ? { x: pick.pointer.clientX, y: pick.pointer.clientY } : pointer.current,
            pick.modifiers.alt,
            // A flat face's own direction: which reading of it a 3+2 setup's Adopt offers.
            pick.faceAxis?.kind === 'plane' ? pick.faceAxis.direction : null,
          )
          return
        }
        if (remove) {
          return
        }
        // Isolated, the rest of the part isn't drawn: a left click on it is a click off the part.
        // So too a face Not Machined hides (`isolateRegions`): nothing there is selected (D-77).
        if (
          (isolatedTag && !partRules.regionsOf(isolatedTag).includes(pick.region)) ||
          (isolateRegions && !isolateRegions.includes(pick.region))
        ) {
          clickOff()
          return
        }
        // A face the open list names is selected as its row's feature, which opens the row.
        const listed = list.open ? rowOf(pick.region) : -1
        if (picked.size > 0) {
          setPicked(new Set())
        }
        selectFace(pick, listed >= 0 ? (listRows[listed]?.tag ?? null) : null)
      }
    : undefined
  // Made again every render, since it reads most of the page. The viewer is handed one forwarder
  // to this render's, so a render that changes nothing it shows does not redraw the canvas, and a
  // click always does what the page now says — never what an earlier render did.
  // A click waits out the double-click window first (useSingleClick), which is a new function each
  // render too, so it sits behind the same forwarder.
  const pickFeatureSingly = useSingleClick(pickFeatureNow)
  const pickFeatureRef = useRef(pickFeatureSingly)
  useLayoutEffect(() => {
    pickFeatureRef.current = pickFeatureSingly
  })
  const forwardPickFeature = useCallback((pick: PartPick) => pickFeatureRef.current?.(pick), [])
  const onPickFeature = pickFeatureSingly ? forwardPickFeature : undefined
  // With the Not machined list open, a listed face under the pointer: its row, what a click opens.
  const hoverRow = list.open && hovered ? (listRows[rowOf(hovered.region)] ?? null) : null
  // What a click there would select (IN-18): what the open folder's click acts on (`pins.target`),
  // else the feature it means from every direction.
  // In Plan Part, hover lights what a click (or, Shift held, a
  // Shift-click) would take (`hoverRegions`); the pop-up open, its hovered row instead.
  const toolPreview =
    !inResults && hovered && onPickFeature && !session.choice
      ? hoverRegions(session.ctx, hovered.region, shiftHeld, altHeld)
      : null
  const preview =
    !hovered || !onPickFeature || hoverRow || !inResults
      ? null
      : planReadingAt({ regions: [hovered.region], ranked: hovered.ranked }).default
  /**
   * Isolate a Not machined row's feature: the row's is selected, drawn alone; isolated already,
   * it stops.
   */
  const isolateFromList = (tag: string, index: number) => {
    if (isolatedTag === tag) {
      select.toggleIsolate()
      return
    }
    if (selectedTag !== tag) {
      selectListRow(listRows[index])
    }
    if (!selectedFeature?.isolated) {
      select.toggleIsolate()
    }
  }

  // The features picked in the tree, a folder's being all it machines: what the model paints.
  const pickedTags = useMemo(() => {
    const lookup = lookUpRows(folders)
    return [...picked].flatMap((key) => {
      const row = parseRowKey(key)
      return row.kind === 'feature'
        ? rowTagsIn(lookup, row.setupId, row.tag)
        : allViews(folders.filter((folder) => folder.id === row.setupId)).flatMap((folder) =>
            folder.orientations.flatMap((o) => o.features.map((feature) => feature.tag)),
          )
    })
  }, [picked, folders])

  /**
   * Remove what is picked in one undoable edit: its folders deleted, its pins taken out. A pin
   * inside a folder that goes is counted with its folder. Folders are asked about first. All of it
   * or, where any of it is refused, none.
   */
  const removePicked = async () => {
    if (!draft) {
      return
    }
    const rows = [...picked].map(parseRowKey)
    const gone = rows.flatMap((row) => (row.kind === 'folder' ? [row.setupId] : []))
    // A group of identical holes' row is every hole of it, each once.
    const lookup = lookUpRows(folders)
    const featureRows = uniqueRows(
      rows.flatMap((row) =>
        row.kind === 'feature' && !gone.includes(row.setupId)
          ? rowTagsIn(lookup, row.setupId, row.tag).map((tag) => ({ ...row, tag }))
          : [],
      ),
    )
    // A folder's own features aren't pins: taken out as their ✕ takes them.
    const ownRows = featureRows.filter((row) => isCustomKey(row.tag))
    const pinnedRows = featureRows.filter((row) => !isCustomKey(row.tag))
    const removing = gone.length + featureRows.length
    if (removing === 0) {
      return
    }
    const names = gone.map(
      (id) =>
        [page.find.path(id), folders.find((folder) => folder.id === id)?.name ?? ''].find(
          (name) => name !== '',
        ) ?? 'a row',
    )
    if (gone.length > 0 && !(await confirm(removeRows(removing, names)))) {
      return
    }
    // Whether the open row goes with them: itself, or a row it is in.
    const removed = rowsWithin(gone)
    const openGoes = removed.has(openId)
    const setupOf = (row: { setupId: string }) => setupOfRow(draft.setups, row.setupId)
    const removals: Array<DraftAction> = [
      // By setup, whatever frames they are in: an own feature is named by its place in its setup's
      // list, so one setup's go together, last first.
      ...[...new Set(ownRows.map(setupOf))].flatMap((setupId) =>
        takeOutActions(
          setupId,
          customRefs(ownRows.filter((row) => setupOf(row) === setupId).map((row) => row.tag)).map(
            (ref) => ({ custom: ref.index }),
          ),
        ),
      ),
      // Together, so a folder going with its pair's parent can't be lifted into that parent's place.
      ...(gone.length > 0 || pinnedRows.length > 0
        ? [
            {
              kind: 'remove' as const,
              ids: gone,
              features: pinnedRows.map((row) => ({ tag: row.tag, setupId: setupOf(row) })),
            },
          ]
        : []),
    ]
    if (!editSteps(removals)) {
      return
    }
    setPicked(new Set())
    // The nearest row the open one was in that survives opens, or the part (FLD14).
    if (openGoes) {
      arrive(survivorOf(openId, removed))
    }
  }

  /**
   * What Delete removes (MAP60): the rows picked together; else the selected feature, unpinned
   * from its folder and still selected; else — with no feature selected — the open folder, after
   * asking.
   */
  const removeAtHand = async () => {
    if (picked.size > 0) {
      return removePicked()
    }
    const at = treeSelection
    const here =
      at && draft
        ? draft.setups.find((setup) => setup.id === setupOfRow(draft.setups, at.setupId))
        : undefined
    if (at && here && isCustomKey(at.tag)) {
      edits?.onTakeOut(at.setupId, [at.tag])
      return
    }
    const pinnedHere = (tag: string) =>
      here?.features.some((feature) => isTagFeature(feature) && tagKey(feature.tag) === tagKey(tag))
    if (at && here && pinnedHere(at.tag)) {
      // A hole of a group is the group's row: Delete takes every hole of it, as its ✕ does.
      const tags = rowTagsIn(lookUpRows(folders), at.setupId, at.tag).filter(pinnedHere)
      editPlan({
        kind: 'remove',
        ids: [],
        features: tags.map((tag) => ({ tag, setupId: here.id })),
      })
      return
    }
    // A feature selected, what is at hand is the feature — pinned nowhere — not a folder to remove.
    const openName = open ? page.find.path(open.id) : ''
    if (open && !selectedFeature && (await confirm(removeRows(1, [openName || open.name])))) {
      if (refuseIf(editPlan({ kind: 'remove', ids: [open.id] }))) {
        return
      }
      // The setup it was in opens, or — a setup — the part (FLD14).
      arrive(open.parentId ?? PART_ROW)
    }
  }

  // The keys (D-43): main's ⌘Z, ⌘⇧Z, ⌘Y and Delete, Alt+↑/↓ on the active folder, the pop-up's
  // own, and Escape backing out one step. In Plan Part, every key that changes the plan or the box
  // obeys the leave rule (D-34); Shift held lights what a Shift-click takes (D-31).
  // The part open's alone, as the key comes (`openNow`): ⌘Z undoes the part planned, never another
  // part of the assembly — nor the part going while the address moves on to another.
  useEffect(() => {
    if (!listening) {
      return
    }
    const onKey = (event: KeyboardEvent) => {
      if (!openNow()) {
        return
      }
      if (event.key === 'Shift') {
        setShiftHeld(true)
        return
      }
      if (event.key === 'Alt') {
        setAltHeld(true)
        return
      }
      // The pop-up first: Escape closes it wherever focus is.
      if (event.key === 'Escape' && !inResults && session.choice) {
        event.preventDefault()
        session.cancelChoice()
        return
      }
      const target = event.target instanceof Element ? event.target : null
      if (
        // Taken already: Escape cancelling a drag in the tree is the drag's, not the page's.
        event.defaultPrevented ||
        (target instanceof HTMLElement &&
          (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))) ||
        // A dialog, the pop-up or a menu has the keys while it is open: Escape is its, not the page's.
        // Help is not one: a tour step or a help popover (`data-tip`) leaves the keys to the page.
        document.querySelector(
          '[role="dialog"]:not([data-tip]), [role="alertdialog"], [role="menu"]',
        )
      ) {
        return
      }
      if (event.altKey) {
        // Reordering isn't on the leave rule's list.
        if (
          !inResults &&
          !locked &&
          open &&
          (event.key === 'ArrowUp' || event.key === 'ArrowDown')
        ) {
          event.preventDefault()
          refuseIf(
            editPlan({ kind: 'moveWithin', id: open.id, by: event.key === 'ArrowUp' ? -1 : 1 }),
          )
        }
        return
      }
      // Delete is Constraints', where the rows are the person's to remove; in Results it is nothing.
      // Nor on help's own buttons — a tour step's Next, a help popover's — which remove nothing.
      if (
        (event.key === 'Delete' || event.key === 'Backspace') &&
        !locked &&
        !event.repeat &&
        view === 'constraints' &&
        !target?.closest('[data-tip]')
      ) {
        event.preventDefault()
        if (!held()) {
          void removeAtHand()
        }
        return
      }
      if (event.key === 'Escape' && !inResults) {
        // A pick hidden while the plan is locked is nothing to back out of: Escape goes on past it.
        const step = escapeStep({
          ...session.staged,
          axis: picking ? session.staged.axis : null,
          feature: selectedFeature !== null || picked.size > 0,
          adding: picking,
          open:
            open !== null ||
            openTray ||
            ignoreOpen ||
            holesOpen ||
            openId === PART_INFO ||
            list.open,
        })
        if (step === 'axis' || step === 'group') {
          session.discard()
        } else if (step === 'editing') {
          session.cancelEdit()
        } else if (step === 'selection') {
          session.clearSelection()
        } else if (step === 'adopt') {
          session.clearAdopt()
        } else if (step === 'feature') {
          if (picked.size > 0) {
            setPicked(new Set())
          } else {
            clearFeature()
          }
        } else if (step === 'adding') {
          setAiming(false)
          setTilting(null)
        } else if (step === 'close' && list.open) {
          closeList()
        } else if (step === 'close') {
          session.clearMiss()
          setOpenId(PART_ROW, undefined, false)
        }
        return
      }
      if (event.key === 'Escape') {
        if (aiming) {
          setAiming(false)
        } else if (tilting) {
          setTilting(null)
        } else if (picked.size > 0) {
          setPicked(new Set())
        } else if (selectedFeature) {
          clearFeature()
        } else if (list.open) {
          closeList()
        } else if (openResult) {
          openResultSetup(null)
        } else if (ignoreOpen) {
          toggleIgnore()
        } else if (holesOpen) {
          toggleHoles()
        }
        return
      }
      // By the key's place, not its letter, so ⌘Z is ⌘Z on every keyboard layout.
      const key = event.code
      // Undo and Redo are Plan Part's, where the edits are.
      if (
        (event.metaKey || event.ctrlKey) &&
        (key === 'KeyZ' || key === 'KeyY') &&
        !event.repeat &&
        !inResults
      ) {
        event.preventDefault()
        if (!held()) {
          ;(event.shiftKey || key === 'KeyY' ? redo : undo)()
        }
      }
    }
    const onKeyUp = (event: KeyboardEvent) => {
      if (event.key === 'Shift') {
        setShiftHeld(false)
      }
      if (event.key === 'Alt') {
        setAltHeld(false)
      }
    }
    const onBlur = () => {
      setShiftHeld(false)
      setAltHeld(false)
    }
    window.addEventListener('keydown', onKey)
    window.addEventListener('keyup', onKeyUp)
    window.addEventListener('blur', onBlur)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('keyup', onKeyUp)
      window.removeEventListener('blur', onBlur)
    }
  })

  /*
    What the model is handed, built once per change to it rather than once per render, so a re-read
    of the quote that changes nothing the viewer shows leaves the canvas alone.
  */
  // Review Plan draws the run's stock, as applied; Plan Part only the stock asked for — as held,
  // applied or not — previewed where the part has a policy, and nothing of the last run's.
  // Stock is placed from the first stated setup: the held draft's, as Apply will send it — else, but
  // for a fixed box, along the last run's (`StockPreview.placed`).
  const firstHeld = draft ? firstSetupDirection(draft.setups) : null
  const stockPreview = useMemo(() => {
    if (summary.state !== 'ready') {
      return null
    }
    const policy = draft ? heldPolicy : summary.payload.stock.policy
    const placed = placedAlong(summary.payload.baseline?.stock)
    // A body of the file is no policy to place.
    return policy && policy.mode !== 'body'
      ? { policy, first: draft ? firstHeld : null, placed }
      : null
  }, [summary, draft, heldPolicy, firstHeld])
  const initialStock = useMemo(
    () =>
      summary.state !== 'ready'
        ? {}
        : inResults
          ? initialStockDisplay(summary.payload)
          : { stock: null, stockPreview },
    [summary, inResults, stockPreview],
  )
  /**
   * The held fixed box against the first folder and the part (`fixedBoxCheck`), else what the
   * preview says of any other stock (`stockPreviewNote`); Plan Part's.
   */
  const boxCheck =
    !inResults && summary.state === 'ready'
      ? (fixedBoxCheck(
          heldPolicy?.mode === 'body' ? null : heldPolicy,
          firstHeld,
          summary.payload.sizeMm,
          units,
        ) ?? stockPreviewNote(stockPreview))
      : null
  /** Why Apply waits on the stock (`PlanStanding.stockProblem`), or null. */
  const applyBlocked =
    editingStock && stockProblem !== null
      ? 'Fix the stock first'
      : boxCheck && 'applyReason' in boxCheck
        ? boxCheck.applyReason
        : null
  // An assembly's Apply made from another part, or its panel, waits on it too.
  useEffect(() => {
    store.setApplyBlock(part.id, applyBlocked)
    return () => store.setApplyBlock(part.id, null)
  }, [store, part.id, applyBlocked])
  // So does its region work staged (the leave rule, D-34).
  const staged = isStaged(session.staged)
  useEffect(() => {
    store.setStaged(part.id, staged)
    return () => store.setStaged(part.id, false)
  }, [store, part.id, staged])
  /*
    The right column's top box: folded unless the part or a folder is being worked on, and folded
    for a feature, in Plan Part and Review Plan alike. Review Plan's part opens at once, for its DFM
    flags. Held open where folding would hide what is being done or said: Plan Part's Ignore is
    walked with the Feature section beside it (Review Plan's only shows, D-65), and a stock edit, a
    refused input or a problem to read stays in sight.
  */
  const topFold = useLevelFold({
    level: openId,
    feature: selectedFeature,
    partOpen: inResults,
    held:
      (ignoreOpen && !inResults) ||
      editingStock ||
      refusedField !== null ||
      (boxCheck !== null && 'problem' in boxCheck),
  })
  /** The part's row in either tree pressed: the part asked for, even with nothing to move to. */
  const openPartRow = () => {
    select.selectFolder(null)
    topFold.openLevel(PART_ROW)
  }
  // The rows picked together in the tree, else the selected feature: drawn in the viewer's
  // selection style. Under it, the session's paint (`overlay`) has the selected feature orange in
  // every view but DFM's blue (D-69, D-78); Review Plan outlines it as well.
  const selectionTags = useMemo(
    () =>
      picked.size > 0
        ? pickedTags
        : shownTags
          ? [...shownTags]
          : selectedTag && inResults
            ? [selectedTag]
            : [],
    [picked, pickedTags, shownTags, selectedTag, inResults],
  )
  // The viewer reads tags from the report, which lists no trimmed feature and no folder's own: those
  // are lit by their own faces (`pickedRegions`), the rest by tag.
  const viewerSelection = useMemo(() => {
    const tags = selectionTags.filter((tag) => !isTrimmed(tag) && !isCustomKey(tag))
    return tags.length > 0 ? tags : undefined
  }, [selectionTags, isTrimmed])
  const unreadSelection = useMemo(() => {
    const regions = selectionTags.flatMap((tag) =>
      isCustomKey(tag)
        ? (featureOf(tag)?.regions ?? [])
        : isTrimmed(tag)
          ? partRules.regionsOf(tag)
          : [],
    )
    return regions.length > 0 ? regions : null
  }, [selectionTags, isTrimmed, partRules, featureOf])
  // The DFM view's flags, the selected feature's lit; and the selected feature in the selection
  // orange only where it is open, left to Toolpath. Pinned, machined, ignored or Not machined, it
  // keeps any colour it is painted, under the selection style. The plan's own
  // colouring is face by face (`regionHighlights`).
  const selectedOpen = selectedWhere?.kind === 'open'
  // A trimmed tag the viewer cannot read paints by its own faces (`splitDfmPaint`), never its
  // origin's, and its selection is lit as picked.
  const dfmPainting = useMemo(
    () =>
      splitDfmPaint(dfmPainted ? dfmPaint(shownFlags, pickedFlag) : [], isTrimmed, (tag) =>
        partRules.regionsOf(tag),
      ),
    [dfmPainted, shownFlags, pickedFlag, isTrimmed, partRules],
  )
  const highlights = useMemo(
    () => [
      ...dfmPainting.byTag,
      ...(selectedTag && selectedOpen && inResults && !isTrimmed(selectedTag)
        ? [{ tag: selectedTag, color: SELECTED_COLOR, weight: 1 }]
        : []),
    ],
    [dfmPainting, selectedTag, selectedOpen, inResults, isTrimmed],
  )
  const explodeRuleTags = useMemo(() => ruleFeatureTagsOf(shownFlags), [shownFlags])
  const explodeRuleHighlights = useMemo(() => dfmPaint(shownFlags, null), [shownFlags])
  // The flags land with the accepted run's times. While a replan is in flight, the plan in hand is
  // the new run's and the flags are still of the run before, so there is nothing to explode.
  const acceptedRun = summary.state === 'ready' ? (summary.payload.artifactRun ?? null) : null
  const acceptedPlanId = acceptedRun?.planId ?? null
  const acceptedJobId = acceptedRun?.jobId ?? null
  const explodePlan = useMemo(() => {
    const ofAcceptedRun =
      enginePlan?.planId === acceptedPlanId && enginePlan.jobId === acceptedJobId
    const planned =
      inResults && dfm && !dfm.stale && ofAcceptedRun
        ? explodePlanOf(enginePlan, resultSetups, colorOf)
        : null
    // Ignored faces only: as under direction colours, Not machined red is the DFM view's.
    return planned && resultCoverage
      ? {
          ...planned,
          regionHighlights: facePaints(
            shownFaces({
              faces: resultCoverage.faces,
              setups: [],
              openId: null,
              uncovered: false,
            }),
            colorOf,
            false,
          ),
        }
      : planned
  }, [
    inResults,
    dfm,
    enginePlan,
    acceptedPlanId,
    acceptedJobId,
    resultSetups,
    colorOf,
    resultCoverage,
  ])
  const inspectExplodedRef = useRef(selectFace)
  useLayoutEffect(() => {
    inspectExplodedRef.current = selectFace
  })
  const inspectExplodedFeature = useCallback(
    (pick: PartPick) => inspectExplodedRef.current(pick, pick.best),
    [],
  )
  // The exploded part's Plan and Rules: Rules is the DFM view, so its switch is the toggle's; off
  // goes to Selected (D-75).
  const chooseView = viewMode.choose
  const explodeByRules = useMemo(
    () =>
      inResults
        ? {
            on: paintMode === 'dfm',
            onToggle: () => chooseView(paintMode === 'dfm' ? 'selected' : 'dfm'),
          }
        : undefined,
    [inResults, paintMode, chooseView],
  )
  /*
    The frame whose row in the tree the pointer is on, and its 3+2 setup: its line stands out while
    it is, as a 3 axis setup's arrow bounces. With no reach drawn, its setup's whole reach is drawn
    for it, no arrow bouncing: the frame's line on the dome, not an arrow. None while picking a Z
    axis, as no arrow bounces then.
  */
  const hoveredFrameId =
    !picking && hoveredRow?.kind === (inResults ? 'frame' : 'folder') && 'id' in hoveredRow
      ? hoveredRow.id
      : null
  const hoveredSetup =
    hoveredFrameId === null
      ? undefined
      : inResults
        ? saved?.setups.find(
            (setup) =>
              setup.process === '3+2' &&
              results.tree
                .find((each) => each.id === setup.id)
                ?.frames.some((frame) => frame.id === hoveredFrameId),
          )
        : (() => {
            const at = draft ? locate(draft.setups, hoveredFrameId) : undefined
            return at?.frame && at.setup.process === '3+2' ? at.setup : undefined
          })()
  /*
    The arrow of the folder — in Results, the setup or frame — the pointer is on in the tree: drawn
    while it is, and bouncing, so the row and the way it faces read as one. None while picking a Z
    axis, nor while a 3+2 setup or frame is open, its reach drawn in place of arrows, nor for a 3+2
    setup's frame: its line on the reach stands out instead (`hoveredAt`, `reachHovered`).
  */
  const bouncingArrow = (() => {
    // A 3+2 setup's frame: its line on its reach stands out instead (`reachHovered`).
    if (picking || reaching || !hoveredRow || hoveredSetup) {
      return null
    }
    // A frame's its own way, as in Plan Part, not its setup's machine Z.
    const folder =
      inResults && hoveredRow.kind === 'setup'
        ? resultSetups.find((setup) => setup.idx === hoveredRow.idx)
        : inResults && hoveredRow.kind === 'frame'
          ? allViews(results.tree).find((each) => each.id === hoveredRow.id)
          : !inResults && hoveredRow.kind === 'folder'
            ? folders.find((each) => each.id === hoveredRow.id)
            : undefined
    const index = folder ? arrowOf(folder) : -1
    return index >= 0 ? index : null
  })()
  /*
    The Z axis picked: the part's direction it means (D-49), and the
    folder already facing it (D-52) — for a tilt, another than the one tilted.
  */
  /**
   * A frame's tool direction being picked: a new empty frame of a 3+2 setup (Add frame), or an empty
   * frame turned (its Pick on part); null for a setup's.
   */
  const frameAim = ((): { setup: DraftSetup; frame: PlanDirection | null } | null => {
    if (!draft) {
      return null
    }
    if (tilting) {
      const at = locate(draft.setups, tilting)
      return at?.frame ? { setup: at.setup, frame: at.frame.direction } : null
    }
    const setup =
      aiming && 'frameOf' in adding
        ? draft.setups.find((each) => each.id === adding.frameOf)
        : undefined
    return setup ? { setup, frame: null } : null
  })()
  // A frame may be cut from a tilt direction of the part's too, which no setup is held along.
  const aimMatch =
    session.axis && model
      ? matchDirection(
          frameAim
            ? [...model.candidateDirections, ...(model.tiltDirections ?? [])]
            : model.candidateDirections,
          pickedDirection(session.axis),
        )
      : null
  /** The edit a frame's direction picked makes: an empty frame turned, or a new empty one (D-48). */
  const frameAimAction = (
    { setup, frame }: NonNullable<typeof frameAim>,
    direction: PlanDirection,
  ): DraftAction =>
    frame
      ? { kind: 'setFrameDirection', setupId: setup.id, from: frame, to: direction }
      : { kind: 'addFrame', setupId: setup.id, direction }
  /** The setup a new one goes after, copying it; null for last. */
  const addingAfter = 'afterId' in adding ? adding.afterId : null
  /**
   * The setup Add setup makes, while its Z axis is picked, and the settings held on its card it
   * takes on the draft as it is now (`previewNewSetup`); null where no setup can be added.
   */
  const newSetup = useMemo(
    () =>
      addingSetup && draft
        ? previewNewSetup(
            draft,
            { id: AIMED, afterId: addingAfter, settings: adding.settings ?? [] },
            partRules,
          )
        : null,
    [addingSetup, draft, adding, addingAfter, partRules],
  )
  /** The settings held on a new setup's card, made with it (D-90): none for anything else. */
  const heldSettings = newSetup?.settings ?? []
  /**
   * Every edit a Z axis picked makes, in one step (D-48): a frame's (`frameAimAction`), a setup's
   * direction picked again (`tilting`), or a new setup with the settings held on its card
   * (`newSetupSteps`); `id` names what it adds.
   */
  const aimActions = (direction: PlanDirection, id: string): Array<DraftStep<PlanDraft>> =>
    frameAim
      ? [frameAimAction(frameAim, direction)]
      : tilting
        ? [{ kind: 'setDirection', setupId: tilting, direction }]
        : newSetupSteps(draft?.setups ?? [], {
            id,
            afterId: addingAfter,
            settings: heldSettings,
            direction,
          })
  /**
   * The row facing a direction already (D-52), as the picked edit tried on the draft finds it: a
   * direction is cut once in each group of setups on one machine, crib and workholding. Snapped to the part's own
   * directions first (`aimMatch`), so one a hair off is the same.
   */
  const facingAlready = useCallback(
    (direction: PlanDirection): { id: string; name: string } | null => {
      if (!draft) {
        return null
      }
      // A frame's: the frame of its setup within 0.1° of it, another than the one turned.
      if (frameAim) {
        const frames = frameDirectionsOf(frameAim.setup)
        const { index } = matchDirection(frames, direction)
        const turned = frameAim.frame
        const at = frames[index]
        return at && !(turned && sameDirection(at, turned))
          ? { id: frameIdOf(frameAim.setup.id, at), name: `Frame ${index + 1}` }
          : null
      }
      // A pick within 0.1° of a setup's own way is that way (`matchDirection`): one a hair off
      // would be a second token for it, which the plan, comparing bit for bit, would take.
      const known = draft.setups.map((each) => each.direction)
      const snapped = matchDirection(known, direction)
      const way = snapped.index >= 0 ? snapped.direction : direction
      const tried = tryActions(draft, aimActions(way, 'aim-probe'), partRules)
      const why = 'refused' in tried ? tried.refused : null
      return why?.kind === 'directionTaken' || why?.kind === 'directionsJoined' ? why.setup : null
    },
    // `aimActions` reads what is picked for, which these name, and the settings held with it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [draft, tilting, adding, partRules, frameAim, newSetup],
  )
  const aimTaken = aimMatch ? facingAlready(aimMatch.direction) : null
  /**
   * The Z axis being picked as its row shows it (`AimRow`), in `color` once picked: with `prompt`
   * in a box of its own, or in a card, where an axis picked again shows the one it has (`current`)
   * till a face is picked.
   */
  const aimRow = (
    rowLabel: string,
    color: string | undefined,
    prompt = false,
    current?: PlanDirection,
  ) => (
    <AimRow
      rowLabel={rowLabel}
      direction={aimMatch && session.axis ? pickLabel(session.axis) : null}
      color={color}
      onFlip={session.flipAxis}
      miss={session.axisMiss}
      // Opening it ends the picking (`setOpenId`).
      taken={aimTaken ? { name: aimTaken.name, onOpen: () => setOpenId(aimTaken.id) } : null}
      nudging={session.nudging}
      prompt={prompt}
      current={current ? directionName(current) : undefined}
    />
  )
  /** The footer of a Z axis being picked, for what it is picked for. */
  const aimFooterFor = (aim: AimFor) =>
    aimFooter(aim, session.axis !== null, aimTaken?.name ?? null)
  /**
   * The draft as Confirm would make it from the Z axis picked (`aimActions`), a row it adds under
   * `AIMED`: null before a pick, or where the plan refuses it. Worked out once a pick, not on every
   * render (a hover).
   */
  const aimedDraft = useMemo(
    () => {
      if (!draft || !aimMatch) {
        return null
      }
      const tried = tryActions(draft, aimActions(aimMatch.direction, AIMED), partRules)
      return 'refused' in tried ? null : tried.draft
    },
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- `aimMatch` and `aimActions` are new each render; they read the pick, the model, what it is picked for and the settings held, which these name
    [draft, session.axis, model, tilting, adding, aiming, partRules, newSetup],
  )
  /**
   * The colour the picked direction gives the row it makes or turns, as the card shows it while it
   * is picked (D-56): the row's own once it is in (`rowColorsOf` of the setups as they would be,
   * `aimedDraft`) — a new setup's, a new or turned frame's, or a setup turned — the picks as they would
   * follow it (`pickMovesOf`).
   */
  const aimColor = (() => {
    if (!draft || !aimedDraft || !aimMatch) {
      return null
    }
    const after = aimedDraft.setups
    const moved = pickMovesOf(draft.setups, after, rowPicks).reduce(withPickMove, rowPicks)
    const aimedSetup = frameAim ? after.find((setup) => setup.id === frameAim.setup.id) : undefined
    const key = aimedSetup ? rowColorKey(aimedSetup, aimMatch.direction) : (tilting ?? AIMED)
    return (
      rowColorsOf(
        after.map(rowSetupFrom),
        { ...picks, rows: moved },
        DIRECTION_COLORS,
        directionIndex,
      ).get(key) ?? null
    )
  })()
  /** `aimColor` as CSS: the colour a box or card being picked in is drawn in. */
  const aimCss = aimColor !== null ? cssColor(aimColor) : undefined
  // After confirmation, draw the open folder's direction while Toolpath has no arrow for it: never a
  // frame's, a 3+2 setup's, whose reach is drawn instead.
  const openPending =
    !picking && !open?.isFrame && open?.orientations[0] && open.orientations[0].directionIndex < 0
      ? open.orientations[0]
      : null
  /**
   * The 3+2 setup whose card is open, where a click on the part adds frames (in place of Selection
   * Mode); null elsewhere, on a plan that can't change, or while an edit is open.
   */
  const quickFramesSetup = (() => {
    // An edit open (a feature's or a hole group's) takes the clicks, as Create/Edit does.
    if (locked || inResults || !draft || picking || session.editing || session.group) {
      return null
    }
    const at = locate(draft.setups, openId)
    return at && !at.frame && at.setup.process === '3+2' ? at.setup : null
  })()
  /** The frames staged on the open 3+2 setup's card; none elsewhere. */
  const framesStaged =
    quickFramesSetup && stagedFrames.setupId === quickFramesSetup.id ? stagedFrames.frames : []
  /** A staged frame's key on Add frames' list: its direction, or the setup it moves in. */
  const stagedKey = (frame: StagedFrame): string =>
    frame.kind === 'setup' ? frame.setupId : JSON.stringify(frame.direction)
  /** The way of the frame shown from Add frames on the open 3+2 setup's card; null for none. */
  const frameShownWay = (() => {
    if (!quickFramesSetup || !draft || shownFrame?.setupId !== quickFramesSetup.id) {
      return null
    }
    const staged = framesStaged.find((frame) => stagedKey(frame) === shownFrame.key)
    if (staged) {
      return staged.kind === 'drop' ? null : stagedDirection(staged, draft.setups)
    }
    return (
      frameDirectionsOf(quickFramesSetup).find(
        (direction) => JSON.stringify(direction) === shownFrame.key,
      ) ?? null
    )
  })()
  /** The setup shown from Move Setups to Frames on the open 3+2 setup's card; null for none. */
  const joinShown =
    quickFramesSetup &&
    shownJoin?.setupId === quickFramesSetup.id &&
    draft?.setups.some((each) => each.id === shownJoin.id)
      ? shownJoin.id
      : null
  // While a Z axis is picked (Add setup, Add frame, Pick on part): the way picked, as soon as a face
  // is clicked, in the colour the box shows, Flip turning it.
  /**
   * A 3+2 setup card's Add frames: the frames it has (Edit, Remove), those staged, each named as it
   * will be once added, the prompt for a face a setup already faces, and the 3 axis setups with
   * features it can take in as frames — `within` the draft, or as its machine Z picked would make it.
   */
  const addFramesOf = (setup: DraftSetup, within: PlanDraft | null = draft): AddFramesView => {
    // Its frames as `within` has them: a machine Z picked again turns them too (`setDirection`).
    const framed = within?.setups.find((each) => each.id === setup.id) ?? setup
    const preview = within
      ? tryActions(within, stagedActions(framesStaged, setup.id), partRules)
      : null
    const landed = preview && 'draft' in preview ? preview.draft : within
    const after = landed?.setups.find((each) => each.id === setup.id)
    const setups = within?.setups ?? []
    // Each frame in its row's colour, those listed as they will be once added (`rowColorIn`).
    const colorFor = (direction: PlanDirection) =>
      cssColor(rowColorIn(landed?.setups ?? setups, setup.id)(direction))
    const existing = frameDirectionsOf(framed).map((direction, index) => {
      const held = locate(setups, frameIdOf(setup.id, direction))?.frame?.features.length ?? 0
      return {
        key: JSON.stringify(direction),
        name: `Frame ${index + 1}`,
        detail: held === 0 ? 'no features' : plural(held, 'feature'),
        color: colorFor(direction),
        dropping: dropping(framesStaged, direction),
        shown: frameShownWay !== null && sameDirection(frameShownWay, direction),
      }
    })
    const rows = framesStaged.flatMap((frame) => {
      const direction = frame.kind === 'drop' ? null : stagedDirection(frame, setups)
      if (!direction) {
        return []
      }
      const joined =
        frame.kind === 'setup' ? setups.find((each) => each.id === frame.setupId) : undefined
      return [
        {
          key: stagedKey(frame),
          name: frameNameIn(after, direction) ?? 'New frame',
          // A face's region, or what a moved setup brings: frames only, nothing else comes in.
          from:
            frame.kind === 'face'
              ? regionLabel([frame.pick.region])
              : joined
                ? setupBrings(joined)
                : 'a setup',
          color: colorFor(direction),
          shown: frameShownWay !== null && sameDirection(frameShownWay, direction),
          moved: frame.kind === 'setup',
        },
      ]
    })
    const joinable = landed ? joinableInto(setup, landed) : []
    const asked =
      framePrompt && framePrompt.setupId === setup.id
        ? setups.find((each) => each.id === framePrompt.other)
        : undefined
    const adds = framesStaged.filter((frame) => frame.kind !== 'drop').length
    const drops = framesStaged.length - adds
    /** Each staged frame's direction: a face's or a moved setup's, or the existing frame's. */
    const directionOfKey = (key: string): PlanDirection | null => {
      const frame = framesStaged.find((each) => stagedKey(each) === key)
      if (frame) {
        return stagedDirection(frame, setups)
      }
      return frameDirectionsOf(framed).find((each) => JSON.stringify(each) === key) ?? null
    }
    return {
      tilt: tiltStateOf(setup),
      existing,
      rows,
      prompt:
        framePrompt && asked
          ? {
              setupName: asked.name,
              onMove: () => {
                setStagedFrames({ setupId: setup.id, frames: stageSetup(framesStaged, asked.id) })
                setFramePrompt(null)
              },
              onFrame: () => {
                setStagedFrames({
                  setupId: setup.id,
                  frames: stageFace(framesStaged, {
                    direction: framePrompt.direction,
                    pick: framePrompt.pick,
                  }),
                })
                setFramePrompt(null)
              },
            }
          : null,
      setups: joinable.map((other) => ({
        id: other.id,
        name: other.name,
        detail: `${directionName(other.direction)} · ${plural(other.features.length, 'feature')}`,
        shown: joinShown === other.id,
      })),
      onShowFrame: (key) =>
        setShownFrame(
          shownFrame?.setupId === setup.id && shownFrame.key === key
            ? null
            : { setupId: setup.id, key },
        ),
      onShow: (id) => setShownJoin(joinShown === id ? null : { setupId: setup.id, id }),
      nudging: framesNudging,
      onLight: session.setLit,
      onRemove: (key) =>
        setStagedFrames({
          setupId: setup.id,
          frames: framesStaged.filter((frame) => stagedKey(frame) !== key),
        }),
      onOpen: (key) => {
        const direction = directionOfKey(key)
        // Nothing listed: the frame opens. Else the list is added first, as one undo step.
        if (direction && (framesStaged.length === 0 || confirmFrames(setup))) {
          arrive(frameIdOf(setup.id, direction))
        }
      },
      onDrop: (key) => {
        const direction = directionOfKey(key)
        if (direction) {
          setStagedFrames({ setupId: setup.id, frames: stageDrop(framesStaged, direction) })
        }
      },
      onJoin: (id) => setStagedFrames({ setupId: setup.id, frames: stageSetup(framesStaged, id) }),
      footer: {
        label:
          adds > 0 && drops > 0
            ? 'Confirm'
            : adds > 0
              ? `Add ${plural(adds, 'frame')}`
              : drops > 0
                ? `Remove ${plural(drops, 'frame')}`
                : 'Confirm',
        live: framesStaged.length > 0,
        tip: framesStaged.length > 0 ? null : 'No frames listed',
      },
      onDiscard: clearAddFrames,
      onConfirm: closingOn(() => confirmFrames(setup)),
    }
  }
  /** The 3 axis setups with features that could move into 3+2 setup `setup` on `landed`. */
  const joinableInto = (setup: DraftSetup, landed: NonNullable<typeof draft>) =>
    landed.setups.filter(
      (other) =>
        other.id !== setup.id &&
        other.process === '3axis' &&
        other.features.length > 0 &&
        !(
          'refused' in
          tryActions(landed, [{ kind: 'joinSetup', id: other.id, setupId: setup.id }], partRules)
        ),
    )
  /*
    A 3+2 setup's frames are numbered lines on its reach, never arrows, those not added yet drawn
    as if added: the frame whose Z is picked (Add frame, a frame's Pick on part) — its reach drawn
    while picking, for the face picked to show inside it or not — and each frame staged on Add
    frames' list, named as it will be once added.
  */
  /**
   * The colour the row of `setupId` facing a direction has, or would have, in `setups` — the draft,
   * or a preview of what Confirm makes (`rowColorsOf`): a frame's, or the setup's own for its
   * machine Z; the row's colour in the draft where the preview has none.
   */
  const rowColorIn =
    (setups: ReadonlyArray<DraftSetup>, setupId: string) =>
    (direction: PlanDirection): number => {
      const setup = setups.find((each) => each.id === setupId)
      const colors = rowColorsOf(setups.map(rowSetupFrom), picks, DIRECTION_COLORS, directionIndex)
      return (
        (setup ? colors.get(rowColorKey(rowSetupFrom(setup), direction)) : undefined) ??
        colorOf({ direction, directionIndex: directionIndex(direction), setupId })
      )
    }
  /**
   * The 3+2 setup whose machine Z is picked: as Confirm would leave it once a face is picked
   * (`aimedDraft`). Till then one picked again is as it is held, and a new one, facing no way yet,
   * is none. Null for a 3 axis setup's Z axis, or a frame's.
   */
  const zAimed =
    picking && !frameAim
      ? ((aimedDraft ?? draft)?.setups.find(
          (each) => each.id === (tilting ?? AIMED) && each.process === '3+2',
        ) ?? null)
      : null
  const reachAimed = (() => {
    // A 3+2 setup's machine Z picked, a new setup's or one picked again: its reach round it, its line in the colour picked, its
    // frames as Confirm leaves them.
    if (zAimed) {
      // Its frames in the colours the card lists them in (`addFramesOf`).
      const colorIn = rowColorIn((aimedDraft ?? draft)?.setups ?? [], zAimed.id)
      return tiltReachOf(zAimed, framesOf(zAimed), {
        maxTiltOf: partRules.maxTiltOf,
        colorOf: (way) =>
          aimMatch && aimColor !== null && sameDirection(way, aimMatch.direction)
            ? aimColor
            : colorIn(way),
        // Drawn with the toolbar's Arrows off too, as a frame's is (below).
        picking: true,
      })
    }
    if (!picking || !frameAim) {
      return null
    }
    const existing = framesOf(frameAim.setup)
    const from = frameAim.frame
    const turned = from ? existing.find((each) => sameDirection(each.direction, from)) : undefined
    const aimed = aimMatch
      ? [
          turned
            ? { ...turned, direction: aimMatch.direction }
            : {
                id: 'aim',
                name: `Frame ${existing.length + 1}`,
                direction: aimMatch.direction,
              },
        ]
      : []
    const inDraft = rowColorIn(draft?.setups ?? [], frameAim.setup.id)
    return tiltReachOf(frameAim.setup, withAdded(existing, aimed), {
      maxTiltOf: partRules.maxTiltOf,
      // The frame picked in the colour its card shows (`aimColor`), the others in their own.
      colorOf: (direction) =>
        aimMatch && aimColor !== null && sameDirection(direction, aimMatch.direction)
          ? aimColor
          : inDraft(direction),
      open: turned?.id ?? null,
      // Drawn with the toolbar's Arrows off too: the hold the frame is picked against.
      picking: true,
    })
  })()
  const reachStaged = (() => {
    if (!quickFramesSetup || !draft || (framesStaged.length === 0 && joinShown === null)) {
      return null
    }
    // A setup shown from Move Setups to Frames: its line too, the way its features are cut from,
    // named as the frame it would become.
    const listed: ReadonlyArray<StagedFrame> =
      joinShown !== null &&
      !framesStaged.some((frame) => frame.kind === 'setup' && frame.setupId === joinShown)
        ? [...framesStaged, { kind: 'setup', setupId: joinShown }]
        : framesStaged
    const preview = tryActions(draft, stagedActions(listed, quickFramesSetup.id), partRules)
    const after =
      'draft' in preview
        ? preview.draft.setups.find((each) => each.id === quickFramesSetup.id)
        : undefined
    const existing = framesOf(quickFramesSetup)
    const staged = listed.flatMap((frame) => {
      const direction = frame.kind === 'drop' ? null : stagedDirection(frame, draft.setups)
      // One joining a frame it has already is that frame: nothing new to draw.
      return direction && !existing.some((each) => sameDirection(each.direction, direction))
        ? [
            {
              id: stagedKey(frame),
              name: frameNameIn(after, direction) ?? 'New frame',
              direction,
            },
          ]
        : []
    })
    return tiltReachOf(quickFramesSetup, withAdded(existing, staged), {
      maxTiltOf: partRules.maxTiltOf,
      // Each in the colour its row will have once added.
      colorOf: rowColorIn(
        'draft' in preview ? preview.draft.setups : draft.setups,
        quickFramesSetup.id,
      ),
    })
  })()
  /*
    In Plan Part, the frame of the open 3+2 setup facing the way the selected feature is cut, by
    direction, so a hole of a group and a feature of the setup's own count as one of the part's
    does: drawn alone, as a feature selected shows only its own way. Only for a feature the setup
    holds: one it doesn't, left to Toolpath, is cut in none of its frames. The last click shows: a
    feature selected hides the card, so it is clicked after any Show Frame N there, and wins; back
    on the card, the frame still shown stands out on the whole reach. Frames staged draw the whole
    reach (`reachStaged`): nothing is selected while they hold the card.
  */
  const selectedWay =
    selectedTag !== null && openAt && page.find.holds(openAt.setup.id, selectedTag)
      ? featureOf(selectedTag)?.direction
      : undefined
  const selectedFrame =
    !inResults && selectedWay && openAt && !openAt.frame
      ? reachFrames.find((frame) => sameDirection(frame.direction, selectedWay))
      : undefined
  const tiltReach = reaching
    ? tiltReachOf(reaching, reachFrames, {
        maxTiltOf: partRules.maxTiltOf,
        colorOf: (direction) =>
          colorOf({ direction, directionIndex: directionIndex(direction), setupId: reaching.id }),
        open: openFrame ?? selectedFrame?.id ?? null,
        // A frame open, or the selected feature's: its line drawn alone.
        alone: true,
      })
    : null
  const hoveredFrames = hoveredSetup ? framesOnReach(hoveredSetup.id, hoveredSetup) : []
  /** The reach of the 3+2 setup open: its frames being picked or staged among them. */
  const reachOpen = picking ? reachAimed : (reachStaged ?? tiltReach)
  /** The place on `reach` of the frame facing `way`; -1 for none. */
  const placeOn = (reach: typeof reachOpen, way: PlanDirection | null | undefined): number =>
    way && reach ? reach.frames.findIndex((each) => sameDirection(each.direction, way)) : -1
  /** The place on the open 3+2 setup's reach of the frame pointed at; -1 for none. */
  const hoveredAt =
    reaching && hoveredSetup?.id === reaching.id
      ? placeOn(reachOpen, hoveredFrames.find((frame) => frame.id === hoveredFrameId)?.direction)
      : -1
  /*
    A frame pointed at that the reach drawn doesn't show (none drawn, another setup's, or a frame
    drawn alone and not this one): its setup's whole reach drawn while it is, it standing out.
  */
  const reachHovered =
    hoveredSetup && hoveredAt < 0
      ? tiltReachOf(hoveredSetup, hoveredFrames, {
          maxTiltOf: partRules.maxTiltOf,
          colorOf: (direction) =>
            colorOf({
              direction,
              directionIndex: directionIndex(direction),
              setupId: hoveredSetup.id,
            }),
          open: hoveredFrameId,
        })
      : null
  /** The reach round the part: the one pointed at, else the open setup's. */
  const reachNow = reachHovered ?? reachOpen
  /** The place on the reach of the frame shown from the 3+2 setup's card; -1 for none. */
  const shownAt = reachHovered ? -1 : placeOn(reachNow, frameShownWay)
  /** The frame pointed at, else the one shown: it stands out, as an open frame's does. */
  const standsOut = hoveredAt >= 0 ? hoveredAt : shownAt
  // The same while it reads the same, so the viewer is handed one reach while nothing it draws
  // changes.
  const reachDrawn = useSameJson(
    reachNow && standsOut >= 0 ? { ...reachNow, open: standsOut } : reachNow,
  )
  // A 3+2 setup's machine Z and frames are lines on its reach, never arrows: an arrow of its own
  // only for a 3 axis setup's Z axis picked, a new one's or one picked again, or a direction pending.
  const ownArrowsNow =
    picking && !frameAim && !zAimed && aimMatch && aimColor !== null
      ? [{ direction: aimMatch.direction, color: aimColor, index: -1 }]
      : openPending
        ? [
            {
              direction: openPending.direction,
              color: colorOf({ ...openPending, setupId: open?.setupId }),
              index: -1,
            },
          ]
        : []
  // Kept while they are the same arrows, so a render that changes nothing they show leaves the canvas.
  const ownArrows = useSameJson(ownArrowsNow)
  /**
   * Nothing open, so `arrows` are every setup's (Toolpath's in Review Plan), and a view other than
   * Directions chosen: none of them drawn (D-88). With no view to choose (no `hasPlan`), they are.
   */
  const setupArrowsHidden =
    (inResults ? !openResult : !open) && hasPlan && paintMode !== 'directions'
  // Only the way the selected feature is cut (IN-43) — none of the part's while a Z axis is picked,
  // nor with a 3+2 setup or frame open, its reach drawn instead — and the hovered folder's. Kept
  // while they are the same arrows (`useSameList`), as the paint below is, so an edit the model
  // does not show — a folder renamed — leaves the viewer as it was.
  const viewerArrows = useSameList(
    useMemo(
      () =>
        picking || reaching
          ? []
          : [
              ...new Set([
                ...(selectedDirection >= 0 ? [selectedDirection] : setupArrowsHidden ? [] : arrows),
                ...(bouncingArrow !== null ? [bouncingArrow] : []),
              ]),
            ],
      [picking, reaching, selectedDirection, arrows, bouncingArrow, setupArrowsHidden],
    ),
  )
  /**
   * Why the toolbar's Arrows has nothing it could draw: every setup's hidden, and no feature
   * selected to draw the way of (D-88). A row pointed at still bounces its own, for a moment.
   */
  const arrowsOff =
    !picking && setupArrowsHidden && selectedDirection < 0 ? NO_ARROWS_TO_SHOW : null
  /** The faces the model is painted from, as the view reads them. */
  const paintFaces = (view === 'results' ? resultCoverage : coverage)?.faces ?? null
  const editingRow = session.editing !== null
  /** The regions the open folder's direction can't reach; null but where its clicks stage (D-70). */
  // Read in the session's world, as its clicks are: a frame's reaches its direction alone.
  const sessionWorldNow = session.ctx.world
  const unreachableHere = useMemo(() => {
    const regions = unreachableRegions(sessionWorldNow, sessionAt, partRegions, editingRow)
    return regions ? new Set(regions) : null
  }, [sessionWorldNow, sessionAt, partRegions, editingRow])
  const reachShown = unreachableHere !== null
  /*
    The model's colouring, face by face, one view at a time (`paintMode`):
    - Directions: as `classifyFaces` reads the view (`shownFaces`, coloured by `facePaints`) — in
      Constraints, pins in their folder's colour and ignored faces slate; in Results, what Toolpath
      machines in its setup's colour. With a folder or setup open, it and the rest in gray — but
      with a folder's region tools open, the rest bare under its hatch, and dark gray only where
      the open folder's direction can't reach (D-70).
    - DFM: the flags (`dfmPainting`) and the faces Toolpath's plan leaves, red
      (`notMachinedPaint`), fading with the other flags as one is picked.
    - Not Machined: those red faces, and beside them what is selected, the rest of the part hidden
      (`isolateRegions`, D-77).
    - Selected: bare, but for the open folder's or setup's own work in its colour, the rest of its
      plan unpainted (D-63); a feature selected shows alone, in orange (D-64), and Review Plan's
      Ignore open shows what is ignored, in orange (D-65), and its Not machined list what Not
      Machined shows (D-66); with a folder's region tools open, what its direction can't reach
      dark gray (D-70).
      Plan Part's trays and staging are the session's paint (`overlay`); the D-70 gray is added
      under it (`withRegionToolsNow`).
  */
  /*
    A setup shown from Move Setups to Frames: its own faces in its colour, over the open 3+2
    setup's paint.
  */
  const withJoinShown = useCallback(
    (paints: Array<RegionHighlight>): Array<RegionHighlight> => {
      if (joinShown === null || !paintFaces) {
        return paints
      }
      const extra = facePaints(
        shownFaces({
          faces: paintFaces,
          setups,
          openId: joinShown,
          everyFrame: false,
          uncovered: false,
        }).filter((face) => face.kind === 'direction'),
        colorOf,
        true,
      )
      const taken = new Set(extra.map((paint) => paint.region))
      return [...paints.filter((paint) => !taken.has(paint.region)), ...extra]
    },
    [joinShown, paintFaces, setups, colorOf],
  )
  const regionHighlightsNow = useMemo(() => {
    const inResults = view === 'results'
    return paintPlan({
      coverage: paintFaces,
      setups: inResults ? faceSetups : setups,
      openId: (inResults ? openResultId : open?.id) ?? null,
      colorOf,
      mode: paintMode,
      notMachined: notMachinedPainted,
      dfm: dfmPainting.byFace,
      pickedFlag,
      pickedFeature: selectedFeature !== null,
      showReach: reachShown,
      results: inResults,
      finish: withJoinShown,
    })
  }, [
    withJoinShown,
    view,
    paintFaces,
    paintMode,
    notMachinedPainted,
    selectedFeature,
    faceSetups,
    setups,
    pickedFlag,
    openResultId,
    open?.id,
    colorOf,
    dfmPainting,
    reachShown,
  ])
  /** A face selected that no feature includes: a click on it selects the face itself. */
  const bareFace = selectedFeature?.tag === null ? selectedFeature.region : null
  /*
    Not Machined: the faces drawn — the whole part, bare, where the plan leaves none — and beside
    them what is selected — a feature, the features a Show lit, a face — which the view keeps
    (D-77). The rest of the part is hidden.
  */
  // The Holes box's row drawn alone, its holes and nothing else (D-15).
  const holesIsolated = holesFocus.isolated
    ? (holesRows.find((row) => row.key === holesFocus.isolated)?.regions ?? null)
    : null
  const isolateRegions = useMemo(
    () =>
      holesIsolated ??
      (notMachinedPainted && (paintFaces?.notMachined.length ?? 0) > 0
        ? [
            ...new Set([
              ...(paintFaces?.notMachined.map((face) => face.region) ?? []),
              ...selectionTags.flatMap((tag) =>
                isCustomKey(tag) ? (featureOf(tag)?.regions ?? []) : partRules.regionsOf(tag),
              ),
              ...(bareFace !== null ? [bareFace] : []),
            ]),
          ]
        : undefined),
    [holesIsolated, notMachinedPainted, paintFaces, selectionTags, featureOf, partRules, bareFace],
  )
  // The Holes box open under Directions: only its holes coloured, each in its direction's colour, the
  // rest of the part bare (D-15).
  const holesInDirections =
    holesOpen && paintMode === 'directions'
      ? holePaints(
          holesRows.map((row) => ({
            regions: row.regions,
            color: colorOfTag(row.group.holes[0]!.tag),
          })),
        )
      : null
  const regionHighlights = useSameList(holesInDirections ?? regionHighlightsNow)
  /*
    The session's paint over the plan's (D-37), in every view: a feature or region selected orange,
    in Review Plan too (D-69), and it and hover in DFM's blue under DFM (D-78); in Plan Part a
    Create/Edit selection orange, Adopt's staged features in the open folder's colour (D-63), a
    tray's regions orange (D-62), staged removals bare, hover light orange; in Review Plan, under
    Selected, what Ignore open holds (D-65).
  */
  /** The group of identical holes the selected feature is one of, where it is a hole (D-12). */
  const selectedGroup = selectedTag ? holeIndex.groupOf(selectedTag) : null
  /** The selected feature's own regions — every hole's, a hole's group — or the region selected alone. */
  const featureRegions = selectedFeature
    ? selectedGroup
      ? groupRegions(selectedGroup)
      : selectedTag
        ? (featureOf(selectedTag)?.regions ?? [])
        : selectedFeature.region !== null
          ? [selectedFeature.region]
          : []
    : []
  // What is selected, orange: the features a Show lit together (a tool's or a pass's DFM flag, a
  // checklist line), else the one feature (D-69).
  // The Holes box's rows under the pointer and opened: their groups orange over the blue (D-15).
  const holesLit = holesRows
    .filter((row) => row.key === holesFocus.hover || holesFocus.open.has(row.key))
    .flatMap((row) => row.regions)
  // A group being edited shows its holes staged out bare (D-21).
  const stagedOut = new Set(groupOut(session.staged).flatMap((hole) => hole.regions))
  const selectedRegions = shownTags
    ? [...new Set(shownTags.flatMap((tag) => featureOf(tag)?.regions ?? []))]
    : // A group being edited, its holes: in its folder, no feature is selected under it.
      (session.group?.holes.flatMap((hole) => hole.regions) ?? featureRegions).filter(
        (region) => !stagedOut.has(region),
      )
  // A tray's regions, apart from hover: they change only with what it stages or holds. A feature
  // selected over the tray shows alone (D-64), the tray's paint back once it is put down.
  const trayRegions = useMemo(
    () =>
      selectedFeature !== null
        ? null
        : sessionAt.kind === 'tray'
          ? trayPaint(sessionAt.tray, session.selection, openRegions, ignoredNow)
          : inResults && ignoreOpen && paintMode === 'selected'
            ? { picked: ignoredApplied, dropping: [] }
            : null,
    [
      sessionAt,
      session.selection,
      openRegions,
      ignoredNow,
      inResults,
      ignoreOpen,
      paintMode,
      ignoredApplied,
      selectedFeature,
    ],
  )
  // New arrays each render, kept while they hold the same faces: their contents are what count.
  const selectedKept = useSameList(selectedRegions)
  const toolPreviewKept = useSameJson(toolPreview)
  const holesLitKept = useSameList(holesLit)
  const overlay = useMemo(() => {
    const editing = session.editing
    // Adopt's staged features join the open folder in its colour (D-63); a Create/Edit selection —
    // what goes into the one feature — stays orange over it, the rest of the folder seen around it.
    const adopted = session.adopt
      .filter((item) => item.op === 'add')
      .flatMap((item) => item.regions)
    const folderWay = sessionAt.kind === 'folder' ? open?.orientations[0] : undefined
    return sessionPaint({
      picked: [
        // A group being edited holds its holes staged out as its selection: those go bare (D-21).
        ...(trayRegions
          ? trayRegions.picked
          : [...(session.group ? [] : session.selection), ...(folderWay ? [] : adopted)]),
        ...selectedKept,
        ...holesLitKept,
      ],
      // The Holes box open, every hole in the selection's blue (D-15); a folder open, what Adopt
      // stages in its colour.
      own: folderWay
        ? { regions: adopted, color: colorOf({ ...folderWay, setupId: open?.setupId }) }
        : holesOpen && !selectedFeature && paintMode !== 'directions'
          ? { regions: holesRows.flatMap((row) => row.regions), color: HOLES_BLUE }
          : undefined,
      dropping: [
        ...(trayRegions?.dropping ?? []),
        ...session.adopt.filter((item) => item.op === 'remove').flatMap((item) => item.regions),
        ...(editing ? editing.regions.filter((region) => !session.selection.includes(region)) : []),
        // A group's holes staged out go bare, not in the folder's colour under them (D-21).
        ...groupOut({ group: session.group, selection: session.selection }).flatMap(
          (hole) => hole.regions,
        ),
      ],
      hover: [...(toolPreviewKept ?? []), ...session.lit],
      choosing: session.choice !== null,
      colors: selectionColorsOf(paintMode),
    })
  }, [
    trayRegions,
    sessionAt,
    open,
    colorOf,
    session.editing,
    session.selection,
    session.adopt,
    session.lit,
    session.choice,
    paintMode,
    selectedKept,
    toolPreviewKept,
    session.group,
    holesLitKept,
    holesOpen,
    holesRows,
    selectedFeature,
  ])
  // What the open folder's direction can't reach: gray in either view where the plan paints
  // nothing — under Directions an ignored face stays slate — and under the session's paint; none
  // where a feature picked shows alone, under Selected (D-64, D-70).
  const pickedAlone = paintMode === 'selected' && selectedFeature !== null
  const withRegionToolsNow = useMemo(() => {
    const painted = new Set(regionHighlights.map((paint) => paint.region))
    const gray =
      unreachableHere && !pickedAlone
        ? [...unreachableHere].filter((region) => !painted.has(region))
        : []
    const plan = [...regionHighlights, ...unreachablePaints(gray)]
    return [...plan.filter((paint) => !overlay.touched.has(paint.region)), ...overlay.fills]
  }, [regionHighlights, unreachableHere, pickedAlone, overlay])
  // Kept while it is the same paint (`useSameList`), as the plan's own is.
  const withRegionTools = useSameList(withRegionToolsNow)
  /*
    With a folder open, what the other folders take: lines across the part in their colours, over
    the open folder's own where it takes the face too. At the part level, secondary colours over
    the first owner's paint on shared faces.
  */
  const regionHatchesNow = useMemo(() => {
    const inResults = view === 'results'
    // Only Directions hatches: Selected paints no folder but the open one's, plain (D-63).
    const { faces, shared } = page.faces({
      tab: view,
      openId: (inResults ? openResultId : open?.id) ?? null,
      everyFrame: paintMode === 'directions',
    })
    return hatchPlan(faces, shared, colorOf, overlay.touched)
  }, [page, view, openResultId, open?.id, paintMode, colorOf, overlay])
  const regionHatches = useSameList(regionHatchesNow)
  // A reading the Feature section offers under the pointer — lit only while it is offered — else
  // what a click would select.
  const offered =
    hoveredReading !== null && selectedFeature?.readings.includes(hoveredReading)
      ? hoveredReading
      : null
  const hoveredTag = offered ?? preview
  // A trimmed tag the viewer cannot read is lit by its own faces (`pickedRegions`), as selected.
  const hoveredTrimmed = !!hoveredTag && isTrimmed(hoveredTag)
  const hoveredFeatures = useMemo(
    () => (hoveredTag && !hoveredTrimmed ? [hoveredTag] : undefined),
    [hoveredTag, hoveredTrimmed],
  )
  const trimmedHover = useMemo(() => {
    const regions = hoveredTag && hoveredTrimmed ? partRules.regionsOf(hoveredTag) : []
    return regions.length > 0 ? regions : null
  }, [hoveredTag, hoveredTrimmed, partRules])
  // A selected face no feature includes, outlined (IN-23); else a trimmed reading under the
  // pointer; else the row or face under the pointer in the list; else the row of a listed face
  // under the pointer on the part (UN-36); else what an Ignore click there would take; else a
  // trimmed or custom feature selected, which the viewer cannot light by its tag.
  const aimRegion = session.axis?.region ?? null
  const pickedRegions = useMemo(
    () =>
      // The face a Z axis was picked from (D-48).
      (aimRegion !== null ? [aimRegion] : null) ??
      (inResults && bareFace !== null ? [bareFace] : null) ??
      trimmedHover ??
      list.hover ??
      hoverRow?.faces.map((face) => face.region) ??
      unreadSelection ??
      undefined,
    [aimRegion, inResults, bareFace, trimmedHover, unreadSelection, list.hover, hoverRow],
  )
  // The hover card's note: the folder that machines the feature. Read through a forwarder, as the
  // page's other callbacks to the viewer are, since it reads the plan as it now stands.
  const hoverNoteNow = (tag: string) => {
    // The folder the person pinned it to, else the one Toolpath's plan machines it in.
    const home = draft ? page.find.assignmentOf(tag) : null
    const at =
      (draft && home ? rowOfFeature(draft.setups, home.setupId, { tag: home.tag }) : null) ??
      folders.find((folder) =>
        folder.orientations.some((orientation) =>
          orientation.features.some((row) => row.tag === tag),
        ),
      )?.id ??
      null
    // In Review Plan, one the plan leaves says why, as the Not machined list heads it, and still
    // where it is: one roughed but not finished is roughed in a folder.
    const left = inResults
      ? listRows.findIndex((row) => row.tag?.toLowerCase() === tag.toLowerCase())
      : -1
    // A hole is named for its group, as a click on it selects the group (D-12).
    const group = holeIndex.groupOf(tag)
    const name = group
      ? { name: countedName(featureOf(tag)?.label ?? 'Hole', group.holes.length, true) }
      : {}
    if (left >= 0) {
      const { reason } = rowReasons[left]!
      return {
        ...name,
        title: reason === 'notFinished' ? 'Not finished' : 'Not machined',
        lines: [REASON_TITLE[reason], ...(at ? [page.find.path(at)] : [])],
      }
    }
    return at
      ? { ...name, title: 'Setup or frame', lines: [page.find.path(at)] }
      : group
        ? { ...name, title: '', lines: [] }
        : null
  }
  const hoverNoteRef = useRef(hoverNoteNow)
  useLayoutEffect(() => {
    hoverNoteRef.current = hoverNoteNow
  })
  const hoverNote = useCallback((tag: string) => hoverNoteRef.current(tag), [])
  // The card names, of the features under the pointer, one the plan cuts, as Review Plan's click
  // reads them: a face several features share is otherwise named after one read from a direction
  // the plan doesn't use, and says it is cut from there.
  const hoverFeature = useCallback(
    (ranked: ReadonlyArray<string>) =>
      ranked.find((tag) => machinedTags.has(tag.toLowerCase())) ?? null,
    [machinedTags],
  )
  // The direction the part is held in, as the viewer lights it: the selected feature's, else the
  // open folder's or setup's.
  const frameOn = pressedFrame ?? openResultFaces ?? open
  // A tilt direction's index is past the candidates' (`activeDirectionOf`): a frame of one scopes too.
  // Counted as the viewer counts them, on the report's own candidates: one only detected is none.
  const pickScopeOf = (direction: PlanDirection | undefined) =>
    model && directions.analyzed && direction
      ? activeDirectionOf({ ...model, candidateDirections: [...directions.analyzed] }, direction)
      : null
  const activeDirection =
    (selectedTag ? pickScopeOf(featureOf(selectedTag)?.direction) : null) ??
    pickScopeOf(frameOn?.orientations[0]?.direction)

  /** The part's features as `@toolpath/dfm` names them, for the details' measurements. */
  const dfmFeatureList = useMemo(
    (): Array<DfmFeature> =>
      dfmFeatures(
        detailFeatures.map((feature) => ({
          featureTag: feature.tag,
          featureType: feature.featureType,
          machiningDirection: feature.machiningDirection,
          regionIdxs: feature.regionIdxs,
        })),
      ),
    [detailFeatures],
  )
  // The selected feature's raw record — its report entry and datasheet, as the API sent them —
  // kept while it stands: the details stringify and chart it on each new one.
  // Read where it is shown, Review Plan's Feature section, and for the active page alone: another
  // part's selection is read as it is active again.
  // Read again for each plan shown: a feature of the plan before with none may have one now.
  const datasheet = useFeatureDatasheet(
    part.id,
    active && inResults ? selectedTag : null,
    enginePlan ? planRunOf(enginePlan) : '',
  )
  const record = useMemo(
    (): Loadable<FeatureRecord> =>
      datasheet.status !== 'ready'
        ? datasheet
        : {
            status: 'ready',
            value: {
              feature: reportEntryOf(report, selectedTag ?? ''),
              datasheet: datasheet.value,
            },
          },
    [datasheet, report, selectedTag],
  )
  const shownFeature = selectedTag
    ? dfmFeatureList.find((each) => each.tag === selectedTag)
    : undefined
  /** The selected feature's details: where it is, zoom and Isolate. */
  const selectedLook = selectedTag ? lookOf(selectedTag) : undefined
  const featureDetails: FeatureSectionDetails | undefined =
    selectedTag && shownFeature && selectedWhere && selectedLook
      ? {
          feature: shownFeature,
          features: dfmFeatureList,
          sheets,
          record,
          // DFM flags are results: Review Plan's alone.
          rules: inResults ? (dfmReasonsOf(selectedTag) ?? []) : [],
          // A hole's group is named for the group (D-12).
          look: selectedGroup
            ? {
                ...selectedLook,
                label: countedName(selectedLook.label, selectedGroup.holes.length, true),
              }
            : selectedLook,
          where: selectedWhere,
          // The badge selects the feature again in its home — in Results, the setup that cuts it —
          // which opens, the selection kept.
          onOpenHome: (home) => {
            const folder = inResults
              ? resultSetups.find((setup) => setup.id === home.id)?.idx
              : home.id
            if (folder !== undefined) {
              select.selectFeature(selectedTag, { in: folder })
            }
          },
          onZoomTo: () =>
            setFrame(
              frameRequestFor(
                selectedGroup ? groupRegions(selectedGroup) : partRules.regionsOf(selectedTag),
                featureOf(selectedTag)?.direction,
              ),
            ),
          isolated: isolatedTag !== null,
          onIsolate: select.toggleIsolate,
        }
      : undefined
  /**
   * The right column's bottom section, always there: the selected feature — the picker where the
   * click read more than one and none is chosen yet, else its details — or its prompt.
   */
  const featureNote =
    model && selectedFeature
      ? featureNoteOf(
          selectedFeature,
          selectedTag ? partRules.regionsOf(selectedTag) : [],
          // Review Plan reads the ignores the plan is of; Plan Part those held.
          inResults ? ignoredApplied : ignoredNow,
        )
      : null
  /** The open setup, by name, where the selected feature's pinch points are marked. */
  const pinchSetupName =
    selectedTag && openPlanSetup && pinchPointsOf(openPlanSetup, selectedTag).length > 0
      ? openSetupName
      : null
  const featureSection = (
    <FeatureSection
      selected={selectedFeature}
      headingRef={featureHeading}
      onClear={() => {
        clearFeature()
        // The ✕ goes with the feature: focus stays in the section.
        featureHeading.current?.focus()
      }}
      // Before the model is in, nothing is known of the faces: nothing to say.
      note={featureNote}
      // Else, in Review Plan, why the plan leaves it and how to fix it, as its list line says.
      uncut={
        model && !featureNote && inResults && selectedNotMachinedRow
          ? {
              ...reasonOfRow(selectedNotMachinedRow),
              advice: adviceOfRow(selectedNotMachinedRow),
            }
          : null
      }
      picker={
        selectedFeature && draft
          ? pickerView({
              feature: selectedFeature,
              now,
              context: partRules,
              part: pickerPart,
            })
          : null
      }
      // A pick only says which reading was meant.
      onPick={(tag) => select.chooseReading(tag)}
      // Review Plan's: where the feature is tightest, in the open setup or the one it is left in.
      pinchSetup={pinchSetupName}
      onHover={setHoveredReading}
      details={featureDetails}
    />
  )

  /** The file's bodies, for a part of a split assembly: its stock's From body, in Plan Part. */
  const stockBodies: StockBodies | undefined = assembly
    ? {
        partId: part.id,
        parts: assembly.parts,
        bodies,
        error: assemblyBodies.error,
        reload: assemblyBodies.reload,
        offered: stage === 'setup' && summary.state === 'ready',
      }
    : undefined
  /**
   * The part's details: the right column's top with nothing else open, in either view. In Plan
   * Part, what the analysis found and the plan's inputs, edited; in Review Plan, the plan's counts,
   * the inputs read, and its DFM watch list — the flags are results.
   */
  const partDetails = (
    <PartDetails
      partName={part.name}
      subtitle={
        inResults
          ? resultSetups.length > 0
            ? `Part · ${plural(resultSetups.length, 'setup')}`
            : undefined
          : draft
            ? `Part · ${plural(draft.setups.length, 'setup')}`
            : undefined
      }
      profiles={partProfiles}
      inResults={inResults}
      lockedTip={inputsLocked ? inputsTip : null}
      inputs={draft && saved ? { held: draft.inputs, applied: saved.inputs } : null}
      onInputs={editInputs}
      stockSession={`stock-${stockSession}`}
      onStockProblem={setStockProblem}
      boxCheck={boxCheck}
      refusedField={refusedField}
      analysis={
        model
          ? {
              size: part.size,
              features: features.size,
            }
          : null
      }
      counts={results.planCounts}
      summary={summary}
      editingStock={editingStock}
      onEditingStock={editStock}
      stockBodies={stockBodies}
      flags={
        inResults ? (
          <PartFlags
            dfm={dfm}
            notMachined={resultCoverage ? rows : null}
            reasons={resultCoverage ? tallyTip : null}
            onOpen={resultCoverage && !list.open ? () => openList() : undefined}
          />
        ) : null
      }
      // Review Plan's top box folds (D-30); Plan Part's one box doesn't (D-28).
      fold={inResults ? topFold.fold : undefined}
      toolLibraries={toolLibrariesOf(enginePlan)}
    >
      {inResults ? (
        <DfmWatchList
          partId={part.id}
          dfm={dfm}
          hasTimes={hasTimes}
          planned={part.planned}
          // No recheck while Toolpath works: it would reprice against times about to be replaced.
          readOnly={inputsLocked || planning}
          // The flags are of the times in hand: while Toolpath works on new ones, of the plan before.
          edited={(draft?.changed ?? false) || (planning && hasTimes)}
          pickedKey={pickedKey}
          featuresNamed={featuresNamed}
          // A flag picked selects its feature, as any place off the part does; pressed again, the
          // feature is put down. A tool's or a pass's flag is about the features it cuts: they are
          // lit together, the first selected.
          onPick={(key) => {
            const flag = key === null ? undefined : dfmFlags.find((each) => each.key === key)
            if (key === null) {
              setShownSet(null)
              clearFeature()
            } else if (flag?.tag) {
              setShownSet(null)
              // Picked from the list: it stays open, for the next flag.
              topFold.keepOpen(flag.tag)
              select.selectFeature(flag.tag)
            } else if (flag && flag.tags.length > 0) {
              // As the report spells them: a check stored before flags spelled them so is lit too.
              const tags = flag.tags.map((tag) => featureOf(tag)?.tag ?? tag)
              topFold.keepOpen(tags[0]!)
              showTogether(tags, { flag: flag.key })
            }
          }}
          onChecked={(next) => {
            takeEstimate(next)
            onChanged()
          }}
        />
      ) : null}
    </PartDetails>
  )

  /**
   * The part an Apply left the assembly in Plan Part for, while it is still so: still made, its
   * state unchanged since. Once it is not, that is behind the page, and Review is offered again.
   */
  const blockedBy = partly?.blocked ? blockerOf(partly.blocked.partId) : null
  const blockStands =
    blockedBy !== null &&
    partMade(blockedBy) &&
    JSON.stringify(blockedBy.state) === partly?.blocked?.state
  const blockLapsed = Boolean(partly?.blocked) && !blockStands
  useEffect(() => {
    if (blockLapsed) {
      setPartly((was) => (was && was.notes.length > 0 ? { ...was, blocked: null } : null))
    }
  }, [blockLapsed])
  const stayed = blockStands && !inResults ? partly.blocked : null
  /**
   * The first of the reads the page stands on that failed, with Retry where it can be read again:
   * the plan draft, the part's model, Review Plan's plan and checks, the part's figures.
   */
  const readFailure: { message: string; retry?: (() => void) | undefined } | null =
    draftState.state === 'error'
      ? { message: draftState.message, retry: () => void reloadDraft() }
      : inputs.load.state === 'error'
        ? { message: inputs.load.message, retry: inputs.retryModel ?? undefined }
        : inResults && resultsFailed && inputs.resultsLoad.state === 'error'
          ? { message: inputs.resultsLoad.message, retry: retryResults }
          : summary.state === 'error'
            ? { message: summary.message, retry: retryResults }
            : null
  /**
   * The page's messages, at the head of the left panel (`MessageSlot`): an Apply or move refused,
   * an Apply that went in part of the way, a read that failed, and where the plan stands — in
   * Review Plan, failed, not asked for or of earlier constraints; in Plan Part, refused. Nothing is
   * said over the part.
   */
  const messages: Array<SlotItem> = [
    ...(saveError
      ? [
          {
            id: 'apply-refused',
            // Nothing went wrong: the plan moved on, or the part is still being read.
            variant:
              saveError === CHANGED_ELSEWHERE || saveError === STILL_READING
                ? ('warning' as const)
                : ('danger' as const),
            order: ORDER.actionError,
            text: saveError,
          },
        ]
      : []),
    ...(moveError
      ? [
          {
            id: 'move-refused',
            variant: 'danger' as const,
            order: ORDER.actionError,
            text: moveError,
          },
        ]
      : []),
    ...(stayed
      ? [
          {
            id: 'assembly-stayed',
            variant: 'warning' as const,
            order: ORDER.partialSuccess,
            text: blockedWords(stayed),
          },
        ]
      : []),
    ...(partly?.notes ?? []).map((note, index) => ({
      id: `held-back-${index}`,
      variant: 'info' as const,
      order: ORDER.partialSuccess,
      text: note,
    })),
    // A saved plan the server could not read: the part reads as no setups, Toolpath free, until the
    // next Apply saves over it.
    ...(draft?.unreadable && !inResults
      ? [
          {
            id: 'plan-unreadable',
            variant: 'warning' as const,
            order: ORDER.other,
            text: 'This part’s saved plan can’t be read. Set it up again here; saving replaces it.',
          },
        ]
      : []),
    ...(readFailure
      ? [
          {
            id: 'read-failed',
            variant: 'danger' as const,
            order: ORDER.other,
            text: readFailure.message,
            action: readFailure.retry ? (
              <Button variant="secondary" size="sm" onClick={readFailure.retry}>
                Retry
              </Button>
            ) : undefined,
          },
        ]
      : []),
    ...(inResults
      ? resultsBanner({
          plan: part.plan,
          changed: resultsChanged,
          refusal: refusedClauses,
          waiting: planning,
          // Neither while the plan can't be asked for: a closed revision, or Toolpath already at
          // work on the part — the run under way asks for it as it lands.
          onRetry: locked || planning || failedForGood ? undefined : retryPlan,
          // Held edits are applied, which asks for their plan; Request plan is for a plan nothing
          // here is waiting to ask for.
          onRequest: locked || planning || unsaved ? undefined : requestPlan,
        })
      : part.plan === 'failed'
        ? // Where Toolpath refused the plan: why, with Try again; the rows it names are marked.
          [refusalItem(refusedClauses, locked || planning || failedForGood ? undefined : retryPlan)]
        : []),
  ]
  /** The messages, at the head of the left panel: the slot an action that failed points at. */
  const messageSlot = <MessageSlot id={PLAN_MESSAGES} items={messages} className="px-2 pt-2" />

  /*
    The actions bar at the viewer's upper right (`planActions`): in Plan Part Undo, Redo, Discard
    and Apply, each greyed with why where it does not apply; in Review Plan Edit Plan and Approve
    Plan, the moves the lanes make.
  */
  const actionsBar = planActions(
    {
      view,
      closed,
      // Undo, Redo, Discard and Apply: the draft's own say what a part still being read can't take.
      lockedTip: inputsLocked ? inputsTip : null,
      state: part.state.kind,
      unsaved,
      reviewedPlanOnly: unsaved && !toApply,
      othersHeld: othersHeld.size > 0,
      canUndo,
      canRedo,
      applying: applying || applyingAny,
      stockProblem: applyBlocked,
      resultsUnread,
      stayed: stayed ? stayedReason(blockedBy?.name ?? null) : null,
    },
    {
      undo: () => {
        if (!held()) {
          undo()
        }
      },
      redo: () => {
        if (!held()) {
          redo()
        }
      },
      discard: discardPlan,
      apply: () => {
        if (!held()) {
          void applyPlan()
        }
      },
      review: () => {
        if (!held()) {
          void moveTo('review')
        }
      },
      editPlan: () => void moveTo('setup'),
      approvePlan: () => void moveTo('estimate'),
    },
    {
      undo: <ArrowArcLeftIcon className="size-3.5" aria-hidden />,
      redo: <ArrowArcRightIcon className="size-3.5" aria-hidden />,
    },
  ).map((action) =>
    // An action that failed points at what the messages say of it, while they do.
    (saveError !== null && action.key === 'apply') || (moveError !== null && MOVES.has(action.key))
      ? { ...action, describedBy: PLAN_MESSAGES }
      : action,
  )

  // Turned to the held folder's direction, else the first setup's — the way the part is first
  // held — else as drawn; in Results, the open setup's, else Toolpath's first. A 3+2 setup, and
  // each of its frames, faces the way it is held: a frame opened changes only its marker. Never by a
  // click on the part: that would move the part out from under the pointer. Turning the part never
  // resets the camera: the zoom and orbit stay as the person left them. Nor by picking a Z axis
  // (D-58): the face about to be clicked stays where it is seen.
  const heldSetup = heldId !== null && draftSetups ? locate(draftSetups, heldId)?.setup : undefined
  // In Results, the setup shown: a 3+2 one held as its stated setup is, else as Toolpath held it.
  const shownResult = openResult ?? resultSetups[0]
  const shownStated = saved?.setups.find((setup) => setup.id === shownResult?.fromSetup)
  const viewDirection =
    view === 'results'
      ? ((shownStated?.process === '3+2' ? shownStated.direction : null) ??
        (shownResult?.process === '3+2'
          ? enginePlan?.setups.find((setup) => setup.idx === shownResult.idx)?.direction
          : null) ??
        shownResult?.orientations[0]?.direction ??
        null)
      : ((heldSetup?.process === '3+2' ? heldSetup.direction : null) ??
        folders.find((folder) => folder.id === heldId)?.orientations[0]?.direction ??
        firstHeld ??
        // The first frame's, as Apply states it: a group, at the top or held, faces no way.
        frames[0]?.orientations[0]?.direction ??
        null)

  /** Everything the page has picked, opened or turned on, for the debug panel (`?debug=true`). */
  const uiState: PlanUiState = {
    view,
    openId,
    openFolder: open ? page.find.path(open.id) : null,
    heldId,
    selected: select.selected,
    picked: [...picked],
    frame,
    hoveredReading,
    notMachined: { open: list.open, index: openRow },
    ignoreOpen,
    aiming,
    tilting,
    viewMode: paintMode,
    viewDirection,
    activeDirection,
    openSetup: openResult ? { idx: openResult.idx, name: openResult.name } : null,
    unsaved,
    canUndo,
    canRedo,
    historyLength: history.length,
    planSpec: draftSpec?.spec ?? null,
    applying,
    saveError,
    movedTo,
    locked,
    lockedTip: locked ? lockedTip : null,
    closed,
  }

  /*
    Plan Part's right column, one box at a time, worked out from page
    state alone (D-28): a feature picked replaces the folder, tray or part box with a way back; a
    folder card folds its Process, direction and analysis into one line (D-29) over Selection Mode
    and its staging box; each box that stages ends with one footer (D-32).
  */
  const trayOpen: TrayKind | null = openTray ? 'open' : ignoreOpen ? 'ignore' : null
  const box = boxOf({
    aim: aiming || tilting !== null,
    // A group edited in its folder is that folder card's; pinned nowhere, or in a folder with no
    // tools yet (D-56), its own box.
    group:
      session.group !== null && (session.group.into === undefined || sessionAt.kind !== 'folder'),
    holes: holesOpen,
    feature: selectedFeature !== null,
    // A setup or frame has region tools (D-27), and a feature's pencil edits anywhere.
    folder: open ? { tools: session.editing !== null || openAt !== undefined } : null,
    tray: trayOpen,
    part: openId === PART_INFO,
    locked,
  })
  /*
    Something staged in an open 3+2 setup's tools, or a frame's — a click on the part, a feature
    opened to edit — is an edit of the person's: the part read at the setups' tilt is asked for then,
    where it is not in yet (`ensureTilt`), never as the setup or frame opens. A hole group's edit
    only takes holes out, reading nothing at the tilt: it asks nothing.
  */
  const stagedInTiltedSetup =
    box === 'folder' &&
    openAt?.setup.process === '3+2' &&
    session.group === null &&
    isStaged(session.staged)
  useEffect(() => {
    if (stagedInTiltedSetup) {
      ensureTilt()
    }
    // As something is first staged; `ensureTilt` is new each render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stagedInTiltedSetup])
  /** A setup's or frame's colour, as its row draws it (`viewColorOf`). */
  const folderColor = useCallback(
    (id: string): string =>
      dotColor(
        folders.find((folder) => folder.id === id),
        viewColorOf,
      ),
    [folders, viewColorOf],
  )
  /** What a hole's thread is read from: the threads stated, and what may change them (D-10). */
  const threadContext = useMemo(
    (): ThreadContext => ({
      statedOn,
      stale: staleThreadsOf(draftThreads, preparationId).length > 0,
      locked: threadLockOf(locked ? lockedTip : null, inResults, preparationId),
    }),
    [statedOn, draftThreads, preparationId, locked, lockedTip, inResults],
  )
  /** State one thread on every hole of a group (D-12), or with null make them plain: one step. */
  const setThreads = (
    holes: ReadonlyArray<{ regions: ReadonlyArray<number> }>,
    threading: StatedThread | null,
  ) => {
    const done = editPlan({
      kind: 'setThreads',
      holes: holes.map((hole) => [...hole.regions]),
      threading,
    })
    if (done && 'refused' in done) {
      refuse(done.refused)
    }
  }
  /**
   * A hole's thread as its feature box shows it (D-10, D-18): stated, modeled, and what may change
   * it — for every hole of its group (D-12). Null for a feature that is no hole.
   */
  const threadOf = (
    tag: string,
    group: HoleGroup | null,
  ): { view: ThreadView; actions: ThreadActions } | null => {
    const feature = featureOf(tag)
    const drawn = drawnHoleOf(tag)
    if (!feature || !drawn) {
      return null
    }
    const holes = group?.holes ?? [{ tag, regions: feature.regions }]
    return {
      view: threadViewOf(feature.regions, drawn, threadContext),
      actions: { onSet: (threading) => setThreads(holes, threading) },
    }
  }
  /** Where the part's holes are, and where they can go, as the Holes box's folder cells say it. */
  const folderContext = useMemo(
    (): FolderContext => ({
      inResults,
      resultSetupOf: page.find.resultSetup,
      resultSetups,
      homes,
      folders,
      pathOf: page.find.path,
      colorOf: viewColorOf,
      readings: readingsOfFaces,
      sessionFolders: sessionWorld.folders,
    }),
    [
      inResults,
      page,
      resultSetups,
      homes,
      folders,
      viewColorOf,
      readingsOfFaces,
      sessionWorld.folders,
    ],
  )
  /** The Holes box's rows: made again as what they read changes, never for a hover (D-11). */
  const holesRowViews = useMemo(
    () =>
      holesOpen
        ? holesRowViewsOf(holesRows, {
            units,
            locked,
            nameOf: groupName,
            drawnHoleOf,
            splitTipOf: splitTip,
            thread: threadContext,
            folder: folderContext,
          })
        : [],
    [
      holesOpen,
      holesRows,
      units,
      locked,
      groupName,
      drawnHoleOf,
      splitTip,
      threadContext,
      folderContext,
    ],
  )
  /** What the Holes box's rows do, as the page has them now. */
  const holesActionsNow: HolesBoxActions = {
    onHover: (key) => setHoleFocus((was) => ({ ...was, hover: key })),
    onToggle: (key) => {
      setHoleFocus((was) => {
        const open = new Set(was.open)
        if (!open.delete(key)) {
          open.add(key)
        }
        return { ...was, open }
      })
      // Review Plan's Feature section, always there, shows the group a row opens; selected where
      // the box stands, so no setup opens over it.
      const row = holesRows.find((each) => each.key === key)
      if (inResults && row) {
        select.selectFeature(row.group.holes[0]!.tag, { in: select.selected.folder })
      }
    },
    onIsolate: (key) =>
      setHoleFocus((was) => ({ ...was, isolated: was.isolated === key ? null : key })),
    onFolder: (key, folderId) => {
      const row = holesRows.find((each) => each.key === key)
      if (!row) {
        return
      }
      const lead = row.group.holes[0]!
      const folder = folderId
        ? sessionWorld.folders.find((each) => each.id === folderId)
        : undefined
      const reading = folder ? readingCutBy(readingsOfFaces, lead.regions, folder) : undefined
      const done =
        folder && reading
          ? editPlan(
              pinActionOf(folder, pinToTags(sessionWorld, folder.id, reading.key), sessionWorld),
            )
          : folderId === null
            ? editPlan({ kind: 'openRegions', regions: row.regions })
            : null
      if (done && 'refused' in done) {
        refuse(done.refused)
      }
    },
    onThread: (key, threading) => {
      const row = holesRows.find((each) => each.key === key)
      if (row) {
        setThreads(row.group.holes, threading)
      }
    },
    // Plan Part's group opens in its feature box, over the Holes box; Review Plan's Feature
    // section is always there, so a row opened there is the group selected.
    onDetails: (key) => {
      const row = holesRows.find((each) => each.key === key)
      // Selected where the box stands: no folder opens over it, and ‹ Holes goes back.
      if (row) {
        select.selectFeature(row.group.holes[0]!.tag, { in: select.selected.folder })
      }
    },
    onClose: toggleHoles,
  }
  const holesActionsRef = useRef(holesActionsNow)
  useLayoutEffect(() => {
    holesActionsRef.current = holesActionsNow
  })
  // One set for the box's life, each the page's latest: its rows are not drawn again for a hover.
  const holesActions = useMemo((): HolesBoxActions => {
    const now = () => holesActionsRef.current
    return {
      onHover: (key) => now().onHover(key),
      onToggle: (key) => now().onToggle(key),
      onIsolate: (key) => now().onIsolate(key),
      onFolder: (key, folderId) => now().onFolder(key, folderId),
      onThread: (key, threading) => now().onThread(key, threading),
      ...(inResults ? {} : { onDetails: (key: string) => now().onDetails?.(key) }),
      onClose: () => now().onClose(),
    }
  }, [inResults])
  /** The Holes box as the page shows it (D-11): a row per group, with what its rows do. */
  const holesBox: { view: HolesBoxView; actions: HolesBoxActions } | null = holesOpen
    ? {
        view: {
          heading: `${plural(holesCount, 'hole')} in ${plural(holesRows.length, 'group')}`,
          unit: units,
          note: inResults ? THREADS_IN_PLAN_PART : null,
          hover: holesFocus.hover,
          open: holesFocus.open,
          isolated: holesFocus.isolated,
          reveal: holesFocus.reveal,
          rows: holesRowViews,
        },
        actions: holesActions,
      }
    : null
  /** The group being edited, as its edit shows it: each hole a chip, those staged out struck through. */
  const groupChips = ((): GroupChipsView | null => {
    const editing = session.group
    if (!editing) {
      return null
    }
    const out = new Set(groupOut(session.staged).map((hole) => hole.tag))
    return {
      title: editing.name,
      holes: editing.holes.map((hole, at) => ({
        tag: hole.tag,
        label: `Hole ${at + 1}`,
        regions: hole.regions,
        out: out.has(hole.tag),
      })),
      onToggle: session.toggle,
    }
  })()
  const groupEditView: GroupEditView | null = groupChips && {
    ...groupChips,
    nudging: session.nudging,
    footer: footerOf({ kind: 'group' }, session.staged, ignoredNow),
    onDiscard: session.discard,
    // Take N out closes what is open under its box, as every card's Confirm does (D-87).
    onConfirm: closingOn(session.confirm),
  }
  const featureBoxView = ((): FeatureBoxView | null => {
    if (!selectedFeature) {
      return null
    }
    const tag = selectedTag
    const regions = [...featureRegions]
    // A hole's group is read as the hole selected is: its Pin to… and where it is read from.
    const own = selectedGroup && tag ? [...(featureOf(tag)?.regions ?? [])] : regions
    const holes = selectedGroup?.holes ?? []
    const custom = tag !== null && isCustomKey(tag)
    const type = tag && !custom ? featureOf(tag)?.type : undefined
    const exactType = sessionWorld.readings.find((reading) =>
      sameSet(reading.regions, regions),
    )?.type
    const shownType = custom ? exactType : (type ?? exactType)
    const toggleIgnore = ignoreToggleOf(sessionWorld, regions)
    // Each action takes a custom feature's regions from it, which removes it: its key, by place,
    // would name the next one, so the selection goes.
    const act = (action: DraftAction) => {
      const done = editPlan(action)
      if (custom && done && !('refused' in done)) {
        clearFeature()
      }
    }
    return {
      back: backLabel({
        folderName: open?.name ?? null,
        tray: trayOpen,
        holes: holesOpen,
        part: openId === PART_INFO,
      }),
      title: tag
        ? custom
          ? (featureOf(tag)?.label ?? 'Custom feature')
          : selectedGroup
            ? countedName(featureOf(tag)?.label ?? 'Hole', holes.length, true)
            : featureTypeLabel(type ?? 'feature')
        : `Region ${String(selectedFeature.region)}`,
      status: regionStatus(sessionWorld, regions),
      // A group's holes are edited by the group, not one at a time.
      pencils:
        locked || noprep || holes.length > 1
          ? []
          : editPencils(sessionWorld, regions).map((pencil) => ({
              key: `${pencil.folderId} ${pencil.key}`,
              label: pencil.label,
              color: folderColor(pencil.folderId),
              onEdit: () => {
                if (!held()) {
                  editFrom(pencil.folderId, {
                    key: pencil.key,
                    ref: pencil.ref,
                    regions: pencil.regions,
                    label: pencil.name,
                  })
                }
              },
            })),
      actions: locked
        ? null
        : {
            pinTo: pinToMenu(sessionWorld, own, noprep),
            // Pin to… pins that reading and takes over (D-33); held there already, nothing. A hole's
            // group is pinned whole, each hole as read that way, in one step.
            onPin: (item) => {
              const folder = sessionWorld.folders.find((each) => each.id === item.folderId)
              if (!folder || folder.held.some((each) => sameSet(each.regions, own))) {
                return
              }
              act(
                pinActionOf(folder, pinToTags(sessionWorld, item.folderId, item.tag), sessionWorld),
              )
            },
            pinColor: folderColor,
            leaveOpenDisabled: allOpen(sessionWorld, regions),
            onLeaveOpen: () => act({ kind: 'openRegions', regions }),
            ignoreLabel: toggleIgnore.label,
            onIgnore: () => act(toggleIgnore.action),
          },
      locked: locked ? lockedTip : null,
      featureType: shownType ? featureTypeLabel(shownType) : '—',
      readFrom: readFrom(sessionWorld, own),
      regions,
      holes: selectedGroup && tag ? groupBoxOf(tag, selectedGroup) : null,
      thread: tag ? threadOf(tag, selectedGroup) : null,
    }
  })()
  /**
   * A setup's settings on its card (`SetupSettings`, its machine and crib by `SetupMachine`), each
   * change an edit of the setup as it is when made (`SetupSetting`), carried out by `make` — at once
   * on a setup's own card, held on a new setup's (D-90) — with the name of a machine chosen, for its
   * refusal. A machine change refused is said under its Machine (`machineRefusal`).
   */
  const settingsOf = (
    setup: DraftSetup,
    make: (setting: SetupSetting, machine?: string) => void,
    card: Pick<
      ComponentProps<typeof SetupSettings>,
      'color' | 'analysis' | 'onFlip' | 'onPick' | 'onAnalyze' | 'zAxis'
    >,
  ) => {
    const machine = machineOf(setup.machineProfileId)
    return (
      <SetupSettings
        setup={setup}
        machineFields={
          <SetupMachine
            setup={setup}
            profiles={partProfiles}
            materialId={draft?.inputs.materialId ?? null}
            disabled={locked}
            // Said only while the draft is the one it was refused on: any edit or Undo clears it.
            refused={
              machineRefusal?.setupId === setup.id && machineRefusal.on === draft
                ? machineRefusal.text
                : null
            }
            onMachine={(chosen) =>
              make(
                (setupId) => ({
                  kind: 'setMachine',
                  setupId,
                  machineProfileId: chosen?.id ?? '',
                  processes: chosen?.processes ?? SETUP_PROCESSES,
                }),
                chosen?.name,
              )
            }
            onToolCrib={(toolCrib) =>
              make((setupId) => ({ kind: 'setToolCrib', setupId, toolCrib }))
            }
          />
        }
        machine={machine && { name: machine.name, processes: machine.processes }}
        onWorkholding={
          locked
            ? undefined
            : (workholding) =>
                make((setupId, now) => ({
                  kind: 'setWorkholding',
                  setupId,
                  workholding,
                  processes: processesOf(now),
                }))
        }
        onViseGrip={
          locked
            ? undefined
            : (viseGrip) => make((setupId) => ({ kind: 'setViseGrip', setupId, viseGrip }))
        }
        onProcess={
          locked
            ? undefined
            : (process) =>
                make((setupId, now) => ({
                  kind: 'setProcess',
                  setupId,
                  process,
                  processes: processesOf(now),
                }))
        }
        {...card}
      />
    )
  }
  const folderCard = (() => {
    if (!open || !openAt || !draft) {
      return null
    }
    const { setup, frame } = openAt
    const level = levelOf(open)
    // A frame's direction is read from its features: no analysis of its own to say.
    const direction = frame ? frame.direction : setup.direction
    const analysis = frame ? undefined : analysisOf(direction)
    // A 3+2 setup's tools stay while its own way is analyzed: it reaches others already in.
    const standing = frame || setup.process === '3+2' ? null : standingOf(direction)
    const failed = standing === 'failed'
    const color = cssColor(
      colorOf({ direction, directionIndex: directionIndex(direction), setupId: setup.id }),
    )
    const count = (frame ?? setup).features.length
    const subtitle = `${level === 'frame' ? 'Frame' : 'Setup'} · ${
      count === 0 ? 'no features' : plural(count, 'feature')
    }`
    /** Pick the direction again on the part: another box, so what is staged here waits (D-34). */
    const pick = locked
      ? undefined
      : () => {
          if (!held()) {
            // A question left about an earlier face clicked is not about this pick.
            setFramePrompt(null)
            setTilting(open.id)
          }
        }
    const onAnalyze = locked ? undefined : () => analyze(direction)
    /**
     * Flip: the setup's Machine Z axis reversed, as Pick on part sets it — snapped to the part's own
     * direction, analyzed.
     */
    const flip =
      locked || frame
        ? undefined
        : () => {
            if (held()) {
              return
            }
            const back = reversed(setup.direction)
            const way = model ? matchDirection(model.candidateDirections, back).direction : back
            if (tilt(setup.id, way)) {
              analyze(way)
            }
          }
    /** A 3+2 setup's own card: the whole setup, from every direction its machine tilts to. */
    const tiltedSetup = !frame && setup.process === '3+2'
    /** Its card adds frames (`quickFrame`), but for an edit open in it, whose box it shows. */
    const framesCard = tiltedSetup && !locked && !session.editing && !session.group
    /**
     * Its Z axis picked again in its own card (Pick on part, or its section pressed): the section
     * live, its row filled from the face clicked, the one it has shown till then; Selection Mode or
     * Frames idle until pressed.
     */
    const zPicking = !locked && tilting === open.id
    const zAxis = zPicking
      ? aimRow(
          frame ? 'Tool Z' : 'Part side facing up',
          aimCss ?? color,
          false,
          frame?.direction ?? setup.direction,
        )
      : undefined
    /** Its features worked on here: its own box, or its Z axis picked in it. */
    const worksHere = box === 'folder' || zPicking
    const settings = frame ? (
      <FrameSettings
        frame={frame}
        color={color}
        // An empty frame's direction is picked again on the part; one with features keeps it.
        onPick={frame.features.length === 0 ? pick : undefined}
        zAxis={zAxis}
      />
    ) : (
      settingsOf(
        setup,
        // At once, as one undo step each: a machine refused said under its Machine.
        (setting, chosen) => {
          const action = setting(setup.id, setup)
          const done = editPlan(action, chosen ? { machine: chosen } : {})
          // A 3+2 setup's tilt asked for as the draft shows a machine or process changed.
          if (action.kind === 'setMachine' || action.kind === 'setProcess') {
            askTiltAfter(done)
          }
          if (action.kind === 'setMachine') {
            setMachineRefusal(
              done && 'refused' in done
                ? { setupId: setup.id, text: done.refused, on: draft }
                : null,
            )
          } else {
            refuseIf(done)
          }
        },
        { color, analysis, onFlip: flip, onPick: pick, onAnalyze, zAxis },
      )
    )
    // Each overlap in the colour of the setup it comes from.
    const overlaps = session.overlaps.map((line) => ({
      ...line,
      color: folderColor(line.folderId),
    }))
    const staging: FolderStaging = groupChips
      ? { kind: 'group', ...groupChips }
      : session.editing !== null
        ? {
            kind: 'editing' as const,
            label: editingLabel(session.editing, sessionWorld),
            regions: session.selection,
            effects: session.effects,
          }
        : session.mode === 'adopt'
          ? {
              kind: 'adopt' as const,
              // A group's holes staged alike read as one row, named for the group (D-19).
              rows: adoptRowsOf(session.adopt, holeIndex.groupOf, (tag, count) =>
                countedName(featureOf(tag)?.label ?? 'Hole', count, true),
              ),
              effects: session.effects,
              overlaps,
              miss: session.adoptMiss,
              // A 3+2 setup's tilt as it is read, in its frames too. Listed, as in every Adopt box, only what is staged.
              ...(setup.process === '3+2' ? { tilt: tiltStateOf(setup) } : {}),
            }
          : {
              kind: 'create' as const,
              regions: session.selection,
              effects: session.effects,
              overlaps,
            }
    return (
      <FolderCard
        analyzing={standing === 'analyzing' ? `Analyzing ${directionName(direction)}…` : null}
        failed={
          failed
            ? {
                refusal: refusalOf(direction),
                onRetry: edits ? () => analyze(direction) : undefined,
                onDelete: edits ? () => edits.onRemove(open.id) : undefined,
                deleteLabel: `Delete ${level}`,
              }
            : undefined
        }
        name={open.name}
        icon={LEVEL_ICONS[level]}
        subtitle={subtitle}
        color={color}
        onClose={toInspect}
        // A frame's card goes back to its setup's, where frames are added.
        back={
          frame
            ? {
                label: setup.name,
                onBack: () => {
                  if (held()) {
                    return
                  }
                  session.clearMiss()
                  clearFeature()
                  arrive(setup.id)
                },
              }
            : undefined
        }
        settings={settings}
        zPick={
          zPicking
            ? {
                onBack: () => leaveZPick(),
                footer: aimFooterFor(frame ? 'turnFrame' : 'face'),
                onDiscard: session.discard,
                // A card's Z axis picked again keeps the card open on the setup or frame, as every
                // Z axis Confirm does (D-91). (Called late: `confirmAim` is declared below.)
                onConfirm: () => confirmAim(),
              }
            : undefined
        }
        // A 3+2 setup's card adds frames by a click (`quickFrame`), in place of Selection Mode: what
        // it could take in as its machine Z picked again would face, once picked.
        addFrames={
          worksHere && framesCard
            ? addFramesOf(setup, zPicking && aimedDraft ? aimedDraft : draft)
            : undefined
        }
        tools={
          worksHere && !framesCard
            ? {
                mode: session.mode,
                onMode: (mode: SelectionMode) => {
                  session.setMode(mode)
                  // An edit of the person's in a 3+2 setup or a frame: its tilt asked for where not
                  // in yet.
                  if (setup.process === '3+2') {
                    ensureTilt()
                  }
                },
                noprep,
                overlap: session.overlap,
                onOverlap: session.setOverlap,
                staging,
                nudging: session.nudging,
                onLight: session.setLit,
                footer: footerOf(
                  { kind: 'folder', mode: session.mode },
                  session.staged,
                  ignoredNow,
                ),
                onDiscard: session.discard,
                onConfirm: closingOn(session.confirm),
              }
            : null
        }
      />
    )
  })()
  /** Stop picking a Z axis: the pick goes, and the box with it. */
  const stopAiming = () => {
    session.discard()
    setAiming(false)
    setTilting(null)
  }
  /**
   * A click on a 3+2 setup's card: the face's own axis (a flat face's normal, a round one's axis)
   * snapped to the part's directions, and a frame facing it listed (`stageFace`) — or, listed
   * already, taken off. Frames only: features are added in the frame. A face whose frame the setup
   * has already shows what was clicked (`showClicked`), nothing listed.
   */
  const quickFrame = (
    setup: DraftSetup,
    region: number,
    faceAxis: FaceAxis | null,
    readings: ReadonlyArray<string>,
  ) => {
    if (!draft || !model) {
      return
    }
    if (!faceAxis) {
      refuse('Click a flat face or a round one.')
      return
    }
    // Its tilt directions' features, asked for where not in yet: the frame's, once opened.
    ensureTilt()
    const known = [...model.candidateDirections, ...(model.tiltDirections ?? [])]
    const way = matchDirection(known, faceAxis.direction).direction
    const had = matchDirection(frameDirectionsOf(setup), way)
    // A face a frame it has faces already: what was clicked shows.
    if (had.index >= 0) {
      setFramePrompt(null)
      showClicked(setup, region, frameDirectionsOf(setup)[had.index]!, readings)
      return
    }
    // Nor on a face a setup listed to move in faces: it brings that frame.
    const movingThatWay = framesStaged.some((frame) => {
      const direction = frame.kind === 'setup' ? stagedDirection(frame, draft.setups) : null
      return direction !== null && matchDirection([direction], way).index >= 0
    })
    if (movingThatWay) {
      return
    }
    const pick: AxisPick = { axis: faceAxis.direction, from: faceAxis.kind, flipped: false, region }
    setFramePrompt(null)
    // A setup facing this way already, that could move in: asked which.
    const listedThatWay = framesStaged.some(
      (frame) => frame.kind === 'face' && matchDirection([frame.direction], way).index >= 0,
    )
    if (!listedThatWay) {
      const preview = tryActions(draft, stagedActions(framesStaged, setup.id), partRules)
      const facing = ('draft' in preview ? joinableInto(setup, preview.draft) : []).find(
        (other) =>
          matchDirection([other.direction], way).index >= 0 &&
          !framesStaged.some((frame) => frame.kind === 'setup' && frame.setupId === other.id),
      )
      if (facing) {
        setFramePrompt({ setupId: setup.id, other: facing.id, direction: way, pick })
        return
      }
    }
    const next = stageFace(framesStaged, { direction: way, pick })
    // Tried as Confirm would add them, so one beyond the machine's tilt is never listed.
    const tried = tryActions(draft, stagedActions(next, setup.id), partRules)
    if ('refused' in tried) {
      refuse(refusalText(tried.refused, { setups: draft.setups, maxTiltOf: partRules.maxTiltOf }))
      return
    }
    setStagedFrames({ setupId: setup.id, frames: next })
  }
  /**
   * `steps` made in one undo step, all tried first (`editTogether`): the last one's result; null
   * where one was refused, said at the pointer, or nothing could be changed.
   */
  const editSteps = (steps: ReadonlyArray<DraftStep<PlanDraft>>): EditPlanResult | null =>
    draft
      ? (editTogether(steps, { draft, rules: partRules, editPlan, refuse })?.done ?? null)
      : null
  /**
   * A face of 3+2 setup `setup` clicked on its card that its frame facing `way` faces already: the
   * feature the setup holds there (`readings`, the frame's own first) selected, as its row in the
   * tree selects it, its frame's line drawn alone; else that frame shown, standing out on the whole
   * reach, as its Show on the card does. Selecting waits on the leave rule, as the card goes.
   */
  const showClicked = (
    setup: DraftSetup,
    region: number,
    way: PlanDirection,
    readings: ReadonlyArray<string>,
  ) => {
    const frameId = frameIdOf(setup.id, way)
    const inSetup = readings.filter((tag) => page.find.holds(setup.id, tag))
    const tags = [
      ...inSetup.filter((tag) => page.find.holds(frameId, tag)),
      ...inSetup.filter((tag) => !page.find.holds(frameId, tag)),
    ]
    if (tags.length === 0) {
      setShownFrame({ setupId: setup.id, key: JSON.stringify(way) })
      return
    }
    if (held()) {
      return
    }
    select.placeFeature({ tag: tags[0]!, region, readings: tags, chosen: tags.length < 2 })
  }
  /**
   * Confirm on a 3+2 setup's card: the frames listed added, in one undo step. True where they were.
   */
  const confirmFrames = (setup: DraftSetup): boolean => {
    if (framesStaged.length === 0 || !editSteps(stagedActions(framesStaged, setup.id))) {
      return false
    }
    clearAddFrames()
    return true
  }
  /**
   * Confirm a Z axis (D-54), each one undo step: a new setup or frame facing it, or a setup's or
   * frame's direction picked again. Unlike every other Confirm (D-87), it leaves the card open on
   * that setup or frame, to be worked on (Paul), a feature selected before put down. Toolpath is
   * asked to analyze a direction it has not (D-49).
   */
  const confirmAim = () => {
    if (!aimMatch || aimTaken) {
      return
    }
    const { direction } = aimMatch
    // The way it faces already, picked again, or a hair off it (`matchDirection`): nothing to change,
    // the picking ends.
    const facing =
      frameAim?.frame ?? draft?.setups.find((each) => each.id === tilting)?.direction ?? null
    if (facing && matchDirection([facing], direction).index >= 0) {
      clearFeature()
      stopAiming()
      return
    }
    // A frame added or turned: opened at its direction as stored. Never an analysis to ask for.
    if (frameAim) {
      const { setup, frame: turned } = frameAim
      const done = editPlan(frameAimAction(frameAim, direction))
      if (refuseIf(done) || !done || 'refused' in done) {
        return
      }
      const after = done.after.setups.find((each) => each.id === setup.id)
      const frames = after ? frameDirectionsOf(after) : []
      const place = turned
        ? frameDirectionsOf(setup).findIndex((each) => sameDirection(each, turned))
        : frames.length - 1
      const landed = frames[place]
      // Opened at its id as stored, a frame added or turned alike, in place of a feature selected
      // before the picking: the part held as its setup holds it. An empty frame turned keeps the
      // colour picked for it (`pickMovesOf`, below).
      if (landed) {
        clearFeature()
        arrive(frameIdOf(setup.id, landed))
      }
      stopAiming()
      return
    }
    // A setup added or turned: one a 3+2 setup needs the tilt for, asked as the draft shows it
    // (`askTiltAfter`). A setup turned stays open on its card, in place of a feature
    // selected while it was picked.
    if (tilting) {
      if (!tilt(tilting, direction)) {
        return
      }
      clearFeature()
      analyze(direction)
      stopAiming()
      return
    }
    addSetupFacing(direction)
  }
  /**
   * A new setup facing `direction`, with the settings held on its card, in one undo step (D-90):
   * opened on its card, its clicks Selection Mode's (Frames' on a 3+2 setup), and Toolpath asked to
   * analyze a direction it has not (D-49). Whether it was added.
   */
  const addSetupFacing = (direction: PlanDirection): boolean => {
    const id = crypto.randomUUID()
    // One a 3+2 setup needs the tilt for, asked as the draft shows it (`askTiltAfter`).
    const added = editSteps(aimActions(direction, id))
    askTiltAfter(added)
    if (!added) {
      return false
    }
    // Opened, to be worked on (Paul), in place of a feature selected before the picking; opening
    // it ends the picking (`setOpenId`).
    clearFeature()
    arrive(id)
    // A tour ending leaves it open.
    if (tourBefore.current) {
      tourBefore.current.added = { id, mode: tourBefore.current.mode }
    }
    analyze(direction)
    return true
  }
  /**
   * A face clicked while a Z axis is picked (D-48). On a new setup's card, a flat face read as one
   * of the part's directions Toolpath has analyzed, and no other setup faces, adds the setup at once
   * (D-90) — or, refused, says why at the pointer, leaving nothing picked. Any other is a pick, for
   * its Confirm: a round face's (a hole's), read from the end facing the camera, so Flip can turn it
   * first (D-51); one along a direction not analyzed yet, or none of the part's, so a stray click
   * never asks Toolpath for an analysis; and any in the box the tour opened, so the tour changes
   * nothing.
   */
  const pickAxisOf = (region: number, faceAxis: FaceAxis | null) => {
    if (newSetup && faceAxis?.kind === 'plane' && model && !tourOpenedAim()) {
      const match = matchDirection(model.candidateDirections, faceAxis.direction)
      if (
        match.index >= 0 &&
        analysisOf(match.direction) === 'analyzed' &&
        !facingAlready(match.direction)
      ) {
        addSetupFacing(match.direction)
        return
      }
    }
    session.pickAxis(region, faceAxis)
  }
  /**
   * A click in Selection Mode or Frames while a setup's or frame's Z axis is picked again in its
   * card; true where the control clicked goes on to do its own work. The pick is made only by its
   * Confirm: one staged holds (D-34); with none the picking stops, the control going on.
   */
  const leaveZPick = (): boolean => {
    if (session.axis !== null) {
      session.hold()
      return false
    }
    stopAiming()
    return true
  }
  /**
   * A click in a new setup's Selection Mode or Frames with a pick that waits (D-90); true where the
   * control clicked goes on to do its own work. The setup is added the way picked and its own card
   * goes on, live where clicked, a Selection Mode control doing its work too (a mode, On overlap).
   * A pick another setup faces holds (D-34). In Frames, whose controls are the stand-in's, no
   * control's own work is done, and a Show… adds nothing.
   */
  const addFromBack = ({ frames, preview }: BackClick): boolean => {
    if (!aimMatch || aimTaken) {
      session.hold()
      return false
    }
    return !preview && addSetupFacing(aimMatch.direction) && !frames
  }
  /**
   * A new setup's card, the one it is made in (Add setup): a setup's card whole, as `addSetup` will
   * make it (`newSetup`), its Machine Z axis live. Its settings change from the start, held till it
   * is added (D-90). A pick that waits is added by Add setup or by a click in Selection Mode or
   * Frames; added either way, the new setup's card stays open to work on.
   */
  const newSetupCard = (() => {
    if (!newSetup || !draft) {
      return null
    }
    const { setup } = newSetup
    const color = aimCss
    /** A setting changed: held for the setup's adding, tried first as it will be made. */
    const holdSetting = (setting: SetupSetting, machine?: string) => {
      const settings = [...heldSettings, setting]
      const tried = tryActions(
        draft,
        newSetupSteps(draft.setups, { id: AIMED, afterId: addingAfter, settings }),
        partRules,
      )
      if ('refused' in tried) {
        const text = refusalText(tried.refused, {
          machine,
          setups: tried.on.setups,
          maxTiltOf: partRules.maxTiltOf,
        })
        // A machine refused is said under its Machine, as on a setup's own card.
        if (setting(AIMED, setup).kind === 'setMachine') {
          setMachineRefusal({ setupId: AIMED, text, on: draft })
        } else {
          refuse(text)
        }
        return
      }
      setMachineRefusal(null)
      setAdding((was) => ('afterId' in was ? { ...was, settings } : was))
    }
    /** Its footer: Add setup adds it, the new setup's card staying open to work on (D-90). */
    const ends = {
      footer: aimFooterFor('add'),
      onDiscard: session.discard,
      onConfirm: confirmAim,
    }
    return (
      <FolderCard
        name={setup.name}
        icon={LEVEL_ICONS.setup}
        subtitle={undefined}
        color={color}
        onClose={stopAiming}
        settings={settingsOf(setup, holdSetting, {
          color,
          zAxis: aimRow('Part side facing up', color),
        })}
        // Selection Mode or Frames wait for a pick (dimmed); once one waits, pressed, it is added.
        zPick={{ ...ends, onBack: aimMatch ? addFromBack : undefined }}
        // A 3+2 setup's Frames, as an open 3+2 setup's card shows them, in Selection Mode's place:
        // what it could take in as it faces the way picked, nothing before a pick.
        addFrames={setup.process === '3+2' ? addFramesOf(setup, aimedDraft) : undefined}
        tools={
          setup.process === '3+2'
            ? null
            : {
                mode: session.mode,
                // Reached only as the click adds the setup (`addFromBack`): the mode chosen is its
                // card's, a tour ending leaving it too.
                onMode: (mode: SelectionMode) => {
                  if (tourBefore.current?.added) {
                    tourBefore.current.added.mode = mode
                  }
                  session.setMode(mode)
                },
                noprep,
                overlap: session.overlap,
                onOverlap: session.setOverlap,
                staging:
                  session.mode === 'adopt'
                    ? {
                        kind: 'adopt',
                        rows: [],
                        effects: session.effects,
                        overlaps: [],
                        miss: null,
                      }
                    : { kind: 'create', regions: [], effects: session.effects, overlaps: [] },
                nudging: false,
                onLight: session.setLit,
                // Never shown: the pick's footer stands in for it (`zPick`).
                ...ends,
              }
        }
      />
    )
  })()
  /** A new setup's or frame's Z axis picked (Add setup, Add frame), in a box of its own. */
  const aimBox = (
    <AimBox
      // The name it is added with, as the plan names a new one.
      name={
        frameAim
          ? `Frame ${frameDirectionsOf(frameAim.setup).length + 1}`
          : nextName(
              (draft?.setups ?? []).map((setup) => setup.name),
              'Setup',
            )
      }
      icon={LEVEL_ICONS[frameAim ? 'frame' : 'setup']}
      color={aimCss}
      onClose={stopAiming}
      row={aimRow(frameAim ? 'Tool Z' : 'Part side facing up', aimCss, true)}
      footer={aimFooterFor(frameAim ? 'addFrame' : 'add')}
      onDiscard={session.discard}
      // Never closes the card: it opens on what it adds or turns (`confirmAim`).
      onConfirm={confirmAim}
    />
  )
  const rightBox =
    box === 'aim' ? (
      // A direction picked again is picked in its own card; a new setup in its card whole, but
      // where no setup can be added now (an Undo filled the plan again), in the box.
      tilting !== null ? (
        folderCard
      ) : (
        (newSetupCard ?? aimBox)
      )
    ) : box === 'group' && groupEditView ? (
      <GroupEditBox view={groupEditView} onLight={session.setLit} />
    ) : box === 'feature' && featureBoxView ? (
      <FeatureBox view={featureBoxView} onBack={clearFeature} onLight={session.setLit} />
    ) : box === 'folder' || box === 'folded' ? (
      folderCard
    ) : box === 'tray' && trayOpen ? (
      <TrayBox
        tray={trayOpen}
        onClose={toInspect}
        lockedTip={locked ? lockedTip : null}
        staging={
          locked
            ? null
            : {
                regions: session.selection,
                struck:
                  trayOpen === 'ignore'
                    ? session.selection.filter((region) => ignoredNow.includes(region))
                    : [],
                split: session.effects.split,
                nudging: session.nudging,
                onLight: session.setLit,
                footer: footerOf({ kind: 'tray', tray: trayOpen }, session.staged, ignoredNow),
                onDiscard: session.discard,
                onConfirm: closingOn(session.confirm),
              }
        }
      />
    ) : box === 'holes' && holesBox ? (
      <HolesBox view={holesBox.view} actions={holesBox.actions} />
    ) : openId === ASSEMBLY_INFO && !selectedFeature ? (
      <section aria-label={`${part.assemblyName} details`} className={GLASS}>
        <div className="min-h-0 flex-1 overflow-y-auto">
          <CardHeader
            name={part.assemblyName}
            icon={StackIcon}
            subtitle="Assembly · 1 part"
            color={undefined}
            closeLabel="Close"
            onClose={toInspect}
          />
          <AssemblyDefaults
            assemblyId={part.assemblyId}
            defaults={part.assemblyDefaults}
            locked={locked}
            onChanged={onChanged}
          />
        </div>
      </section>
    ) : box === 'part' ? (
      partDetails
    ) : (
      <PromptBox headingRef={promptHeading} />
    )
  // The candidate pop-up by the pointer (D-15).
  const choice = !inResults ? session.choice : null
  const choicePopup = choice ? (
    <ChoicePopup
      title={`Region ${choice.region} is in ${choice.candidates.length} features`}
      at={choice.at}
      rows={choice.candidates.map((candidate) => ({
        key: candidate.key,
        regions: candidate.regions,
        // A 3+2 setup's features are cut from many directions: its rows say which.
        ...choiceRow(
          sessionWorld,
          candidate,
          sessionAt.kind !== 'folder' ||
            choice.act === 'select' ||
            Boolean(folderOf(sessionWorld, sessionAt.id)?.reaches),
        ),
      }))}
      onLight={session.setLit}
      onPick={session.choose}
      onCancel={session.cancelChoice}
      onClickOff={session.clickOffChoice}
    />
  ) : null

  /** The Not machined list, opened from the coverage bar. */
  const notMachinedBox = (
    <NotMachinedPanel features={rows.length} unfinished={unfinishedCount} onClose={closeList}>
      <NotMachinedList
        rows={listRows}
        groups={listGroups}
        openIndex={openRow}
        reveal={reveal}
        // A line pressed is selected, which opens it — alike holes lit together, the first
        // selected; the open line pressed is put down.
        onOpen={(items) => {
          if (items === null) {
            clearFeature()
            return
          }
          const tags = items.flatMap((at) => listRows[at]?.tag ?? [])
          if (tags.length > 1) {
            showTogether(tags)
            return
          }
          selectListRow(listRows[items[0]!])
        }}
        onHover={list.setHover}
        lookOf={(tag) => {
          const feature = featureOf(tag)
          return feature
            ? {
                label: feature.label,
                color: colorOfTag(tag),
                hole: holeKindOf(feature.type) !== null,
              }
            : undefined
        }}
        onZoom={(regions, tag) =>
          setFrame(frameRequestFor(regions, tag ? featureOf(tag)?.direction : null))
        }
        isolated={isolatedTag}
        onIsolate={isolateFromList}
        isolateBlocked={(tag) => (isTrimmed(tag) ? TRIMMED_ISOLATE : null)}
      />
    </NotMachinedPanel>
  )
  /** Over the tree: the coverage bar of the view up. */
  const coverageHead = draft ? (
    <div className="flex flex-col gap-2 border-b border-gray-100 px-3 py-2 dark:border-zinc-800">
      {/* The view is the part's stage: Plan Part the constraints, Review Plan the results. */}
      <CoverageBar
        coverage={inResults ? resultCoverage : coverage}
        counts={inResults ? resultCounts : counts}
        open={list.open}
        onToggle={toggleList}
      />
    </div>
  ) : null
  /*
    The tree's button, scoped to what is open: Add setup, after the setup open or the setup of the
    frame open (else last), opening the box that picks its Z axis on the part — pressed again, it
    stops. With no setups yet and a plan of Toolpath's of the draft as saved, Auto setups and Auto
    plan state it. Ignoring faces is the Ignore row's, in the tree. Results is read-only: nothing is
    added there.
  */
  /** The setup a new one goes after: the one open, or the open frame's; none, last. */
  const addAfter = openAt?.setup ?? null
  /** Whether the plan can take an action here (`actionsFor`), as the package offers it. */
  const offers = (kind: DraftActionKind, target: ActionTarget) =>
    draft !== null && actionsFor(draft, target, partRules).includes(kind)
  /** The 3+2 setup open, or the setup of the frame open: where Add frame adds one. */
  const frameSetup = openAt?.setup.process === '3+2' ? openAt.setup : null
  /**
   * Start picking a Z axis for a new setup or frame — or stop, pressed again: Pick a face always
   * stops adding one, whatever was open as it started.
   */
  const startAdding = (target: AddTarget) => {
    if (held()) {
      return
    }
    const again = 'frameOf' in target ? addingFrame : addingSetup
    // The person's own box from here, whoever opened the one before.
    tourAimed.current = false
    // Each new setup's card has the same id (`AIMED`): one refused on the last is not this one's.
    setMachineRefusal(null)
    setAdding(target)
    setAiming(!again)
    setTilting(null)
  }
  /** One of the tree's buttons: disabled with why, where it can't be pressed now. */
  const footButton = (
    label: string,
    tip: string,
    blocked: string | null,
    onClick: () => void,
    pressed?: boolean,
  ) => (
    <Tooltip tip={blocked ?? tip}>
      <span className="inline-flex">
        <Button
          variant={pressed ? 'info' : 'secondary'}
          className="px-1.5"
          aria-pressed={pressed}
          disabled={blocked !== null}
          onClick={onClick}
        >
          <span className="flex items-center gap-1">
            <PlusIcon className="size-3.5" weight="bold" aria-hidden />
            {label}
          </span>
        </Button>
      </span>
    </Tooltip>
  )
  const folderButtons = (
    <>
      {autoFolders ? (
        <Tooltip
          tip={locked ? lockedTip : 'Add a setup for each setup of Toolpath’s plan, no pins.'}
        >
          <span className="inline-flex">
            <Button variant="secondary" className="px-1.5" disabled={locked} onClick={autoFolders}>
              Auto setups
            </Button>
          </span>
        </Tooltip>
      ) : null}
      {autoPlan ? (
        <Tooltip
          tip={locked ? lockedTip : 'Add Toolpath’s plan: a setup per setup, each feature pinned.'}
        >
          <span className="inline-flex">
            <Button variant="secondary" className="px-1.5" disabled={locked} onClick={autoPlan}>
              Auto plan
            </Button>
          </span>
        </Tooltip>
      ) : null}
      {edits
        ? footButton(
            addingSetup ? 'Pick a face' : 'Add setup',
            addingSetup
              ? 'Stop adding a setup.'
              : 'Add a setup: click a face or a hole on the part for its Z axis.',
            !model
              ? 'Waiting for the part’s model'
              : offers('addSetup', { part: true })
                ? null
                : `A plan holds at most ${MAX_SETUPS} setups`,
            () => startAdding({ afterId: addAfter?.id ?? null }),
            addingSetup,
          )
        : null}
      {edits && frameSetup
        ? footButton(
            addingFrame ? 'Pick a face' : 'Add frame',
            addingFrame
              ? 'Stop adding a frame.'
              : 'Add a frame: click a face or a hole on the part for its tool direction.',
            !model ? 'Waiting for the part’s model' : null,
            () => startAdding({ frameOf: frameSetup.id }),
            addingFrame,
          )
        : null}
    </>
  )
  /**
   * An editable plan with no folder: the tree says nothing of it, since the folder buttons at the
   * foot of the list are the way to add one.
   */
  const noFolders = !inResults && draft !== null && tree.length === 0 && edits !== undefined
  /**
   * In the results' place while they are read, the one wait the page shows: "Planning…" while
   * Toolpath is at work on the plan, or an Apply or ask is on its way to it; unlabelled while the
   * plan it made is only being read. A read that failed is said in the page's messages, with Retry.
   */
  const resultsWait = resultsFailed ? null : (
    <Loading {...(settling || isWaiting(part.state) ? { label: 'Planning…' } : {})} />
  )
  /** The part's own tree, or — while it is read — its row and the wait; failing, its row alone. */
  const treeBody =
    draftState.state === 'loading'
      ? inAssemblyTree(null, <Loading />)
      : draftState.state === 'error'
        ? inAssemblyTree(null)
        : inResults
          ? inAssemblyTree(
              <>
                {/* Until the run's results are read, a loader in their place: none of the last. */}
                {resultsPending ? (
                  resultsWait
                ) : (
                  <ResultsTree
                    partName={part.name}
                    partNote={partNote}
                    current={active}
                    groups={resultGroups}
                    tray={tray}
                    results={results}
                    openSetup={openSetup}
                    onOpenSetup={(idx) => (idx === null ? openPartRow() : select.selectFolder(idx))}
                    colorOf={viewColorOf}
                    // A feature row selects the feature in its setup, which the Feature section
                    // shows; focus stays on the row, for ↑ and ↓ (IN-53).
                    onFeature={(idx, tag) => select.selectFeature(tag, { in: idx })}
                    selectedTag={selectedTag}
                    shownTags={shownTags}
                    dfmReasonsOf={dfmReasonsOf}
                    onHoverRow={setHoveredRow}
                    setups={saved?.setups}
                    machineName={(id) => machineOf(id)?.name ?? null}
                    pressed={pressedRow}
                    onPress={setPressedRow}
                  />
                )}
              </>,
            )
          : inAssemblyTree(
              <>
                <PlanTree
                  partName={part.name}
                  partNote={partNote}
                  partActions={stockActions}
                  current={active}
                  groups={constraintGroups}
                  tray={tray}
                  setups={tree}
                  summaries={summaries}
                  partSummary={partSummary}
                  // The part row reads active only while it is selected.
                  openId={open?.id ?? (openId === PART_INFO ? PART_ROW : '')}
                  // The tree follows the selected feature while it is in a folder (IN-27).
                  selection={treeSelection}
                  colorOf={viewColorOf}
                  // The part row shows the part's details only while pressed; pressed again, or
                  // with anything else open, it goes back to Inspect (D-28). The leave rule
                  // holds it, as it does a folder or a row's pick (D-34).
                  onOpenPart={() => {
                    if (held()) {
                      return
                    }
                    // In an assembly, the press that made the part active opens its details too.
                    const showInfo = openId === PART_ROW || claimedNow.current
                    session.clearMiss()
                    select.selectFolder(null)
                    if (showInfo) {
                      setOpenId(PART_INFO, undefined, false)
                    }
                  }}
                  // The active folder pressed again goes back to Inspect.
                  onOpen={(id) => {
                    if (held()) {
                      return
                    }
                    session.clearMiss()
                    select.selectFolder(id === openId ? null : id)
                  }}
                  // A feature row picks the feature: the feature box replaces the box that was
                  // open, with a way back; the folder stays active (D-28).
                  onSelect={(next) => {
                    if (held()) {
                      return
                    }
                    const tag = featureOf(next.tag)?.tag ?? next.tag
                    select.placeFeature({
                      tag,
                      region: null,
                      readings: [tag],
                      chosen: true,
                    })
                  }}
                  picked={picked}
                  onPick={setPicked}
                  edits={edits}
                  lockedTip={lockedTip}
                  analysisOf={analysisOf}
                  failedOf={failedOf}
                  onHoverFolder={(id) => setHoveredRow(id ? { kind: 'folder', id } : null)}
                  notes={rowNotes}
                />
                {/* No folder on a plan that can't take one: said once, as the tree says its
                    other empty lists. One that can take one says nothing: the foot's buttons
                    are the way to add one, where they stay once there is a folder. */}
                {tree.length === 0 && active && !noFolders ? (
                  <p className="px-2 py-1.5 text-xs text-gray dark:text-zinc-400">No setups</p>
                ) : null}
              </>,
            )
  // With no setups of its own, Toolpath makes them all: the switch changes nothing, and is not shown.
  const mayAddSwitch =
    view === 'constraints' && draft && draft.setups.length > 0 ? (
      <MayAddSetupsSwitch
        value={draft.mayAddSetups}
        locked={locked ? lockedTip : null}
        onChange={(mayAddSetups) => refuseIf(editPlan({ kind: 'setMayAddSetups', mayAddSetups }))}
      />
    ) : null
  /** Under the tree: whether Toolpath may add setups, at the left, and the folder buttons. */
  const panelFoot = (
    <>
      {/* The tree's buttons, in one place whether or not there is a setup yet. */}
      {view === 'constraints' && (edits || autoFolders || mayAddSwitch) ? (
        <div className="flex shrink-0 items-center gap-2 border-t border-gray-100 px-2 py-2 dark:border-zinc-800">
          <div className="min-w-0 flex-1">{mayAddSwitch}</div>
          <div data-tour="plan-add" className="flex shrink-0 items-center gap-1">
            {folderButtons}
          </div>
        </div>
      ) : null}
    </>
  )
  /** Over the tree: the page's messages, then the coverage bar — but while the results are read. */
  const panelHead = (
    <>
      {messageSlot}
      {resultsPending ? null : coverageHead}
    </>
  )
  /** Where this part's subtree goes in the assembly's tree, kept by its shell; null, its own. */
  const treeSlot = treeSlots?.slots.get(part.id) ?? null

  return (
    <>
      {active ? (
        <>
          {/* Drawn in the Plan page's one viewer (`PlanShell`): the part, its overlays and handlers. */}
          <PartViewer
            partId={part.id}
            explodePlan={resultsPending ? null : explodePlan}
            explodeRuleTags={explodeRuleTags}
            explodeRuleHighlights={explodeRuleHighlights}
            onInspectFeature={resultsPending ? undefined : inspectExplodedFeature}
            withoutFeatures={viewerWithout}
            stockGlb={stockMesh.glb}
            stockMeshKey={stockMesh.key}
            stockScope={stockMesh.scope}
            onStockError={stockMesh.onDecodeError}
            stockStatus={stockMesh.status}
            // Review Plan's alone: the open setup's vise, the toolbar's Vise greyed without one.
            fixtureGlb={inResults ? viseGlb : undefined}
            pinches={pinches}
            {...(resultsPending ? {} : initialStock)}
            selection={resultsPending ? undefined : viewerSelection}
            highlights={resultsPending ? undefined : highlights}
            arrows={resultsPending ? undefined : viewerArrows}
            arrowsOff={resultsPending ? null : arrowsOff}
            arrowColors={arrowColors}
            bouncingArrow={bouncingArrow}
            ownArrows={resultsPending ? undefined : ownArrows}
            tiltReach={resultsPending ? null : reachDrawn}
            regionHighlights={resultsPending ? undefined : withRegionTools}
            regionHatches={resultsPending ? undefined : regionHatches}
            pickedRegions={resultsPending ? undefined : pickedRegions}
            theme={viewerTheme}
            onPickFeature={resultsPending ? undefined : onPickFeature}
            onHoverFeature={!resultsPending && onPickFeature ? setHovered : undefined}
            // Worked out once per mesh, wherever the plan can be edited, Review Plan too: a click
            // drawing a feature takes the faces between, and what's left of a feature an edit cuts
            // is cut by them.
            onFaceGraph={!noprep && !locked ? takeFaceGraph : undefined}
            hoveredFeatures={resultsPending ? undefined : hoveredFeatures}
            sharpCorners={resultsPending ? undefined : sharpCorners}
            sheets={sheets}
            statedThreads={statedThreads}
            hoverNote={resultsPending ? undefined : hoverNote}
            // The card says the way a feature is cut, which only Toolpath's plan knows: none in Plan
            // Part, where it could only name each direction's reading, or before the plan is read.
            // The face under the pointer is lit and picked as ever.
            featureHover={inResults && enginePlan !== null}
            hoverFeature={inResults ? hoverFeature : undefined}
            // The page colours its folders and draws its own direction arrows.
            directions={false}
            activeDirection={activeDirection}
            // Turned to the held folder's direction, else the first setup's — the way the part is
            // first held — else as drawn; in Results, the open setup's, else Toolpath's first. Never
            // by a click on the part: that would move the part out from under the pointer.
            viewDirection={viewDirection}
            onReport={takeReport}
            // Directions analyzed since the report was read: read it again, for their features.
            reportKey={reportKeyOf(part)}
            analysis={modelOf(part.state)}
            // A zoom is asked of what is selected or listed: it goes with that.
            frameRegions={frame}
            isolate={!resultsPending && isolatedTag !== null}
            isolateRegions={resultsPending ? undefined : isolateRegions}
            onMiss={resultsPending ? undefined : clickOff}
            explodeByRules={resultsPending ? undefined : explodeByRules}
            // Among the assembly's other parts, ghosted round this one, the one it is cut from.
            stockPartId={assembly ? stockPartId : null}
            // The page's messages say why the part has no model, with Retry: not over the part too.
            quietFailures
            // That Retry reads the model again for the viewer too.
            retryKey={inputs.modelTry}
          />

          {/* Bottom left, as on the Estimate page: the in/mm switch. */}
          <div className="absolute bottom-4 left-4 z-30">
            <UnitsToggle />
          </div>
          {flash ? <FlashChip key={flash.key} flash={flash} /> : null}
          <DebugPanel part={part} ui={uiState} />

          {/* Top centre, between the part's name and its actions: what the part is painted by. Not
              while there is no plan to paint: no folder in Plan Part; in Review Plan, while its
              results are read, and until Toolpath's plan and the part's report are both in
              (`hasPlan`). */}
          {hasPlan ? (
            <div className="pointer-events-none absolute inset-x-0 top-0 z-30 flex justify-center pt-6">
              <div className="pointer-events-auto">
                <ViewModeToggle mode={paintMode} modes={offeredModes} onChoose={viewMode.choose} />
              </div>
            </div>
          ) : null}
          <div className="pointer-events-none absolute inset-x-0 top-0 z-20 flex items-start justify-between gap-4 px-6 pb-4 pt-6">
            <div className="min-w-0">
              <h1 className="truncate text-lg font-bold text-gray-600 dark:text-zinc-50">
                {part.name}
                {assembly && countLabel(part.count) ? (
                  <span className="ml-2 text-sm font-medium text-gray-300 dark:text-zinc-400">
                    {countLabel(part.count)}
                  </span>
                ) : null}
              </h1>
              {part.size ? (
                <p className="text-xs text-gray-300 dark:text-zinc-400">{part.size}</p>
              ) : null}
            </div>
            <ActionsBar actions={actionsBar} />
          </div>
        </>
      ) : null}

      {treeSlots ? (
        <>
          {/*
            Every part's subtree in the assembly's tree, kept by its shell: a press or focus in it
            makes this part the active one first, then acts here as on the part planned.
          */}
          {treeSlot
            ? createPortal(
                <div
                  role="presentation"
                  data-part-subtree={part.id}
                  className="contents"
                  onPointerDownCapture={claimAt}
                  onClickCapture={dropHeldClick}
                  // Its click landed: the press that made the part active is over.
                  onClick={() => {
                    claimedNow.current = false
                  }}
                  onFocusCapture={claimFocus}
                >
                  {treeBody}
                </div>,
                treeSlot,
              )
            : null}
          {active && treeSlots.head ? createPortal(panelHead, treeSlots.head) : null}
          {active && treeSlots.foot ? createPortal(panelFoot, treeSlots.foot) : null}
        </>
      ) : (
        <PlanListPanel head={panelHead} foot={panelFoot}>
          {treeBody}
        </PlanListPanel>
      )}

      {active && draft && !inResults ? (
        <div data-panel-room className={RIGHT_SLOT}>
          {/* Plan Part's right column, one box at a time (D-28): the coverage bar's list is one. */}
          <ResizablePanel
            id="plan-right"
            side="right"
            defaultWidth={320}
            minWidth={list.open ? LIST_MIN_WIDTH : 260}
            maxWidth={640}
            widthOnly
          >
            <div className="flex min-h-0 flex-auto flex-col gap-3">
              <div className={RIGHT_BOX}>{list.open ? notMachinedBox : rightBox}</div>
            </div>
          </ResizablePanel>
        </div>
      ) : active && draft && !resultsPending ? (
        <div data-panel-room className={RIGHT_SLOT}>
          {/*
            Review Plan's right column (D-30, unchanged), absent while the results are read: the
            tree’s loader is the one wait said. It holds the Not machined list while it is open,
            else the part with its DFM watch list, over the Feature section, always there. One width
            for the column, and no height to drag: each box hugs what it shows, the two share the
            room evenly where both want more, and each scrolls within itself.
          */}
          <ResizablePanel
            id="plan-right"
            side="right"
            defaultWidth={320}
            minWidth={list.open ? LIST_MIN_WIDTH : 260}
            maxWidth={640}
            widthOnly
          >
            <div className="flex min-h-0 flex-auto flex-col gap-3">
              {list.open ? (
                <div data-tour="plan-not-machined" className={RIGHT_BOX}>
                  {notMachinedBox}
                </div>
              ) : holesBox ? (
                <div className={RIGHT_BOX}>
                  <HolesBox view={holesBox.view} actions={holesBox.actions} />
                </div>
              ) : (
                <div className={topFold.folded ? RIGHT_BOX_FOLDED : RIGHT_BOX}>{partDetails}</div>
              )}
              <div className={RIGHT_BOX}>{featureSection}</div>
            </div>
          </ResizablePanel>
        </div>
      ) : null}
      {active ? choicePopup : null}
    </>
  )
}

/** A question asked before a change worth a second thought; every one of them undo takes back. */
const Ask: FC<{
  title: string
  message: string
  action: string
  /** What saying no is called. */
  dismiss?: string
  danger?: boolean
}> = ({ title, message, action, dismiss = 'Cancel', danger = false }) => (
  <Dialog variant={danger ? 'danger' : 'success'}>
    <Dialog.Title>{title}</Dialog.Title>
    <Dialog.Message>{message}</Dialog.Message>
    <Dialog.Actions>
      <Dialog.Dismiss>{dismiss}</Dialog.Dismiss>
      <Dialog.Confirm>{action}</Dialog.Confirm>
    </Dialog.Actions>
  </Dialog>
)

/**
 * Before rows are removed that include folders, which take what is in them along (FLD12, MAP60):
 * one folder by name, else the rows with how many of them are folders.
 */
const removeRows = (rows: number, folders: ReadonlyArray<string>) =>
  rows === 1 && folders.length === 1 ? (
    <Ask
      danger
      title={`Remove ${folders[0]!}?`}
      message="It goes with everything in it and everything pinned there. Undo puts it back."
      action="Remove"
    />
  ) : (
    <Ask
      danger
      title={`Remove ${rows} rows?`}
      message={
        folders.length === 1
          ? 'One of them is a setup or frame: everything in it and pinned there goes too. Undo puts them back.'
          : `${folders.length} of them are setups or frames: everything in them and pinned there goes too. Undo puts them back.`
      }
      action="Remove"
    />
  )
