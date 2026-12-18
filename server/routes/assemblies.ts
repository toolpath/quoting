import type { Context, Hono } from 'hono'
import { MAX_ASSEMBLY_COUNT, PART_STAGES, type PartStage } from '@toolpath/quoting'
import {
  deleteAssembly,
  renameAssembly,
  setAssemblyApproval,
  setAssemblyNoQuote,
  setAssemblyQuantity,
  setAssemblyDefaults,
  setAssemblyStage,
  setPartCount,
  type AssemblyFailure,
} from '../lib/assemblies'
import { assemblyBodies } from '../lib/stock-bodies'
import { NO_SUCH_SHAPE, shapeMeshUrl } from '../lib/shape-meshes'
import { markShapes, NO_SUCH_BODY, unmarkShape, type MarkResult } from '../lib/shape-marks'
import { isRefusal } from '../lib/refusal'
import { body, number, workspaceGuard, pathId, stageRefusal, text } from './http'

const isPartStage = (value: unknown): value is PartStage =>
  PART_STAGES.some((stage) => stage === value)

/**
 * An assembly's own writes (`docs/specs/assemblies.md`): its name, its stage, its approval, how
 * many are quoted and No quote, which its parts share; deleting it; and a part's count in it. Each
 * answers 204, or why not.
 */
