import type { DataSource, EntityManager } from 'typeorm'
import { describe, expect, it, vi } from 'vitest'
import { getDb, refusingTransaction } from './db'

const dataSource = vi.hoisted(() => ({ isInitialized: false, initialize: vi.fn() }))
vi.mock('./data-source', () => ({ AppDataSource: dataSource }))

describe('getDb', () => {
  it('connects again on the next request when the database was down for the first', async () => {
    dataSource.initialize
      .mockRejectedValueOnce(new Error('connect ECONNREFUSED'))
      .mockImplementationOnce(async () => {
        dataSource.isInitialized = true
      })

    await expect(getDb()).rejects.toThrow('ECONNREFUSED')
    await expect(getDb()).resolves.toBe(dataSource)
    expect(dataSource.initialize).toHaveBeenCalledTimes(2)
  })
})

/** A data source whose transaction records whether it committed or rolled back. */
const recording = () => {
  const outcomes: Array<string> = []
  const db = {
    transaction: async (run: (manager: EntityManager) => Promise<unknown>) => {
      try {
        const answer = await run({} as EntityManager)
        outcomes.push('committed')
        return answer
      } catch (error) {
        outcomes.push('rolled back')
        throw error
      }
    },
  } as unknown as Pick<DataSource, 'transaction'>
  return { db, outcomes }
}

describe('refusingTransaction', () => {
  it('commits and answers what the work returns', async () => {
    const { db, outcomes } = recording()

    expect(await refusingTransaction(db, async () => 'saved')).toBe('saved')
    expect(outcomes).toEqual(['committed'])
  })

  it('rolls back and answers the refusal where the work refuses', async () => {
    const { db, outcomes } = recording()

    const answer = await refusingTransaction<string, { error: string }>(db, async (_, refuse) =>
      refuse({ error: 'choice_needed' }),
    )

    expect(answer).toEqual({ error: 'choice_needed' })
    expect(outcomes).toEqual(['rolled back'])
  })

  it('rolls back and rethrows any other failure', async () => {
    const { db, outcomes } = recording()

    await expect(
      refusingTransaction(db, async () => {
        throw new Error('lost connection')
      }),
    ).rejects.toThrow('lost connection')
    expect(outcomes).toEqual(['rolled back'])
  })

  it('leaves a refusal of a transaction nested in it to that transaction', async () => {
    const { db } = recording()

    const answer = await refusingTransaction<string, string>(db, async () => {
      const inner = await refusingTransaction<string, string>(db, async (_, refuse) =>
        refuse('inner'),
      )
      return `outer saw ${inner}`
    })

    expect(answer).toBe('outer saw inner')
  })
})
