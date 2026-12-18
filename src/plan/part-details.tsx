import { CubeIcon, InfoIcon, PencilSimpleIcon } from '@phosphor-icons/react'
import { Button, Tooltip } from '@toolpath/ui'
import { useState, type FC, type ReactNode } from 'react'
import { processApi, stockProfileApi, type ProcessSummary } from '../api'
import type { PlanToolLibrary } from './plan-tool-library'
import { stockBodyIndexOf, type FixedBoxCheck } from '@toolpath/quoting/inputs'
import { formatDimensions } from '@toolpath/quoting/units'
import type { InputField, PartInputsHeld } from './plan-draft'
import { Note } from '../common/note'
import { useUnits } from '../common/units-context'
import { DfmRuleSetPicker, ruleSetsLabel } from '../profiles/dfm-rule-set-picker'
import { lostPartInput, savedDraft, type PartDraft } from '../profiles/part-inputs'
import {
  loadedProfiles,
  PartInputsFields,
  profilesLoaded,
  type PartProfileStates,
} from '../profiles/part-inputs-fields'
import { ProcessPicker } from '../profiles/process-picker'
import { PartStockEditor } from '../profiles/part-stock-editor'
import { useProfiles } from '../profiles/use-profiles'
import { FoldSection } from './fold-section'
import { heldWithProcess } from './held-process'
import { LevelPanel, Row } from './folder-details'
import type { LevelFold } from './level-fold'
import { stockInputOf, type PartSummaryState } from './part-summary'
import { LOCKED } from './plan-tree'
import { stockBodyLabel, type StockBodies } from './stock-body-picker'
import { PlanToolLibraries } from './plan-tool-libraries'
import type { EditOptions } from './use-plan-draft'

/** What Toolpath's analysis of the part found: what Plan Part plans from. */
export interface PartAnalysisFacts {
  /** The part's bounding size, as the page's header says it; null before it is measured. */
  size: string | null
  features: number
}

/**
 * The part's details, the right column's top with nothing else open. In Plan Part: what the
 * analysis found, and the part's own inputs — stock, material and DFM rule sets — edited here as
 * held edits, applied with the constraints; the machine and tool crib are each setup's. In Review
 * Plan: the plan's counts and its DFM watch list, the inputs it was planned from read, as applied.
 */