export const registerAssemblies = (app: Hono): void => {
  /**
   * Rename the assembly, `{ name, unsend }`: blank is refused (400 `missing_name`). On a sent quote
   * this needs `{ unsend: true }` (409 `would_unsend`).
   */
  app.patch(
    '/api/assemblies/:id',
    workspaceGuard(async ({ workspace }, c) => {
      const input = await body(c)
      const name = text(input.name)
      if (!name) {
        return c.json({ error: 'missing_name', message: 'Give the assembly a name.' }, 400)
      }
      const result = await renameAssembly(workspace.id, pathId(c), name, input.unsend === true)
      if (result === 'would_unsend') {
        return wouldUnsend(c, 'Renaming an assembly')
      }
      return result === true ? c.body(null, 204) : assemblyFailure(c, result)
    }),
  )

  /**
   * Delete the assembly with its parts, `{ unsend }`. On a sent quote this needs `{ unsend: true }`
   * (409 `would_unsend`).
   */
  app.delete(
    '/api/assemblies/:id',
    workspaceGuard(async ({ workspace }, c) => {
      const result = await deleteAssembly(workspace.id, pathId(c), (await body(c)).unsend === true)
      if (result === 'would_unsend') {
        return wouldUnsend(c, 'Deleting an assembly')
      }
      return result === true ? c.body(null, 204) : assemblyFailure(c, result)
    }),
  )

  /**
   * Move the assembly to a stage, `{ stage }` (`setAssemblyStage`). 409 `not_a_move` for the stage
   * it is in already, and `analysis_unavailable` for a move its parts refuse.
   */
  app.put(
    '/api/assemblies/:id/stage',
    workspaceGuard(async ({ workspace }, c) => {
      const { stage } = await body(c)
      if (!isPartStage(stage)) {
        return c.json({ error: 'invalid_stage', message: 'Say which stage.' }, 400)
      }
      const result = await setAssemblyStage(workspace.id, pathId(c), stage)
      // Either refusal is a move its stage or its parts refuse: 409.
      if (typeof result === 'object') {
        return c.json({ error: result.error, message: result.message }, 409)
      }
      return result === true ? c.body(null, 204) : assemblyFailure(c, result)
    }),
  )

  /**
   * Approve the assembly's estimate, or take the approval back: `{ approved }`. 409 `plan_changed`
   * while a made part's estimate is not of its inputs as they stand, and `stock_size_pending`,
   * naming the part, while one cut from a body of the file waits on that body's size.
   */
  app.put(
    '/api/assemblies/:id/approval',
    workspaceGuard(async ({ workspace }, c) => {
      const { approved } = await body(c)
      if (typeof approved !== 'boolean') {
        return c.json({ error: 'invalid_approval', message: 'Say approved or not.' }, 400)
      }
      const result = await setAssemblyApproval(workspace.id, pathId(c), approved)
      if (result === 'plan_changed') {
        return c.json(
          {
            error: 'plan_changed',
            message:
              'A part’s plan changed since it was priced. Apply its plan changes and wait for its times first.',
          },
          409,
        )
      }
      if (typeof result === 'object') {
        return c.json(result, 409)
      }
      return result === true ? c.body(null, 204) : assemblyFailure(c, result)
    }),
  )

  /**
   * How many assemblies are quoted, `{ quantity }`: 1 to `MAX_ASSEMBLY_COUNT` (400
   * `invalid_quantity`), in Estimate only (409 `not_in_estimate`).
   */
  app.put(
    '/api/assemblies/:id/quantity',
    workspaceGuard(async ({ workspace }, c) => {
      const quantity = number((await body(c)).quantity)
      if (quantity === null || quantity < 1 || quantity > MAX_ASSEMBLY_COUNT) {
        return c.json(
          {
            error: 'invalid_quantity',
            message: 'Give a quantity of at least 1 and at most 1,000,000.',
          },
          400,
        )
      }
      const result = await setAssemblyQuantity(workspace.id, pathId(c), quantity)
      if (result === 'not_in_estimate') {
        return stageRefusal(c, result)
      }
      return result === true ? c.body(null, 204) : assemblyFailure(c, result)
    }),
  )

  /** Leave the assembly off the quote, or put it back on: `{ noQuote }`. */
  app.put(
    '/api/assemblies/:id/no-quote',
    workspaceGuard(async ({ workspace }, c) => {
      const { noQuote } = await body(c)
      if (typeof noQuote !== 'boolean') {
        return c.json({ error: 'invalid_no_quote', message: 'Say No quote or not.' }, 400)
      }
      const result = await setAssemblyNoQuote(workspace.id, pathId(c), noQuote)
      return result === true ? c.body(null, 204) : assemblyFailure(c, result)
    }),
  )

  /**
   * What the setups made in the assembly's parts' plans start with, `{ machineProfileId, toolCrib,
   * workholding }` (`setAssemblyDefaults`): 204, or 400 `unknown_machine`,
   * `missing_defaults` (each of the three is sent), `invalid_workholding` or a crib's refusal (`unknown_tool_library`, `too_many_tool_libraries`),
   * each with the `field` it is about where it has one.
   */
  app.put(
    '/api/assemblies/:id/defaults',
    workspaceGuard(async ({ workspace }, c) => {
      const result = await setAssemblyDefaults(workspace.id, pathId(c), await body(c))
      if (isRefusal(result)) {
        return c.json(
          {
            error: result.refused,
            message: result.message,
            ...(result.field ? { field: result.field } : {}),
          },
          400,
        )
      }
      return result === true ? c.body(null, 204) : assemblyFailure(c, result)
    }),
  )

  /**
   * A part's count per assembly, `{ count, unsend }`: 0 or more (400 `invalid_count`), and never 0
   * for its assembly's last part made (409 `invalid_count`, which says to use No quote). On a sent
   * quote this needs `{ unsend: true }` (409 `would_unsend`).
   */
  app.put(
    '/api/parts/:id/count',
    workspaceGuard(async ({ workspace, apiKey }, c) => {
      const input = await body(c)
      const result = await setPartCount(
        workspace.id,
        apiKey,
        pathId(c),
        input.count,
        input.unsend === true,
      )
      if (typeof result === 'object') {
        return c.json({ error: result.error, message: result.message }, result.status)
      }
      if (result === 'would_unsend') {
        return wouldUnsend(c, 'Changing a part’s count')
      }
      return result === true ? c.body(null, 204) : assemblyFailure(c, result)
    }),
  )

  /**
   * The bodies of the assembly's file, read fresh from Toolpath (unmetered), each with its shape
   * and the parts it is to the assembly: what a stock body is chosen from. None for a part of no
   * file; 502 `bodies_unavailable` where Toolpath could not be read.
   */
  app.get(
    '/api/assemblies/:id/bodies',
    workspaceGuard(async ({ workspace, apiKey }, c) => {
      const result = await assemblyBodies(workspace.id, apiKey, pathId(c))
      if (result === 'not_found') {
        return assemblyFailure(c, result)
      }
      if (!Array.isArray(result)) {
        return c.json({ error: result.error, message: result.message }, result.status)
      }
      return c.json({ bodies: result })
    }),
  )

  /**
   * Mark every shape of the assembly's file a part, `{ unsend }` (`markShapes`): each with no part
   * has one made, each unmarked is marked again. Answered once the marks are written; each part made
   * is sent its first run (billed) behind the answer, and the quote's stream says how it went. In
   * Plan Part only (409 `not_in_plan`). On a sent quote this needs `{ unsend: true }` (409
   * `would_unsend`).
   */
  app.post(
    '/api/assemblies/:id/shapes/mark-all',
    workspaceGuard(async ({ workspace, apiKey }, c) => {
      const unsend = (await body(c)).unsend === true
      return markAnswer(c, await markShapes(workspace.id, apiKey, pathId(c), 'all', unsend))
    }),
  )

  /**
   * Mark a shape of the assembly's file a part, `{ unsend }` (`markShapes`): one with no part has it
   * made, and sent its first run (billed) behind the answer; one unmarked is marked again. In Plan
   * Part only (409 `not_in_plan`); 404 `not_found` for no such shape, 409 `not_made` for one
   * Toolpath made no part of. On a sent quote this needs `{ unsend: true }` (409 `would_unsend`).
   */
  app.post(
    '/api/assemblies/:id/shapes/:shapeIndex/mark',
    workspaceGuard(async ({ workspace, apiKey }, c) => {
      const shapeIndex = shapeIndexOf(c)
      const unsend = (await body(c)).unsend === true
      return markAnswer(
        c,
        shapeIndex === null
          ? NO_SUCH_BODY
          : await markShapes(workspace.id, apiKey, pathId(c), shapeIndex, unsend),
      )
    }),
  )

  /**
   * Unmark a shape's part, `{ unsend }` (`unmarkShape`): it is a body again, counted 0 and not
   * quoted, its inputs and plan kept. In Plan Part only (409 `not_in_plan`); 404 `not_found` for no
   * such shape. On a sent quote this needs `{ unsend: true }` (409 `would_unsend`).
   */
  app.post(
    '/api/assemblies/:id/shapes/:shapeIndex/unmark',
    workspaceGuard(async ({ workspace, apiKey }, c) => {
      const shapeIndex = shapeIndexOf(c)
      const unsend = (await body(c)).unsend === true
      return markAnswer(
        c,
        shapeIndex === null
          ? NO_SUCH_BODY
          : await unmarkShape(workspace.id, apiKey, pathId(c), shapeIndex, unsend),
      )
    }),
  )

  /**
   * Where to fetch the display mesh of a shape of the assembly's file (`{ meshGlbUrl }`), whether or
   * not the shape has a part: 404 `not_found` for no such shape, `not_meshed` until its mesh is
   * `ready` (the bodies say, `meshStatus`), `mesh_unavailable` where Toolpath could not be read.
   */
  app.get(
    '/api/assemblies/:id/shapes/:shapeIndex/mesh',
    workspaceGuard(async ({ workspace, apiKey }, c) => {
      const shapeIndex = shapeIndexOf(c)
      const result =
        shapeIndex === null
          ? NO_SUCH_SHAPE
          : await shapeMeshUrl(workspace.id, apiKey, pathId(c), shapeIndex)
      if ('error' in result) {
        return c.json({ error: result.error, message: result.message }, result.status)
      }
      return c.json(result)
    }),
  )
}

