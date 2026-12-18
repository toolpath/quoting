import { IsNull, type EntityManager } from 'typeorm'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { QuotePurchaseOrder } from '../data/entities/quote-purchase-order'
import { QuoteRevision } from '../data/entities/quote-revision'
import {
  discardPurchaseOrderFile,
  findWorkspacePurchaseOrder,
  insertPurchaseOrder,
  keepPurchaseOrderFile,
  looksLikePdf,
  purchaseOrderFilename,
  purchaseOrderKey,
  purchaseOrderSummary,
  purgeQuoteStorage,
  quotePrefix,
  readPurchaseOrder,
  removePurchaseOrder,
} from './purchase-orders'
import { log } from '../log'

const mocks = vi.hoisted(() => ({
  getDb: vi.fn(),
  execute: vi.fn(),
  values: vi.fn(),
  orIgnore: vi.fn(),
  store: {
    put: vi.fn(),
    get: vi.fn(),
    delete: vi.fn(),
    deletePrefix: vi.fn(),
  },
  calls: [] as Array<string>,
  manager: {} as EntityManager,
}))

vi.mock('../data/db', () => ({ getDb: mocks.getDb }))
vi.mock('./storage', () => ({ getObjectStore: () => mocks.store }))

const WORKSPACE_ID = 'workspace-1'
const QUOTE_ID = 'quote-1'
const REVISION_ID = 'revision-1'
const TARGET = { workspaceId: WORKSPACE_ID, quoteId: QUOTE_ID, revisionId: REVISION_ID }
const PDF = new TextEncoder().encode('%PDF-1.7 an order')
const CHOICE = {
  currency: 'USD',
  lines: [
    {
      assemblyId: 'part-1',
      name: 'Bracket',
      quantity: 10,
      priceEach: 5,
      total: 50,
      parts: [{ partId: 'part-1', name: 'Bracket', count: 1, pieces: 10, priceEach: 5, total: 50 }],
    },
  ],
  charges: [{ name: 'Freight', quantity: 1, unitPrice: 12.5, total: 12.5 }],
  expedite: null,
}

/**
 * The revision query, answering the revision it is asked for — or none, for another workspace's.
 * The conditions it was given are returned, since a fake that ignored them could not tell the
 * workspace's own revision from anyone's.
 */
const findsRevision = (revision: { id: string } | null) => {
  const conditions: Array<[string, Record<string, string>]> = []
  const query = {
    innerJoin: () => query,
    where: (sql: string, params: Record<string, string>) => {
      conditions.push([sql, params])
      return query
    },
    andWhere: (sql: string, params: Record<string, string>) => {
      conditions.push([sql, params])
      return query
    },
    getOne: () => Promise.resolve(revision),
  }
  vi.spyOn(QuoteRevision, 'createQueryBuilder').mockReturnValue(query as never)
  return conditions
}

beforeEach(() => {
  vi.restoreAllMocks()
  vi.resetAllMocks()
  vi.spyOn(log, 'error').mockImplementation(() => {})
  mocks.calls.length = 0
  const insert = {
    insert: () => insert,
    into: () => insert,
    values: (row: unknown) => {
      mocks.values(row)
      return insert
    },
    orIgnore: () => {
      mocks.orIgnore()
      return insert
    },
    returning: () => insert,
    execute: mocks.execute,
  }
  mocks.getDb.mockResolvedValue({})
  mocks.manager = { createQueryBuilder: () => insert } as unknown as EntityManager
  // The insert writes its row and answers with it, as Postgres does through RETURNING.
  mocks.execute.mockImplementation(async () => {
    mocks.calls.push('insert row')
    return { raw: [{ createdAt: new Date('2026-10-01T12:00:00Z') }] }
  })
  mocks.store.put.mockImplementation(async () => {
    mocks.calls.push('put bytes')
  })
  mocks.store.delete.mockImplementation(async () => {
    mocks.calls.push('delete bytes')
  })
})

describe('looksLikePdf', () => {
  it('accepts bytes that open the way a PDF does', () => {
    expect(looksLikePdf(PDF)).toBe(true)
  })

  it.each([
    ['nothing', ''],
    ['only the header', '%PDF-'],
    ['a web page', '<!doctype html><script>alert(1)</script>'],
    ['a header that is not at the start', ' %PDF-1.7'],
  ])('refuses %s', (_, content) => {
    expect(looksLikePdf(new TextEncoder().encode(content))).toBe(false)
  })
})

describe('purchaseOrderFilename', () => {
  it('keeps a plain name', () => {
    expect(purchaseOrderFilename('PO-1042.pdf')).toBe('PO-1042.pdf')
  })

  it('strips any path and unsafe characters', () => {
    expect(purchaseOrderFilename('../../etc/order "final".PDF')).toBe('order__final_.pdf')
  })

  it('ends in .pdf whatever the file was called, since that is what the bytes are', () => {
    expect(purchaseOrderFilename('order.exe')).toBe('order.exe.pdf')
  })

  it('caps the length', () => {
    expect(purchaseOrderFilename(`${'a'.repeat(300)}.pdf`)).toBe(`${'a'.repeat(100)}.pdf`)
  })

  it('falls back to a name when the upload had none worth keeping', () => {
    expect(purchaseOrderFilename('')).toBe('purchase-order.pdf')
    expect(purchaseOrderFilename('???.pdf')).toBe('purchase-order.pdf')
  })
})