export const PartDetails: FC<{
  partName: string
  /** What it is, under its name: "Part · 4 setups". */
  subtitle?: string | undefined
  /** The workspace's materials, machines, libraries and rule sets, loaded once for the page. */
  profiles: PartProfileStates
  /** Review Plan: the plan's figures, the inputs read and not edited. */
  inResults: boolean
  /** Why the inputs can't be changed — a closed revision, Toolpath at work — or null. */
  lockedTip: string | null
  /** The inputs as held on the page, and as applied; null before the draft is read. */
  inputs: { held: PartInputsHeld; applied: PartInputsHeld } | null
  /**
   * An input changed: held, one step undo takes back — a stock editing session's changes one step,
   * joined by `stockSession`.
   */
  onInputs: (inputs: PartInputsHeld, options?: EditOptions) => void
  /** The stock editor's session, opened anew each time it opens: its changes are one undo step. */
  stockSession: string
  /** What is wrong with the stock as typed, or null: Apply waits for it. */
  onStockProblem: (problem: string | null) => void
  /**
   * The fixed box held, against the first folder and the part (`fixedBoxCheck`): why it can't be
   * sent, which Apply waits on, or a note; null for nothing to say.
   */
  boxCheck: FixedBoxCheck | null
  /** The input an Apply was refused for: its section is opened. */
  refusedField: InputField | null
  /** What the analysis found: Plan Part's; null before the model is read. */
  analysis: PartAnalysisFacts | null
  /** Toolpath's plan's setups and orientations: Review Plan's. */
  counts: { setups: number; orientations: number }
  summary: PartSummaryState
  /** The stock being edited: the page's, so a click off the part leaves the edit alone. */
  editingStock: boolean
  onEditingStock: (editing: boolean) => void
  /**
   * The file's bodies, for a part of a split assembly: what a body stock is named by, and — offered
   * in Plan Part — what it may be cut from, its stock's From body mode.
   */
  stockBodies?: StockBodies | undefined
  /** What is flagged on the part, in its header: Review Plan's. */
  flags?: ReactNode | undefined
  /** Its fold in the right column; absent, it stays open. */
  fold?: LevelFold | undefined
  /** Each uploaded tool library the plan shown was sent with, and its tools used; none for none. */
  toolLibraries?: ReadonlyArray<PlanToolLibrary> | undefined
  /** Sections of the part's own beneath the figures: its DFM flags, in Review Plan. */
  children?: ReactNode | undefined
}> = ({
  partName,
  subtitle,
  profiles,
  inResults,
  lockedTip,
  inputs,
  onInputs,
  stockSession,
  onStockProblem,
  boxCheck,
  refusedField,
  analysis,
  counts,
  summary,
  editingStock,
  onEditingStock,
  stockBodies,
  flags,
  fold,
  toolLibraries = [],
  children,
}) => {
  const { units } = useUnits()
  const stockProfiles = useProfiles(stockProfileApi.list)
  const processes = useProfiles(processApi.list)
  const { ruleSets } = profiles
  const [failure, setFailure] = useState<string | null>(null)
  const ready = summary.state === 'ready' ? summary.payload : null
  const locked = lockedTip ?? (ready?.locked ? LOCKED : null)
  // Plan Part shows the inputs as held; Review Plan, those the plan was made from.
  const held = inResults ? null : (inputs?.held ?? null)

  /**
   * The one place material, machine and tool crib change: each a held edit of the inputs whole, the
   * crib following a new material by the rule for a saved part (`chooseMaterial`, inside the fields)
   * in the same step. A change that takes away what the part can't be quoted without — an emptied
   * crib — is refused here, as upload refuses it, and nothing is held; what was missing already
   * stays allowed, so each can be chosen in turn, and Apply checks the whole.
   */
  const changeInputs = (was: PartInputsHeld, next: PartInputsHeld) => {
    const asChosen = (inputs: PartInputsHeld) => ({
      materialId: inputs.materialId ?? '',
      machineProfileId: inputs.machineProfileId ?? '',
      toolCrib: inputs.toolCrib,
    })
    const lost = lostPartInput(asChosen(was), asChosen(next))
    setFailure(lost)
    if (!lost) {
      onInputs(next)
    }
  }

  /**
   * A process picked: the part's material, machine, crib, stock and rule sets replaced by its own as
   * one held edit (`heldWithProcess`), one undo step, nothing saved until Apply. Offered once every
   * list it is checked against has loaded.
   */
  const chooseProcess = (process: ProcessSummary) =>
    held &&
    changeInputs(
      held,
      heldWithProcess(held, process, loadedProfiles(profiles), stockProfiles.profiles),
    )
  const processesReady = profilesLoaded(profiles) && !stockProfiles.loading && !stockProfiles.error
  const appliedProcess = inputs
    ? (processes.profiles.find((process) => process.id === inputs.applied.processId)?.name ??
      (processes.loading ? 'Loading…' : 'None'))
    : null

  /** A change from either section's fields: the draft's inputs, held whole. */
  const changeDraft = ({ inputs: next }: PartDraft) =>
    held &&
    changeInputs(held, {
      ...held,
      materialId: next.materialId || null,
      machineProfileId: next.machineProfileId || null,
      toolCrib: next.toolCrib,
    })

  /** A stock profile's name: "(deleted)" beside the kind for one the workspace no longer has. */
  const profileName = (id: string | null, mode: string) =>
    id === null
      ? null
      : (stockProfiles.profiles.find((each) => each.id === id)?.name ??
        (stockProfiles.loading ? null : `${mode} (deleted)`))
  const shownStock = held?.stock ?? ready?.stock ?? null
  const shownBody = stockBodyIndexOf(shownStock?.policy)
  const stock = shownStock
    ? stockInputOf(
        shownStock.policy,
        shownBody !== null
          ? stockBodyLabel(stockBodies?.bodies ?? null, shownBody)
          : profileName(shownStock.profileId, stockInputOf(shownStock.policy, null).mode),
      )
    : null
  const stockDetail = stock?.blank
    ? formatDimensions(stock.blank.size, units, stock.blank.shape)
    : stock && stock.name !== stock.mode
      ? stock.mode
      : null
  const draft = held
    ? savedDraft({
        materialId: held.materialId ?? '',
        machineProfileId: held.machineProfileId ?? '',
        toolCrib: held.toolCrib,
      })
    : null
  const nameOf = (list: ReadonlyArray<{ id: string; name: string }>, id: string | null) =>
    list.find((each) => each.id === id)?.name ?? null
  const materialName = held
    ? nameOf(profiles.materials.profiles, held.materialId)
    : (ready?.material?.name ?? null)
  // Review Plan reads the rule sets as applied: no plan is made from them to say otherwise.
  const appliedRuleSets =
    inputs && !ruleSets.loading
      ? ruleSetsLabel(ruleSets.profiles, inputs.applied.dfmRuleSetIds)
      : null

  return (
    <LevelPanel
      as="aside"
      label={`${partName} details`}
      icon={
        <CubeIcon
          weight="duotone"
          className="size-4 shrink-0 text-gray dark:text-zinc-300"
          aria-hidden
        />
      }
      title={partName}
      subtitle={subtitle}
      summary={[stock?.name, materialName].filter(Boolean).join(' · ')}
      flags={flags}
      fold={fold}
    >
      {inResults ? (
        <dl className="p-3 text-sm">
          <Row label="Setups">{counts.setups}</Row>
          <Row label="Orientations">{counts.orientations}</Row>
        </dl>
      ) : analysis ? (
        <dl className="p-3 text-sm">
          {analysis.size ? <Row label="Size">{analysis.size}</Row> : null}
          <Row label="Features">{analysis.features}</Row>
        </dl>
      ) : null}
      {/* Figures that could not be read are said in the page's messages, with Retry. */}
      {children}

      {ready && held && !inResults ? (
        <Tooltip tip={locked ?? 'Replaces material, stock and rules; a body or fixed stock stays'}>
          <div className="mx-3 mb-3">
            <ProcessPicker
              value={held.processId}
              processes={processes}
              disabled={locked !== null || !processesReady}
              onChoose={chooseProcess}
            />
          </div>
        </Tooltip>
      ) : null}

      {ready && (stock || inResults || draft) ? (
        <FoldSection
          // Review Plan opens each entry on its flags, these folded to a line; Plan Part as left.
          key={`stock:${String(inResults)}`}
          defaultOpen={!inResults}
          remember={!inResults}
          id="summary.stock"
          title="Material & stock"
          summary={[materialName ?? 'No material', stockDetail ?? stock?.name ?? 'No stock'].join(
            ' · ',
          )}
          openOn={
            refusedField === 'stock' || refusedField === 'material' || refusedField === 'dfmRules'
          }
        >
          {stock ? (
            <>
              {editingStock && held && inputs ? (
                <PartStockEditor
                  key={stockSession}
                  held={held.stock}
                  applied={inputs.applied.stock}
                  profiles={stockProfiles.profiles}
                  sizeMm={ready.sizeMm}
                  disabled={locked !== null}
                  onChange={(next) =>
                    onInputs({ ...held, stock: next }, { coalesce: stockSession })
                  }
                  onProblem={onStockProblem}
                  onDone={() => onEditingStock(false)}
                  {...(stockBodies === undefined ? {} : { bodies: stockBodies })}
                />
              ) : (
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="flex items-center gap-1 text-sm font-medium text-gray-600 dark:text-zinc-100">
                      {stock.name}
                      {/* How the stock held stands against the part and the first setup. */}
                      {held && boxCheck && 'note' in boxCheck ? (
                        <Tooltip tip={boxCheck.note}>
                          <InfoIcon
                            role="img"
                            aria-label={boxCheck.note}
                            className="size-4 shrink-0 text-gray-300 dark:text-zinc-400"
                          />
                        </Tooltip>
                      ) : null}
                    </p>
                    {stockDetail ? (
                      <p className="mt-1 text-sm tabular-nums text-gray dark:text-zinc-300">
                        {stockDetail}
                      </p>
                    ) : null}
                  </div>
                  {/* Review Plan reads the stock the plan is of; Plan Part edits it. */}
                  {inResults ? null : (
                    <Tooltip tip={locked}>
                      {/* Wrapped: a disabled button fires no pointer events for the tooltip. */}
                      <span className="inline-flex">
                        <Button
                          variant="secondary"
                          size="sm"
                          disabled={locked !== null}
                          onClick={() => onEditingStock(true)}
                        >
                          <span className="flex items-center gap-1">
                            <PencilSimpleIcon aria-hidden />
                            Edit
                          </span>
                        </Button>
                      </span>
                    </Tooltip>
                  )}
                </div>
              )}
              {held && boxCheck && 'problem' in boxCheck ? (
                <Note kind="attention" role="alert" className="mt-2">
                  {boxCheck.problem}
                </Note>
              ) : null}
            </>
          ) : null}
          {inResults || !draft || !held ? (
            <dl className="text-sm">
              {appliedProcess ? <Row label="Process">{appliedProcess}</Row> : null}
              <Row label="Material">{ready.material?.name ?? 'None'}</Row>
              {/* Once the rule sets are read: they are named, not waited on. */}
              {appliedRuleSets !== null ? <Row label="Rules">{appliedRuleSets}</Row> : null}
            </dl>
          ) : (
            <Tooltip tip={locked}>
              <div className="mt-3 flex flex-col gap-3">
                <PartInputsFields
                  value={draft}
                  profiles={profiles}
                  disabled={locked !== null}
                  onChange={changeDraft}
                />
                {failure ? (
                  <Note kind="hint" role="alert">
                    {failure}
                  </Note>
                ) : null}
                {/* Beside the material: which of its rules apply is by material too. */}
                <DfmRuleSetPicker
                  sets={ruleSets}
                  value={held.dfmRuleSetIds}
                  disabled={locked !== null}
                  onChange={(dfmRuleSetIds) => onInputs({ ...held, dfmRuleSetIds })}
                />
              </div>
            </Tooltip>
          )}
        </FoldSection>
      ) : null}

      {/* The tools the plan was sent with: its machines and cribs are each setup's, on its card. */}
      {ready && inResults && toolLibraries.length > 0 ? (
        <FoldSection id="summary.tools" title="Tools">
          <PlanToolLibraries libraries={toolLibraries} />
        </FoldSection>
      ) : null}
    </LevelPanel>
  )
}
