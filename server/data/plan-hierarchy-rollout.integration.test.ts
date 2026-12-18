import 'reflect-metadata'
import { randomUUID } from 'node:crypto'
import { DataSource, IsNull, type EntityManager } from 'typeorm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { movePipeline } from '../lib/part-pipeline'
import { APP_MIGRATIONS, AppDataSource } from './data-source'
import { Assembly } from './entities/assembly'
import { Part } from './entities/part'
import { connection, withAdmin } from './migration-database'

/*
  Two releases on one database (`PlanHierarchyRollout1797436000000`), against a real Postgres with
  every migration run. The release from before `part_plan_drafts.plan` is stated here as the
  statements it runs, since its code is gone: a move of the pipeline that counts none
  (`pipelineMoves`), a save that moves `version` and not `plan`, and a revision's copy of a draft
  with neither. This release moves parts with its own `movePipeline`.
*/

const TEST_DATABASE = 'quoting_plan_hierarchy_rollout_test'

let dataSource: DataSource
let manager: EntityManager

const WORKSPACE = randomUUID()
const QUOTE = randomUUID()
const REVISION = randomUUID()
const MACHINE = randomUUID()
const CRIB = [{ kind: 'implicit', id: randomUUID() }]

const PLAN = { mayAddSetups: false, setups: [{ id: 's1', process: '3+2' }] }
const OLD_SETUPS = [{ id: 'o1', name: 'Top', direction: { x: 0, y: 0, z: 1 }, features: ['a1'] }]

/** A move as the release before makes it: the same compare-and-set, no move counted. */
const oldMove = async (
  partId: string,
  from: string | null,
  pipeline: 'sending' | 'planning' | 'ready' | 'plan_failed',
  jobId: string | null,
): Promise<boolean> => {
  const result = await manager.update(
    Part,
    { id: partId, pipelineJobId: from ?? IsNull() },
    { pipeline, pipelineJobId: jobId, pipelineError: null, pipelineChangedAt: new Date() },
  )
  return (result.affected ?? 0) > 0
}

/** A part of an assembly of its own, and its draft as either release stored it. */
const part = async (draft?: { plan?: object; setups?: Array<object> }, revisionId = REVISION) => {
  const assembly = await manager.save(
    manager.create(Assembly, { revisionId, name: 'Bracket', position: 0 }),
  )
  const { id } = await manager.save(
    manager.create(Part, {
      revisionId,
      assemblyId: assembly.id,
      name: 'Bracket',
      position: await manager.countBy(Part, { revisionId }),
      enginePartId: randomUUID(),
      pipeline: 'ready',
      pipelineMoves: 1,
    }),
  )
  if (draft) {
    await manager.query(
      `INSERT INTO "part_plan_drafts" ("partId", "plan", "setups", "version") VALUES ($1, $2, $3, 1)`,
      [
        id,
        draft.plan ? JSON.stringify({ ...draft.plan, version: 1 }) : null,
        JSON.stringify(draft.setups ?? []),
      ],
    )
  }
  return id
}

const standing = async (id: string) => {
  const { pipeline, pipelineJobId } = await manager.findOneByOrFail(Part, { id })
  return { pipeline, pipelineJobId }
}

const sent = async (id: string, job: string = randomUUID()): Promise<string> => {
  expect(await movePipeline(manager, id, null, { pipeline: 'planning', jobId: job })).toBe(true)
  return job
}

beforeAll(async () => {
  await withAdmin(async (admin) => {
    await admin.query(`DROP DATABASE IF EXISTS "${TEST_DATABASE}" WITH (FORCE)`)
    await admin.query(`CREATE DATABASE "${TEST_DATABASE}"`)
  })
  dataSource = new DataSource({
    type: 'postgres',
    ...connection,
    database: TEST_DATABASE,
    entities: AppDataSource.options.entities!,
    migrations: AppDataSource.options.migrations!,
    synchronize: false,
  })
  await dataSource.initialize()
  await dataSource.runMigrations()
  manager = dataSource.manager
  const customer = randomUUID()
  await manager.query(`INSERT INTO "workspaces" ("id", "lastSeenAt") VALUES ($1, now())`, [
    WORKSPACE,
  ])
  await manager.query(`INSERT INTO "customers" ("id", "workspaceId") VALUES ($1, $2)`, [
    customer,
    WORKSPACE,
  ])
  await manager.query(
    `INSERT INTO "quotes" ("id", "workspaceId", "customerId") VALUES ($1, $2, $3)`,
    [QUOTE, WORKSPACE, customer],
  )
  await manager.query(
    `INSERT INTO "machine_profiles" ("id", "workspaceId", "name", "maxRpm") VALUES ($1, $2, 'Haas', 12000)`,
    [MACHINE, WORKSPACE],
  )
})

beforeEach(async () => {
  await manager.query(`DELETE FROM "quote_revisions" WHERE "quoteId" = $1`, [QUOTE])
  await manager.query(
    `INSERT INTO "quote_revisions" ("id", "quoteId", "number") VALUES ($1, $2, 1)`,
    [REVISION, QUOTE],
  )
})

