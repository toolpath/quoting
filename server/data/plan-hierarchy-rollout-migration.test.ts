import type { QueryRunner } from 'typeorm'
import { describe, expect, it } from 'vitest'
import { APP_MIGRATIONS } from './data-source'
import { PartRowColors1797270471000 } from './migrations/1797270471000-PartRowColors'
import { PlanHierarchyRollout1797436000000 } from './migrations/1797436000000-PlanHierarchyRollout'

/*
  What the migration puts up and takes down. What its triggers do is checked on Postgres in
  `plan-hierarchy-rollout.integration.test.ts`.
*/

const recorder = () => {
  const queries: Array<string> = []
  const runner = {
    query: async (sql: string) => void queries.push(sql.replace(/\s+/g, ' ').trim()),
  } as unknown as QueryRunner
  return { queries, runner }
}

const ADDED = /^(?:CREATE|ALTER TABLE "parts" ADD) (FUNCTION|TRIGGER|COLUMN) "([^"]+)"/
const DROPPED = /^(?:DROP|ALTER TABLE "parts" DROP) (FUNCTION|TRIGGER|COLUMN) "([^"]+)"/

const named = (queries: ReadonlyArray<string>, pattern: RegExp) =>
  queries.map((query) => {
    const found = pattern.exec(query)
    return found ? found.slice(1).join(' ') : query
  })

describe('the plan hierarchy rollout migration', () => {
  it('runs last, after the columns it watches are there', () => {
    expect(APP_MIGRATIONS.indexOf(PlanHierarchyRollout1797436000000)).toBe(
      APP_MIGRATIONS.indexOf(PartRowColors1797270471000) + 1,
    )
  })

  it('only adds, and takes down all it put up, last first', async () => {
    const up = recorder()
    const down = recorder()
    const migration = new PlanHierarchyRollout1797436000000()
    await migration.up(up.runner)
    await migration.down(down.runner)
    const added = named(up.queries, ADDED)
    expect(added).toEqual([
      'COLUMN pipelineMoves',
      'FUNCTION plan_rollout_keep_run',
      'TRIGGER plan_rollout_keep_run',
      'FUNCTION plan_rollout_copy_plan',
      'TRIGGER plan_rollout_copy_plan',
      'FUNCTION plan_rollout_assembly_defaults',
      'TRIGGER plan_rollout_assembly_defaults',
    ])
    expect(named(down.queries, DROPPED)).toEqual([...added].reverse())
  })
})