describe('purchaseOrderKey', () => {
  it('sits under its quote, so a deleted quote is one prefix', () => {
    expect(quotePrefix(WORKSPACE_ID, QUOTE_ID)).toBe('orgs/workspace-1/quotes/quote-1/')
    expect(purchaseOrderKey(WORKSPACE_ID, QUOTE_ID, 'po-1')).toBe(
      'orgs/workspace-1/quotes/quote-1/purchase-orders/po-1.pdf',
    )
  })
})

describe('keepPurchaseOrderFile', () => {
  it('puts the bytes under a key made from a fresh id, with a safe name kept beside them', async () => {
    const kept = await keepPurchaseOrderFile(TARGET, { filename: 'PO 1042.pdf', bytes: PDF })

    expect(kept).toEqual({
      id: expect.any(String),
      target: TARGET,
      key: purchaseOrderKey(WORKSPACE_ID, QUOTE_ID, kept.id),
      filename: 'PO_1042.pdf',
      sizeBytes: PDF.byteLength,
    })
    expect(mocks.store.put).toHaveBeenCalledWith(kept.key, PDF, 'application/pdf')
  })

  it('never names the stored bytes after the uploaded file', async () => {
    await keepPurchaseOrderFile(TARGET, { filename: '../../escape.pdf', bytes: PDF })

    expect(mocks.store.put.mock.calls[0]![0]).not.toContain('escape')
  })
})

describe('insertPurchaseOrder', () => {
  const keep = () => keepPurchaseOrderFile(TARGET, { filename: 'PO 1042.pdf', bytes: PDF })

  it('writes the row that points at the kept bytes, after them', async () => {
    const kept = await keep()

    const stored = await insertPurchaseOrder(mocks.manager, kept, CHOICE)

    expect(mocks.calls).toEqual(['put bytes', 'insert row'])
    expect(mocks.values).toHaveBeenCalledWith({
      id: kept.id,
      revisionId: REVISION_ID,
      storageKey: kept.key,
      filename: 'PO_1042.pdf',
      sizeBytes: PDF.byteLength,
      ...CHOICE,
    })
    expect(stored).toEqual({
      id: kept.id,
      summary: {
        filename: 'PO_1042.pdf',
        sizeBytes: PDF.byteLength,
        uploadedAt: '2026-10-01T12:00:00.000Z',
        ...CHOICE,
        // The parts and the charges, as the payment page totals them.
        total: 62.5,
        confirmedAt: null,
      },
    })
  })

  it('leaves a second row for the unique index to turn away, rather than failing on it', async () => {
    await insertPurchaseOrder(mocks.manager, await keep(), CHOICE)

    expect(mocks.orIgnore).toHaveBeenCalledOnce()
  })

  it('says so when the revision already has one, and leaves the bytes to its caller', async () => {
    // The index turned the row away, so the statement wrote nothing.
    mocks.execute.mockResolvedValue({ raw: [] })

    expect(await insertPurchaseOrder(mocks.manager, await keep(), CHOICE)).toBe('already_uploaded')
    expect(mocks.store.delete).not.toHaveBeenCalled()
  })
})

describe('discardPurchaseOrderFile', () => {
  it('removes the kept bytes, and only those', async () => {
    const kept = await keepPurchaseOrderFile(TARGET, { filename: 'po.pdf', bytes: PDF })

    await discardPurchaseOrderFile(kept)

    expect(mocks.store.delete).toHaveBeenCalledExactlyOnceWith(kept.key)
  })

  it('never throws, since the row that would name the bytes is not there', async () => {
    mocks.store.delete.mockRejectedValue(new Error('store down'))
    const kept = await keepPurchaseOrderFile(TARGET, { filename: 'po.pdf', bytes: PDF })

    await expect(discardPurchaseOrderFile(kept)).resolves.toBeUndefined()
  })
})

describe('findWorkspacePurchaseOrder', () => {
  it('looks only among this workspace’s quotes, for this quote’s revision', async () => {
    const conditions = findsRevision({ id: REVISION_ID })
    vi.spyOn(QuotePurchaseOrder, 'findOne').mockResolvedValue(null)

    await findWorkspacePurchaseOrder(WORKSPACE_ID, QUOTE_ID, REVISION_ID)

    expect(conditions).toEqual(
      expect.arrayContaining([
        ['quote.workspaceId = :workspaceId', { workspaceId: WORKSPACE_ID }],
        ['revision.quoteId = :quoteId', { quoteId: QUOTE_ID }],
        ['revision.id = :revisionId', { revisionId: REVISION_ID }],
      ]),
    )
  })
})