afterAll(async () => {
  await (dataSource as DataSource | undefined)?.destroy()
  await withAdmin((admin) => admin.query(`DROP DATABASE IF EXISTS "${TEST_DATABASE}" WITH (FORCE)`))
})

describe('a part whose saved plan only this release reads', () => {
  it('is not landed, failed or sent by the release before', async () => {
    const id = await part({ plan: PLAN })
    const job = await sent(id)
    expect(await oldMove(id, job, 'ready', null)).toBe(false)
    expect(await oldMove(id, job, 'plan_failed', null)).toBe(false)
    expect(await standing(id)).toEqual({ pipeline: 'planning', pipelineJobId: job })

    expect(await movePipeline(manager, id, job, { pipeline: 'ready', jobId: null })).toBe(true)
    expect(await oldMove(id, null, 'sending', randomUUID())).toBe(false)
    expect(await standing(id)).toEqual({ pipeline: 'ready', pipelineJobId: null })
  })

  it('is left so whatever old setups its row still holds, and with a plan of no setups', async () => {
    for (const plan of [PLAN, { mayAddSetups: true, setups: [] }]) {
      const id = await part({ plan, setups: OLD_SETUPS })
      expect(await oldMove(id, null, 'sending', randomUUID())).toBe(false)
    }
  })

  it('keeps a run the release before asked for, to be landed here and planned anew', async () => {
    const id = await part()
    const [hold, job] = [randomUUID(), randomUUID()]
    expect(await oldMove(id, null, 'sending', hold)).toBe(true)
    await manager.query(
      `INSERT INTO "part_plan_drafts" ("partId", "plan", "setups", "version") VALUES ($1, $2, '[]', 1)`,
      [id, JSON.stringify({ ...PLAN, version: 1 })],
    )
    // Its own send, under way as the plan was saved, still says which job Toolpath took.
    expect(await oldMove(id, hold, 'planning', job)).toBe(true)
    expect(await oldMove(id, job, 'ready', null)).toBe(false)
    expect(await movePipeline(manager, id, job, { pipeline: 'ready', jobId: null })).toBe(true)
  })

  it('is the release before’s again once that saves over it', async () => {
    const id = await part({ plan: PLAN })
    await manager.query(
      `UPDATE "part_plan_drafts" SET "setups" = $2, "version" = "version" + 1 WHERE "partId" = $1`,
      [id, JSON.stringify(OLD_SETUPS)],
    )
    expect(await oldMove(id, null, 'sending', randomUUID())).toBe(true)
  })

  it('is let go once nothing has moved it for an hour, as after a rollback', async () => {
    const id = await part({ plan: PLAN })
    const job = await sent(id)
    await manager.query(
      `UPDATE "parts" SET "pipelineChangedAt" = now() - interval '61 minutes' WHERE "id" = $1`,
      [id],
    )
    expect(await oldMove(id, job, 'ready', null)).toBe(true)
    // Landed, but still not sent again from the old setups.
    expect(await oldMove(id, null, 'sending', randomUUID())).toBe(false)
  })

  it('is taken off its job as the release before revises its quote', async () => {
    const id = await part({ plan: PLAN })
    await sent(id)
    await manager.query(`UPDATE "quote_revisions" SET "lockedAt" = now() WHERE "id" = $1`, [
      REVISION,
    ])
    await manager.update(Part, { id }, { pipeline: 'plan_failed', pipelineJobId: null })
    expect(await standing(id)).toEqual({ pipeline: 'plan_failed', pipelineJobId: null })
  })
})

describe('a part whose plan both releases read', () => {
  it('is moved by either where its draft states no setup', async () => {
    for (const draft of [undefined, { setups: [] }]) {
      const id = await part(draft)
      const job = await sent(id)
      expect(await oldMove(id, job, 'ready', null)).toBe(true)
      expect(await oldMove(id, null, 'sending', randomUUID())).toBe(true)
    }
  })

  it('keeps this release’s run of old setups, which it reads otherwise', async () => {
    const id = await part({ setups: OLD_SETUPS })
    const job = await sent(id)
    expect(await oldMove(id, job, 'ready', null)).toBe(false)
    expect(await movePipeline(manager, id, job, { pipeline: 'ready', jobId: null })).toBe(true)
    // Its draft is still the old setups, which the release before plans as it always has.
    const [hold, next] = [randomUUID(), randomUUID()]
    expect(await oldMove(id, null, 'sending', hold)).toBe(true)
    expect(await oldMove(id, hold, 'planning', next)).toBe(true)
    expect(await oldMove(id, next, 'ready', null)).toBe(true)
  })
})

