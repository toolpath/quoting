import type { QueryRunner } from 'typeorm'
import { describe, expect, it } from 'vitest'
import { APP_MIGRATIONS } from './data-source'
import { PlanHierarchy1795500000000 } from './migrations/1795500000000-PlanHierarchy'
import { PartRowColors1797270471000 } from './migrations/1797270471000-PartRowColors'

/*
  The statements, in order. The column itself is checked on Postgres in
  `part-row-colors-migration.integration.test.ts`; this pins what it runs.
*/

const recorder = () => {
  const queries: Array<string> = []
  const runner = {
    query: async (sql: string) => void queries.push(sql.replace(/\s+/g, ' ').trim()),
  } as unknown as QueryRunner
  return { queries, runner }
}

describe('the part row colours migration', () => {
  it('runs after the plan hierarchy, listed after it', () => {
    const stamp = (name: string) => Number(name.match(/(\d+)$/)?.[1])
    expect(stamp(new PartRowColors1797270471000().name)).toBeGreaterThan(
      stamp(new PlanHierarchy1795500000000().name),
    )
    expect(APP_MIGRATIONS.indexOf(PartRowColors1797270471000)).toBe(
      APP_MIGRATIONS.indexOf(PlanHierarchy1795500000000) + 1,
    )
  })

  it('only adds the column, none for every part', async () => {
    const { queries, runner } = recorder()
    await new PartRowColors1797270471000().up(runner)
    expect(queries).toEqual([
      `ALTER TABLE "parts" ADD COLUMN "rowColors" jsonb NOT NULL DEFAULT '[]'`,
    ])
  })

  it('takes down what it put up', async () => {
    const { queries, runner } = recorder()
    await new PartRowColors1797270471000().down(runner)
    expect(queries).toEqual(['ALTER TABLE "parts" DROP COLUMN "rowColors"'])
  })
})
