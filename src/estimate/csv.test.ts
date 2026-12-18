import { describe, expect, it } from 'vitest'
import { toBaselineLines } from './adapter'
import { DEFAULT_SETTINGS, EMPTY_ESTIMATE_STATE, type BaselineLine } from './types'
import { csvFilename, escapeCsv, toCsv } from './csv'
import { resolveEstimate } from './domain'
import { withConvertedLine } from './line-patch'

const BASELINE: Array<BaselineLine> = [
  {
    sourceKey: 'machining',
    type: 'group',
    enabled: true,
    name: 'Machining Time',
    durationSeconds: 0,
    quantity: 1,
    ratePerHour: null,
    unitPrice: null,
    valueMode: 'duration',
    totalScope: 'perPart',
    sortOrder: 0,
    parentSourceKey: null,
  },
  {
    sourceKey: 'op',
    type: 'action',
    enabled: true,
    name: 'Whole Part Roughing',
    durationSeconds: 144,
    quantity: 1,
    ratePerHour: 150,
    unitPrice: null,
    valueMode: 'duration',
    totalScope: 'perPart',
    sortOrder: 1,
    parentSourceKey: 'machining',
    metadata: { toolName: '1/2" Flat End Mill' },
  },
]

describe('escapeCsv', () => {
  it('quotes a cell that would otherwise break the row', () => {
    expect(escapeCsv('Bracket, rev 2')).toBe('"Bracket, rev 2"')
    expect(escapeCsv('1/2" End Mill')).toBe('"1/2"" End Mill"')
    expect(escapeCsv('two\nlines')).toBe('"two\nlines"')
  })

  it('defuses a cell a spreadsheet would run as a formula', () => {
    // A part name comes from a CAD file this app did not write. Excel reads a leading `=` as code.
    // Prefixing is enough on its own — quoting is only for cells that would break the row shape.
    expect(escapeCsv('=1+1')).toBe(`'=1+1`)
    expect(escapeCsv('@SUM(A1)')).toBe(`'@SUM(A1)`)
    expect(escapeCsv('-2+3')).toBe(`'-2+3`)
    // Both problems at once: defused and quoted.
    expect(escapeCsv('=1,2')).toBe(`"'=1,2"`)
  })

  it('defuses every line of a multi-line cell, not only the first', () => {
    expect(escapeCsv('safe\n=danger')).toBe(`"safe\n'=danger"`)
  })

  it('leaves an ordinary cell alone', () => {
    expect(escapeCsv('Whole Part Roughing')).toBe('Whole Part Roughing')
    expect(escapeCsv(null)).toBe('')
  })
})

describe('toCsv', () => {
  const csv = () => toCsv(resolveEstimate(BASELINE, EMPTY_ESTIMATE_STATE), 'in').split('\n')

  it('exports cylinder dimensions and the same material charge as the estimate', () => {
    const settings = { ...DEFAULT_SETTINGS, materialPricePerKg: 10, materialDensity: 1000 }
    const baseline = toBaselineLines(
      {
        partId: 'part',
        planId: 'plan',
        setups: [],
        stock: {
          input: { mode: 'automaticRoundStock' },
          resolved: {
            shape: 'cylinder',
            origin: { x: 0, y: 0, z: 0 },
            axis: { x: 0, y: 0, z: 1 },
            diameter: 100,
            length: 100,
          },
        },
      },
      settings,
      2,
    )
    const estimate = resolveEstimate(baseline, { ...EMPTY_ESTIMATE_STATE, quantity: 2 }, settings)
    const exported = toCsv(estimate, 'mm')
    expect(exported).toContain('Material Ø 100 x 100 mm')
    expect(exported).toContain('Total,,,,15.70')
  })

  it('names a library tool by the label the table shows, its own T number included', () => {
    const tool = {
      name: '1/4" 3FL Square Endmill',
      key: 'k',
      kind: 'FlatEndmill',
      diameter: 6.35,
      fluteLength: 19,
      library: { name: 'Shop tools', version: 2 },
    }
    const rows = toCsv(
      resolveEstimate(
        [BASELINE[0]!, { ...BASELINE[1]!, metadata: { toolNumber: 'T9', tool, toolName: 'k' } }],
        EMPTY_ESTIMATE_STATE,
      ),
      'in',
    ).split('\n')
    expect(rows[2]).toContain('"T9 · 1/4"" 3FL Square Endmill"')
  })

  it('writes a header, a row per line, and a total', () => {
    const rows = csv()
    expect(rows[0]).toBe('Name,Tool,Quantity / Duration,Rate / Unit price,Total')
    expect(rows[1]).toContain('Machining Time')
    expect(rows[2]).toContain('Whole Part Roughing')
    expect(rows.at(-1)).toBe('Total,,,,6.00')
  })

  it('lists a line added by hand under the line it was added to, as the table does', () => {
    const rows = toCsv(
      resolveEstimate(
        [
          ...BASELINE,
          {
            ...BASELINE[0]!,
            sourceKey: 'other',
            name: 'Other Items',
            valueMode: 'price',
            sortOrder: 2,
          },
        ],
        {
          ...EMPTY_ESTIMATE_STATE,
          userLines: [
            {
              id: 'u',
              sortOrder: 9000,
              patch: { name: 'Deburr', quantity: 1, unitPrice: 5, parentSourceKey: 'machining' },
            },
          ],
        },
      ),
      'in',
    ).split('\n')
    expect(rows.slice(1, -1).map((row) => row.split(',')[0])).toEqual([
      'Machining Time',
      'Whole Part Roughing',
      'Deburr',
      'Other Items',
    ])
  })

  it('writes money without thousand separators, which would split the cell', () => {
    const big = toCsv(
      resolveEstimate(
        [{ ...BASELINE[1]!, parentSourceKey: null, durationSeconds: 360000 }],
        EMPTY_ESTIMATE_STATE,
      ),
      'in',
    )
    expect(big).toContain('15000.00')
    expect(big).not.toContain('15,000')
  })

  it('writes a line switched to $/qty with the quantity the table shows', () => {
    const baseline = [BASELINE[0]!, { ...BASELINE[1]!, durationSeconds: 600 }]
    const { lines } = resolveEstimate(baseline, EMPTY_ESTIMATE_STATE)
    const converted = withConvertedLine(EMPTY_ESTIMATE_STATE, lines, baseline, 'op')
    const rows = toCsv(resolveEstimate(baseline, converted), 'in').split('\n')
    expect(rows[2]).toBe('Whole Part Roughing,"1/2"" Flat End Mill",0.1667,150.00,25.00')
  })

  it('marks a disabled line rather than dropping it', () => {
    const rows = toCsv(
      resolveEstimate(BASELINE, { ...EMPTY_ESTIMATE_STATE, patches: { op: { enabled: false } } }),
      'in',
    ).split('\n')
    expect(rows[2]).toContain('Whole Part Roughing (disabled)')
  })
})

describe('csvFilename', () => {
  it('names the file after the part', () => {
    expect(csvFilename('top_clamp')).toBe('top_clamp-estimate.csv')
  })

  it('keeps a name with spaces or slashes from becoming a path', () => {
    expect(csvFilename('Simple Cube')).toBe('Simple_Cube-estimate.csv')
    expect(csvFilename('../etc/passwd')).toBe('.._etc_passwd-estimate.csv')
  })
})