describe('a revision the release before makes', () => {
  /** The quote's next revision, with a copy of the part and its draft as that release copies them. */
  const revised = async (source: string, change: Partial<Part> = {}) => {
    const was = await manager.findOneByOrFail(Part, { id: source })
    const next = randomUUID()
    await manager.query(`UPDATE "quote_revisions" SET "lockedAt" = now() WHERE "id" = $1`, [
      REVISION,
    ])
    await manager.query(
      `INSERT INTO "quote_revisions" ("id", "quoteId", "number") VALUES ($1, $2, 2)`,
      [next, QUOTE],
    )
    const assembly = await manager.save(
      manager.create(Assembly, { revisionId: next, name: 'Bracket', position: 0 }),
    )
    const copy = await manager.save(
      manager.create(Part, {
        revisionId: next,
        assemblyId: assembly.id,
        name: was.name,
        position: was.position,
        enginePartId: was.enginePartId,
        ...change,
      }),
    )
    await manager.query(
      `INSERT INTO "part_plan_drafts" ("partId", "setups")
       SELECT $1, "setups" FROM "part_plan_drafts" WHERE "partId" = $2`,
      [copy.id, source],
    )
    const [draft] = (await manager.query(
      `SELECT "plan", "version" FROM "part_plan_drafts" WHERE "partId" = $1`,
      [copy.id],
    )) as Array<{ plan: unknown; version: number }>
    return draft
  }

  it('keeps each part’s plan', async () => {
    // Stamped with the copy's version, which that release starts again.
    expect(await revised(await part({ plan: PLAN, setups: OLD_SETUPS }))).toEqual({
      plan: { ...PLAN, version: 0 },
      version: 0,
    })
  })

  it('takes no plan that release has saved over, nor another part’s', async () => {
    const over = await part({ plan: PLAN })
    await manager.query(`UPDATE "part_plan_drafts" SET "version" = 2 WHERE "partId" = $1`, [over])
    expect(await revised(over)).toEqual({ plan: null, version: 0 })
    await manager.query(`DELETE FROM "quote_revisions" WHERE "quoteId" = $1 AND "number" = 2`, [
      QUOTE,
    ])
    const other = await part({ plan: PLAN })
    expect(await revised(other, { enginePartId: randomUUID() })).toEqual({ plan: null, version: 0 })
  })
})

describe('an assembly’s defaults', () => {
  /** An assembly and its first part, as the release before inserts them, or this one. */
  const uploaded = async (pipelineMoves: number, defaults: Partial<Assembly> = {}) => {
    const { id } = await manager.save(
      manager.create(Assembly, { revisionId: REVISION, name: 'New', position: 0, ...defaults }),
    )
    const add = (machineProfileId: string | null, toolCrib: Part['toolCrib']) =>
      manager.save(
        manager.create(Part, {
          revisionId: REVISION,
          assemblyId: id,
          name: 'New',
          position: 0,
          machineProfileId,
          toolCrib,
          ...(pipelineMoves > 0 ? { pipelineMoves } : {}),
        }),
      )
    await add(MACHINE, CRIB as Part['toolCrib'])
    const read = async () => {
      const { machineProfileId, toolCrib, workholding } = await manager.findOneByOrFail(Assembly, {
        id,
      })
      return { machineProfileId, toolCrib, workholding }
    }
    return { id, add, read }
  }

  it('are its first part’s where the release before made it, as the migration gave the rest', async () => {
    const { read } = await uploaded(0)
    expect(await read()).toEqual({ machineProfileId: MACHINE, toolCrib: CRIB, workholding: null })
  })

  it('stay cleared once a person clears them, whatever part comes later', async () => {
    const { id, add, read } = await uploaded(0)
    const cleared = { machineProfileId: null, toolCrib: [] }
    await manager.update(Assembly, { id }, cleared)
    await add(MACHINE, CRIB as Part['toolCrib'])
    expect(await read()).toEqual({ ...cleared, workholding: null })
  })

  it('are as this release says where it made the assembly', async () => {
    const { read } = await uploaded(1)
    expect(await read()).toEqual({ machineProfileId: null, toolCrib: [], workholding: null })
  })
})

describe('the migration', () => {
  it('comes off whole, every part kept, and goes on again', async () => {
    const id = await part({ plan: PLAN })
    const left = (): Promise<Array<{ name: string }>> =>
      manager.query(
        `SELECT tgname AS name FROM pg_trigger WHERE tgname LIKE 'plan_rollout_%'
         UNION ALL SELECT proname FROM pg_proc WHERE proname LIKE 'plan_rollout_%'
         UNION ALL SELECT column_name FROM information_schema.columns WHERE column_name = 'pipelineMoves'`,
      )
    expect(await left()).toHaveLength(7)
    // The migrations added after it come off first.
    const rollout = APP_MIGRATIONS.findIndex(({ name }) => name.startsWith('PlanHierarchyRollout'))
    for (let each = APP_MIGRATIONS.length; each > rollout; each--) {
      await dataSource.undoLastMigration()
    }
    expect(await left()).toEqual([])
    await dataSource.runMigrations()
    expect(await left()).toHaveLength(7)
    expect(await oldMove(id, null, 'sending', randomUUID())).toBe(false)
  })
})
