import type { DataSource } from 'typeorm'
import { describe, expect, it, vi } from 'vitest'
import { migrate } from './migrate-command'
import type * as LogModule from '../log'

vi.mock('../log', async (importOriginal) => ({
  ...(await importOriginal<typeof LogModule>()),
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}))

const fakeDataSource = (runMigrations = vi.fn(async () => [])) => {
  const calls = {
    initialize: vi.fn(async () => undefined),
    runMigrations,
    undoLastMigration: vi.fn(async () => undefined),
    destroy: vi.fn(async () => undefined),
  }
  return { calls, dataSource: calls as unknown as DataSource }
}

describe('the migrate command', () => {
  it('applies what is pending, then closes its connection', async () => {
    const { calls, dataSource } = fakeDataSource()

    await migrate(dataSource, { revert: false })

    expect(calls.runMigrations).toHaveBeenCalledOnce()
    expect(calls.undoLastMigration).not.toHaveBeenCalled()
    expect(calls.destroy).toHaveBeenCalledOnce()
  })

  it('rolls the last migration back, and applies none, where asked to revert', async () => {
    const { calls, dataSource } = fakeDataSource()

    await migrate(dataSource, { revert: true })

    expect(calls.undoLastMigration).toHaveBeenCalledOnce()
    expect(calls.runMigrations).not.toHaveBeenCalled()
    expect(calls.destroy).toHaveBeenCalledOnce()
  })

  it('closes its connection and fails where a migration fails', async () => {
    const failed = new Error('relation already exists')
    const { calls, dataSource } = fakeDataSource(vi.fn(async () => Promise.reject(failed)))

    await expect(migrate(dataSource, { revert: false })).rejects.toBe(failed)

    expect(calls.destroy).toHaveBeenCalledOnce()
  })
})
