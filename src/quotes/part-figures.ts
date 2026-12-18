import { money } from '../common/currencies'
import { type PlanDirection, sameDirection } from '@toolpath/plan'
import { MACHINING_KEY, MATERIALS_KEY, SETUP_CHARGES_KEY } from '../estimate/adapter'
import { liveIn } from '../estimate/domain'
import { estimateStateFrom } from '../estimate/profile-settings'
import { isDirection } from '../estimate/setup-direction'
import type { LinePatch, ResolvedLine } from '../estimate/types'
import type { LoadedEstimate } from '../estimate/load-estimate'
import { lineSourceFrom, priceLine } from './quote-lines'

/**
 * What one part comes to, for a row in a list of parts: its time, its cost, and how it is made.
 *
 * Read off the priced estimate, through the same `resolveEstimate` the part's page runs, so a row
 * never disagrees with the table somebody signed off. Each figure comes both ways — for one piece
 * and for the run — because a shop reads a quote as both: what a part takes, and what the job does.
 *
 * The two costs are the quote document's own for a line — its price each and its total — read
 * through the same `priceLine` the document, the exports and the payment page price with, so a list and the quote
 * cannot drift apart. The time is the estimate's machining group.
 */
export interface PartFigures {
  /** Whether the machining times are in. Without them the time and machining cost are zero. */
  priced: boolean
  /** The pieces priced: its assembly's quantity times its count per assembly. */
  quantity: number
  /** How many of its assembly are quoted: what the list's quantity cell shows and edits. */
  assemblyQuantity: number
  currency: string
  /** Billed machining time for one piece, seconds. */
  secondsEach: number
  /** For the whole run. The clock does not get faster with quantity; the setups are per run. */
  secondsTotal: number
  /**
   * One piece's price as the quote states it: everything charged per part. The charges paid once
   * for the run — setups — are in `costTotal` and not here, so `costEach × quantity` falls short
   * of it by exactly those.
   */
  costEach: number
  /** The part's line on the quote: every piece, plus the charges paid once for the run. */
  costTotal: number
  /**
   * The ways the part has to be cut from: the distinct directions of the setups that machine
   * something, as Toolpath planned them, in setup order.
   */
  directions: ReadonlyArray<PlanDirection>
  /** Distinct tools — the Estimate tab's `@st-NN` numbers — across every operation still on. */
  tools: number
  /**
   * The estimate's three groups, as the part's Estimate table has them — the figures the list
   * shows and edits. Each is the group's own line, so a figure typed over there is the one here.
   */
  breakdown: {
    /** One piece's machining, which is what the group stores: the time and what it is charged. */
    machining: { secondsEach: number; costEach: number; timeEdited: boolean; costEdited: boolean }
    /** The stock for the whole run, which is how material is bought and stored. */
    material: { cost: number; edited: boolean }
    /** The setups, paid once for the run. */
    setup: { cost: number; edited: boolean }
  }
  /** The estimate's saved overrides, as read — what an edit to a figure is written over. */
  patches: Record<string, LinePatch>
}

export const partFigures = ({ payload, settings, estimate }: LoadedEstimate): PartFigures => {
  const { totals } = estimate
  const quantity = Math.max(1, totals.quantity)
  // The document's line, at the part's own quantity. Without times there is no line to price, and
  // the row says the part is not priced rather than showing the estimate's partial sum.
  const line = payload.baseline
    ? priceLine('', '', lineSourceFrom(payload, settings), payload.quantity)
    : null
  const group = (key: string) => estimate.lines.find((line) => line.sourceKey === key)
  const machining = group(MACHINING_KEY)
  const material = group(MATERIALS_KEY)
  const setup = group(SETUP_CHARGES_KEY)
  const edited = (line: ResolvedLine | undefined, field: keyof LinePatch) =>
    line?.overriddenFields.includes(field) ?? false
  return {
    priced: payload.baseline !== null,
    quantity,
    assemblyQuantity: payload.assemblyQuantity,
    currency: estimate.settings.currency,
    secondsEach: machining?.durationSeconds ?? 0,
    secondsTotal: (machining?.durationSeconds ?? 0) * quantity,
    costEach: line?.priceEach ?? totals.perPart,
    costTotal: line?.total ?? totals.extended,
    ...howMachined(estimate.lines),
    breakdown: {
      machining: {
        secondsEach: machining?.durationSeconds ?? 0,
        costEach: machining?.total ?? totals.machining,
        timeEdited: edited(machining, 'durationSeconds'),
        costEdited: edited(machining, 'total'),
      },
      material: { cost: material?.total ?? totals.material, edited: edited(material, 'total') },
      setup: { cost: setup?.total ?? totals.setup, edited: edited(setup, 'total') },
    },
    // Stored JSON: only the patches that hold together, as the estimate itself was priced from.
    patches: estimateStateFrom(payload).patches,
  }
}

/**
 * How the part is cut, read off the priced estimate rather than the Engine's plan, so the counts
 * are the ones the Estimate tab shows: what is switched off there, or sits under something switched
 * off, is not counted (`liveIn`, as the price has it), and a tool is one of the tab's `@st-NN`
 * numbers.
 */
const howMachined = (
  lines: ReadonlyArray<ResolvedLine>,
): Pick<PartFigures, 'directions' | 'tools'> => {
  const live = liveIn(lines)
  const operations = lines.filter((line) => line.type === 'action' && live(line))
  const cutting = new Set(operations.map((line) => line.parentSourceKey))
  const directions: Array<PlanDirection> = []
  for (const line of lines) {
    const way = line.metadata?.direction
    if (
      line.type === 'setup' &&
      cutting.has(line.sourceKey) &&
      isDirection(way) &&
      !directions.some((seen) => sameDirection(seen, way))
    ) {
      directions.push(way)
    }
  }
  const tools = new Set(
    operations
      .map((line) => line.metadata?.toolNumber ?? line.metadata?.toolName)
      .filter((tool): tool is string => typeof tool === 'string' && tool.length > 0),
  )
  return { directions, tools: tools.size }
}

/** What a set of parts adds up to — a quote's row on the dashboard. */
export interface FiguresTotal {
  secondsTotal: number
  /** By currency. A quote is normally in one, but its parts' estimate profiles are free to differ. */
  costTotal: ReadonlyMap<string, number>
  /** How many of the parts asked about are in the sums. */
  counted: number
}

export const totalFigures = (figures: ReadonlyArray<PartFigures>): FiguresTotal => {
  const costTotal = new Map<string, number>()
  for (const part of figures) {
    costTotal.set(part.currency, (costTotal.get(part.currency) ?? 0) + part.costTotal)
  }
  return {
    secondsTotal: figures.reduce((sum, part) => sum + part.secondsTotal, 0),
    costTotal,
    counted: figures.length,
  }
}

/** `$1,200.00`, or `$1,200.00 + €300.00` for a quote priced in two currencies. */
export const formatCostTotal = (costs: ReadonlyMap<string, number>): string =>
  Array.from(costs, ([currency, value]) => money(value, currency)).join(' + ')
