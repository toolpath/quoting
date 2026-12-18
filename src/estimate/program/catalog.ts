import { byRule, isOutsideCrib, type DfmFlag } from '../../common/dfm-flags'
import { withoutNotMachined } from '../dfm/not-machined'
import { MACHINING_KEY } from '../adapter'
import { humanizeKind } from '../tool-format'
import type { PartEstimateResponse, PlanSetup, SyntheticTool } from '../adapter'
import type { ResolvedLine } from '../types'
import { actionDirection, type OrderedAction } from '../../viewer/playback'

export interface ProgramOperation extends OrderedAction {
  line: ResolvedLine
  folder: string
  toolKey: string
  tags: ReadonlyArray<string>
  seconds: number
  toolChange: boolean
  /** The direction its tool points from: its own in a 3+2 setup (its tilt), else its setup's. */
  direction: PlanSetup['direction']
  /** The direction its setup holds the part from, which is the same for every action in it. */
  setupDirection: PlanSetup['direction']
}

export interface ProgramFolder {
  key: string
  name: string
  operations: Array<ProgramOperation>
  seconds: number
  /** Its row in the estimate, whose time can be typed over. */
  line: ResolvedLine | undefined
}

export interface ProgramTool {
  key: string
  name: string
  number: string
  library: string
  spec: SyntheticTool | null
  outside: boolean
  operations: Array<ProgramOperation>
  seconds: number
}

export const programCatalog = (
  baseline: PartEstimateResponse | null,
  lines: ReadonlyArray<ResolvedLine>,
) => {
  const rows = new Map(lines.map((line) => [line.sourceKey, line]))
  const actions = new Map(
    lines.filter((line) => line.type === 'action').map((line) => [line.metadata?.actionId, line]),
  )
  const tools = new Map<string, ProgramTool>()
  const byKey = new Map<string, ProgramOperation>()
  const byFeature = new Map<string, Array<ProgramOperation>>()
  const byFolder = new Map<string, ProgramFolder>()
  for (const setup of baseline?.setups ?? []) {
    const key = `setup:${setup.idx}`
    const folder: ProgramFolder = {
      key,
      name: rows.get(key)?.name ?? `Setup ${setup.idx + 1}`,
      operations: [],
      seconds: 0,
      line: rows.get(key),
    }
    byFolder.set(key, folder)
    for (const action of setup.actions) {
      const line = actions.get(action.actionId)
      if (!line) {
        continue
      }
      const toolKey = action.toolKey ?? action.toolName
      const spec = action.toolKey ? (baseline?.tools?.[action.toolKey] ?? null) : null
      const number = typeof line.metadata?.toolNumber === 'string' ? line.metadata.toolNumber : ''
      const name = [
        number,
        spec?.library ? spec.name : spec ? humanizeKind(spec.kind) : action.toolName,
      ]
        .filter(Boolean)
        .join(' · ')
      const tool = tools.get(toolKey) ?? {
        key: toolKey,
        name,
        number,
        library: spec?.library?.name ?? (spec ? 'Toolpath' : ''),
        spec,
        outside: Boolean(spec?.outsideCrib),
        operations: [],
        seconds: 0,
      }
      tools.set(toolKey, tool)
      const total =
        action.machiningTime != null && Number.isFinite(action.machiningTime)
          ? action.machiningTime
          : null
      const operation: ProgramOperation = {
        actionId: action.actionId,
        sourceKey: line.sourceKey,
        line,
        folder: key,
        toolKey,
        tags: action.featureTags ?? [],
        seconds: line.enabled ? (line.durationSeconds ?? 0) : 0,
        total,
        toolChange: Boolean(line.metadata?.toolChange),
        direction: actionDirection(baseline?.setups ?? [], action.actionId) ?? undefined,
        setupDirection: setup.direction,
      }
      byKey.set(line.sourceKey, operation)
      folder.operations.push(operation)
      folder.seconds += operation.seconds
      tool.operations.push(operation)
      tool.seconds += operation.seconds
      for (const tag of operation.tags) {
        const normalized = tag.toLowerCase()
        const matching = byFeature.get(normalized) ?? []
        if (!matching.includes(operation)) {
          matching.push(operation)
        }
        byFeature.set(normalized, matching)
      }
    }
  }
  const operations = [...byKey.values()]
  return {
    operations,
    byKey,
    byFeature,
    byFolder,
    tools,
    machining: rows.get(MACHINING_KEY),
    cycleSeconds: operations.reduce((sum, operation) => sum + operation.seconds, 0),
  }
}
export type ProgramCatalog = ReturnType<typeof programCatalog>

/**
 * The flags without what is outside the tool library, and without what is not machined where the
 * Not machined list says it (`listed`).
 */
export const programFlags = (flags: ReadonlyArray<DfmFlag>, listed = true): Array<DfmFlag> =>
  (listed ? withoutNotMachined(flags) : flags).flatMap((flag) => {
    const hits = flag.hits.filter((hit) => !isOutsideCrib(hit))
    return hits.length > 0 ? [{ ...flag, hits, color: hits[0]!.rule.color }] : []
  })

export const programRuleGroups = (flags: ReadonlyArray<DfmFlag>) =>
  byRule(flags.flatMap((flag) => flag.hits.map((hit) => ({ flag, hit })))).sort((a, b) => {
    const red = Number(b[0]!.hit.rule.color === 'red') - Number(a[0]!.hit.rule.color === 'red')
    return red !== 0 ? red : b.length - a.length
  })

export const operationsForFlag = (
  catalog: ProgramCatalog,
  flag: DfmFlag,
): Array<ProgramOperation> => {
  if (flag.actionId) {
    return catalog.operations.filter((operation) => operation.actionId === flag.actionId)
  }
  const tags = new Set(flag.tags.map((tag) => tag.toLowerCase()))
  return catalog.operations.filter((operation) =>
    operation.tags.some((tag) => tags.has(tag.toLowerCase())),
  )
}

export type ProgramFocus = { kind: 'tool' | 'folder' | 'feature'; key: string }

export const focusOperations = (catalog: ProgramCatalog, focus: ProgramFocus | null) => {
  switch (focus?.kind) {
    case 'folder':
      return catalog.byFolder.get(focus.key)?.operations ?? []
    case 'tool':
      return catalog.tools.get(focus.key)?.operations ?? []
    case 'feature':
      return catalog.byFeature.get(focus.key.toLowerCase()) ?? []
    case undefined:
      return catalog.operations
  }
}

export type ProgramTarget =
  | { kind: 'folder' | 'operation' | 'tool'; key: string }
  | { kind: 'operations'; keys: Array<string>; tags?: Array<string>; tab?: 'tools' }
  | { kind: 'tools' }

export const parseToolPrice = (text: string): number | null => {
  const raw = text.trim()
  if (!/^\d+(?:\.\d*)?$|^\.\d+$/.test(raw)) {
    return null
  }
  const amount = Number(raw)
  return Number.isFinite(amount) ? amount : null
}