/** The path's shape index, or null for none a file could have. */
const shapeIndexOf = (c: Context): number | null => {
  const shapeIndex = Number(c.req.param('shapeIndex'))
  return Number.isSafeInteger(shapeIndex) && shapeIndex >= 0 ? shapeIndex : null
}

/** A mark or unmark answered: 204, or why not. */
const markAnswer = (c: Context, result: MarkResult): Response => {
  if (typeof result === 'object') {
    return c.json({ error: result.error, message: result.message }, result.status)
  }
  if (result === 'would_unsend') {
    return wouldUnsend(c, 'Marking or unmarking a part')
  }
  if (result === 'not_in_plan') {
    return stageRefusal(c, result)
  }
  return result === true ? c.body(null, 204) : assemblyFailure(c, result)
}

const assemblyFailure = (c: Context, failure: AssemblyFailure): Response =>
  failure === 'not_found'
    ? c.json({ error: 'not_found', message: 'No such assembly or part.' }, 404)
    : c.json({ error: 'locked', message: 'This revision can no longer be changed.' }, 409)

/** A change to a sent quote's offer, asked about first: say yes with `{ unsend: true }`. */
const wouldUnsend = (c: Context, change: string): Response =>
  c.json(
    {
      error: 'would_unsend',
      message: `This quote was sent. ${change} changes the offer, so it will be unsent.`,
    },
    409,
  )
