import type { QueryRunner } from 'typeorm'
import { describe, expect, it } from 'vitest'
import { Baseline1793921127000 } from './migrations/1793921127000-Baseline'
import { PlanHierarchy1795500000000 } from './migrations/1795500000000-PlanHierarchy'

/*
  The statements, in order. The backfill itself runs against Postgres in
  `plan-hierarchy-migration.integration.test.ts`; this pins what it runs.
*/

/** A runner that keeps the statements run, in order, each on one line. */
const recorder = () => {
  const queries: Array<string> = []
  const runner = {
    query: async (sql: string) => void queries.push(sql.replace(/\s+/g, ' ').trim()),
  } as unknown as QueryRunner
  return { queries, runner }
}

describe('the plan hierarchy migration', () => {
  it('runs after the baseline', () => {
    const stamp = (name: string) => Number(name.match(/(\d+)$/)?.[1])
    expect(stamp(new PlanHierarchy1795500000000().name)).toBeGreaterThan(
      stamp(Baseline1793921127000.name),
    )
  })

  it('only adds: a nullable plan, machines running 3 axis and 3+2 tilting 90°, assembly defaults', async () => {
    const { queries, runner } = recorder()
    await new PlanHierarchy1795500000000().up(runner)
    expect(queries.slice(0, 5)).toEqual([
      'ALTER TABLE "part_plan_drafts" ADD COLUMN "plan" jsonb',
      `ALTER TABLE "machine_profiles" ADD COLUMN "processes" jsonb NOT NULL DEFAULT '["3axis","3+2"]'`,
      'ALTER TABLE "machine_profiles" ADD COLUMN "maxTiltDeg" double precision',
      'UPDATE "machine_profiles" SET "maxTiltDeg" = 90',
      'ALTER TABLE "assemblies" ADD COLUMN "machineProfileId" uuid, ' +
        `ADD COLUMN "toolCrib" jsonb NOT NULL DEFAULT '[]', ADD COLUMN "workholding" varchar, ` +
        'ADD CONSTRAINT "FK_assemblies_machine_profile" FOREIGN KEY ("machineProfileId") ' +
        'REFERENCES "machine_profiles" ("id") ON DELETE SET NULL',
    ])
    // Then each assembly takes its first part's machine and crib.
    expect(queries[5]).toMatch(
      /^UPDATE "assemblies" a SET .*ORDER BY "assemblyId", "position", "createdAt"/,
    )
    expect(queries).toHaveLength(6)
    expect(queries.join('\n')).not.toMatch(/DROP|NOT NULL(?! DEFAULT)/)
  })

  it('takes down what it put up', async () => {
    const { queries, runner } = recorder()
    await new PlanHierarchy1795500000000().down(runner)
    expect(queries).toEqual([
      'ALTER TABLE "assemblies" DROP CONSTRAINT "FK_assemblies_machine_profile", ' +
        'DROP COLUMN "workholding", DROP COLUMN "toolCrib", DROP COLUMN "machineProfileId"',
      'ALTER TABLE "machine_profiles" DROP COLUMN "maxTiltDeg", DROP COLUMN "processes"',
      'ALTER TABLE "part_plan_drafts" DROP COLUMN "plan"',
    ])
  })
})