describe('readPurchaseOrder', () => {
  it('reads the bytes of the workspace’s own revision', async () => {
    findsRevision({ id: REVISION_ID })
    vi.spyOn(QuotePurchaseOrder, 'findOne').mockResolvedValue({
      storageKey: 'key-1',
    } as QuotePurchaseOrder)
    mocks.store.get.mockResolvedValue(PDF)

    expect(await readPurchaseOrder(WORKSPACE_ID, QUOTE_ID, REVISION_ID)).toBe(PDF)
    expect(mocks.store.get).toHaveBeenCalledWith('key-1')
  })

  it('finds nothing for a revision that is not the workspace’s, without looking for a file', async () => {
    findsRevision(null)
    const findOne = vi.spyOn(QuotePurchaseOrder, 'findOne')

    expect(await readPurchaseOrder(WORKSPACE_ID, QUOTE_ID, REVISION_ID)).toBeNull()
    expect(findOne).not.toHaveBeenCalled()
    expect(mocks.store.get).not.toHaveBeenCalled()
  })
})

describe('removePurchaseOrder', () => {
  it('deletes the row first, then the bytes', async () => {
    findsRevision({ id: REVISION_ID })
    vi.spyOn(QuotePurchaseOrder, 'findOne').mockResolvedValue({
      id: 'po-1',
      storageKey: 'key-1',
    } as QuotePurchaseOrder)
    const remove = vi.spyOn(QuotePurchaseOrder, 'delete').mockImplementation(async () => {
      mocks.calls.push('delete row')
      return { raw: [], affected: 1 }
    })

    expect(await removePurchaseOrder(WORKSPACE_ID, QUOTE_ID, REVISION_ID)).toBe('removed')

    expect(remove).toHaveBeenCalledWith({ id: 'po-1', confirmedAt: IsNull() })
    expect(mocks.store.delete).toHaveBeenCalledWith('key-1')
    expect(mocks.calls).toEqual(['delete row', 'delete bytes'])
  })

  it('still counts as removed when the store cannot be reached', async () => {
    findsRevision({ id: REVISION_ID })
    vi.spyOn(QuotePurchaseOrder, 'findOne').mockResolvedValue({
      id: 'po-1',
      storageKey: 'key-1',
    } as QuotePurchaseOrder)
    vi.spyOn(QuotePurchaseOrder, 'delete').mockResolvedValue({ raw: [], affected: 1 })
    mocks.store.delete.mockRejectedValue(new Error('store is down'))

    expect(await removePurchaseOrder(WORKSPACE_ID, QUOTE_ID, REVISION_ID)).toBe('removed')
    expect(log.error).toHaveBeenCalled()
  })

  it('keeps a confirmed purchase order, and its bytes', async () => {
    findsRevision({ id: REVISION_ID })
    vi.spyOn(QuotePurchaseOrder, 'findOne').mockResolvedValue({
      id: 'po-1',
      storageKey: 'key-1',
    } as QuotePurchaseOrder)
    // The delete is conditional on not being confirmed, so a confirmed row is not touched.
    vi.spyOn(QuotePurchaseOrder, 'delete').mockResolvedValue({ raw: [], affected: 0 })

    expect(await removePurchaseOrder(WORKSPACE_ID, QUOTE_ID, REVISION_ID)).toBe('confirmed')
    expect(mocks.store.delete).not.toHaveBeenCalled()
  })

  it('removes nothing where there is nothing', async () => {
    findsRevision({ id: REVISION_ID })
    vi.spyOn(QuotePurchaseOrder, 'findOne').mockResolvedValue(null)
    const remove = vi.spyOn(QuotePurchaseOrder, 'delete')

    expect(await removePurchaseOrder(WORKSPACE_ID, QUOTE_ID, REVISION_ID)).toBe('not_found')
    expect(remove).not.toHaveBeenCalled()
  })
})

describe('purgeQuoteStorage', () => {
  it('wipes the quote’s prefix', async () => {
    await purgeQuoteStorage(WORKSPACE_ID, QUOTE_ID)

    expect(mocks.store.deletePrefix).toHaveBeenCalledWith('orgs/workspace-1/quotes/quote-1/')
  })

  it('never throws, since the quote is already deleted', async () => {
    mocks.store.deletePrefix.mockRejectedValue(new Error('store is down'))

    await expect(purgeQuoteStorage(WORKSPACE_ID, QUOTE_ID)).resolves.toBeUndefined()
  })
})

describe('purchaseOrderSummary', () => {
  it('reads an order kept before assemblies as the assembly of one its part became', () => {
    const summary = purchaseOrderSummary({
      filename: 'PO-1042.pdf',
      sizeBytes: 17,
      currency: 'USD',
      lines: [{ partId: 'part-1', name: 'Bracket', quantity: 10, priceEach: 5, total: 50 }],
      charges: [],
      expedite: null,
      confirmedAt: null,
      createdAt: new Date('2026-10-01T12:00:00Z'),
    })
    expect(summary.lines).toEqual(CHOICE.lines)
    expect(summary.total).toBe(50)
  })
})
