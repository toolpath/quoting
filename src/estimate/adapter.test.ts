import { describe, expect, it } from 'vitest'
import { defaultStock } from '@toolpath/quoting/inputs'
import type { RotatingToolAssembly } from '@toolpath/tool-support'
import {
  blankBaseline,
  bodyBlockOf,
  estimateResponseOf,
  isPlanLineKey,
  isWithoutPlan,
  numberTools,
  planCaseOf,
  toBaselineLines,
  type PartEstimateResponse,
  type SyntheticTool,
  type ToolLibraryOf,
} from './adapter'
import { toolLabel } from './tool-format'
import { resolveEstimate } from './domain'
import {
  DEFAULT_SETTINGS,
  EMPTY_ESTIMATE_STATE,
  type BaselineLine,
  type EstimateSettings,
} from './types'

const settings = (overrides: Partial<EstimateSettings> = {}): EstimateSettings => ({
  ...DEFAULT_SETTINGS,
  ...overrides,
})

/** One setup whose three actions use two tools: the second repeats the first, the third changes. */
const RESPONSE: PartEstimateResponse = {
  partId: 'part',
  planId: 'plan',
  setups: [
    {
      idx: 0,
      actions: [
        {
          actionId: 'a',
          idx: 0,
          planCase: 'WholePartRoughing',
          toolName: 'endmill',
          machiningTime: 100,
        },
        { actionId: 'b', idx: 1, planCase: 'FinishFacing', toolName: 'endmill', machiningTime: 50 },
        { actionId: 'c', idx: 2, planCase: 'Chamfer2d', toolName: 'chamfer', machiningTime: 20 },
      ],
    },
  ],
}

const find = (lines: Array<BaselineLine>, sourceKey: string): BaselineLine | undefined =>
  lines.find((line) => line.sourceKey === sourceKey)

describe('toBaselineLines', () => {
  it('names an action in sentence case (D-24)', () => {
    const lines = toBaselineLines(RESPONSE, settings())
    expect(find(lines, 'action:0:0')?.name).toBe('Whole part roughing')
  })

  it('names an action by its intent, which Engine API 1.17 reports in place of the plan case', () => {
    const current: PartEstimateResponse = {
      ...RESPONSE,
      setups: [
        {
          idx: 0,
          actions: [
            { actionId: 'a', idx: 0, intent: 'AdaptiveRough', toolName: 'em', machiningTime: 9 },
          ],
        },
      ],
    }
    const line = find(toBaselineLines(current, settings()), 'action:0:0')
    expect(line?.name).toBe('Adaptive rough')
    expect(line?.metadata?.planCase).toBe('AdaptiveRough')
  })

  describe('tool change time', () => {
    it('is not charged at all when the profile leaves it at zero', () => {
      const lines = toBaselineLines(RESPONSE, settings({ toolChangeSeconds: 0 }))
      expect(find(lines, 'action:0:0')?.durationSeconds).toBe(100)
      expect(find(lines, 'action:0:1')?.durationSeconds).toBe(50)
      expect(find(lines, 'action:0:2')?.durationSeconds).toBe(20)
    })

    it('is charged on the first action of a setup, which starts with an empty spindle', () => {
      const lines = toBaselineLines(RESPONSE, settings({ toolChangeSeconds: 8 }))
      expect(find(lines, 'action:0:0')?.durationSeconds).toBe(108)
    })

    it('is not charged again when the next action keeps the same tool', () => {
      const lines = toBaselineLines(RESPONSE, settings({ toolChangeSeconds: 8 }))
      expect(find(lines, 'action:0:1')?.durationSeconds).toBe(50)
    })

    it('is charged when the tool actually changes', () => {
      const lines = toBaselineLines(RESPONSE, settings({ toolChangeSeconds: 8 }))
      expect(find(lines, 'action:0:2')?.durationSeconds).toBe(28)
    })

    it('leaves the setup agreeing with the actions under it', () => {
      const lines = toBaselineLines(RESPONSE, settings({ toolChangeSeconds: 8 }))
      // 108 + 50 + 28. A setup that disagreed with its own children would bill one of them twice.
      expect(find(lines, 'setup:0')?.durationSeconds).toBe(186)
    })
  })

  describe('NRE', () => {
    it('is omitted at zero rather than shown as a nil line', () => {
      expect(find(toBaselineLines(RESPONSE, settings()), 'other:nre')).toBeUndefined()
    })

    it('charges NRE once as other:nre, scope quote', () => {
      const line = find(toBaselineLines(RESPONSE, settings({ nre: 25 }), 40), 'other:nre')
      expect(line).toMatchObject({
        name: 'NRE',
        unitPrice: 25,
        quantity: 1,
        valueMode: 'price',
        totalScope: 'quote',
        parentSourceKey: 'group:other',
      })
    })
  })

  describe('material', () => {
    /** A 100 mm cube: 1000 cm³, so the arithmetic is readable. */
    const SIZE = { length: 100, width: 100, height: 100 }
    /** 6061 aluminium at 2700 kg/m³. A 100 mm cube of it weighs 2.7 kg. */
    const ALUMINIUM = { materialPricePerKg: 10, materialDensity: 2700 }

    it('is omitted when the profile prices no material', () => {
      expect(find(toBaselineLines(RESPONSE, settings()), 'material:stock')).toBeUndefined()
    })

    it('weighs the stock rather than counting the parts', () => {
      const line = find(
        toBaselineLines(
          RESPONSE,
          settings({ ...ALUMINIUM, materialName: 'Aluminum 7075' }),
          12,
          SIZE,
        ),
        'material:stock',
      )
      // Kilograms at a price per kilogram: the block the part is cut from, times the run.
      // Quote-scoped, so extending the totals does not square it.
      expect(line).toMatchObject({
        name: 'Aluminum 7075',
        // The block it was weighed from travels beside the name (raw mm; the table formats it).
        metadata: { stockSize: { length: 100, width: 100, height: 100 } },
        unitPrice: 10,
        quantity: 32.4,
        valueMode: 'weight',
        type: 'material',
        totalScope: 'quote',
        parentSourceKey: 'group:materials',
      })
    })

    it('follows the quantity input as it changes', () => {
      const at = (quantity: number) =>
        find(toBaselineLines(RESPONSE, settings(ALUMINIUM), quantity, SIZE), 'material:stock')
          ?.quantity
      expect([at(1), at(5), at(100)]).toEqual([2.7, 13.5, 270])
    })

    it('prices nothing until somebody says what the material weighs', () => {
      // A density of zero is nobody having said, and a stock line of zero kilograms invites the
      // question. Carrying a price with no weight behind it would answer it wrongly instead.
      const priced = settings({ materialPricePerKg: 10, materialDensity: 0 })
      expect(find(toBaselineLines(RESPONSE, priced, 1, SIZE), 'material:stock')).toBeUndefined()
    })

    it('weighs a part cut from a body of its file as a box that body’s shape’s size', () => {
      // A 100 x 50 x 20 mm body: 100 cm³, 0.27 kg of 6061 — not the part's own 100 mm cube, and
      // not a box the Engine reports, which stands for the policy kept beside the body.
      const planned = {
        ...RESPONSE,
        stock: {
          resolved: {
            shape: 'cylinder',
            origin: { x: 0, y: 0, z: 0 },
            axis: { x: 0, y: 0, z: 1 },
            diameter: 9,
            length: 9,
          },
        },
      } as unknown as typeof RESPONSE
      const body = bodyBlockOf({
        stock: { policy: { mode: 'body', bodyIndex: 3, shapeIndex: 1 } },
        stockBodySizeMm: { length: 100, width: 50, height: 20 },
      })
      const line = find(
        toBaselineLines(planned, settings(ALUMINIUM), 2, SIZE, body),
        'material:stock',
      )
      expect(line).toMatchObject({
        quantity: 0.54,
        metadata: { stockSize: { length: 100, width: 50, height: 20 } },
      })
      expect(line?.metadata).not.toHaveProperty('stockShape')
    })

    it('adds no material line for a stock body whose shape’s part is not measured yet', () => {
      const body = bodyBlockOf({
        stock: { policy: { mode: 'body', bodyIndex: 3, shapeIndex: 1 } },
        stockBodySizeMm: null,
      })
      expect(body).toEqual({ size: null })
      expect(
        find(toBaselineLines(RESPONSE, settings(ALUMINIUM), 1, SIZE, body), 'material:stock'),
      ).toBeUndefined()
      // No stock body: the part's own box, as ever.
      expect(bodyBlockOf({ stock: { policy: null }, stockBodySizeMm: null })).toBeNull()
      expect(bodyBlockOf({ stock: { policy: defaultStock() }, stockBodySizeMm: null })).toBeNull()
      expect(bodyBlockOf({})).toBeNull()
    })

    it('weighs the block the Engine says the job starts from', () => {
      // A 100 x 50 x 50 mm block — 250 cm³, 0.675 kg of 6061. The part's own box is deliberately
      // different: what is weighed is the stock, not the part cut from it.
      const planned = {
        ...RESPONSE,
        stock: {
          lower: { x: 0, y: 0, z: 0 },
          upper: { x: 100, y: 50, z: 50 },
          frame: {
            location: { x: 0, y: 0, z: 0 },
            axis: { x: 0, y: 0, z: 1 },
            refDirection: { x: 1, y: 0, z: 0 },
          },
        },
      }
      const line = find(toBaselineLines(planned, settings(ALUMINIUM), 1, SIZE), 'material:stock')

      expect(line).toMatchObject({
        quantity: 0.675,
        metadata: { stockSize: { length: 100, width: 50, height: 50 } },
      })
    })

    it('prices a box in the new stock envelope like a legacy cached box', () => {
      const resolved = {
        shape: 'box' as const,
        lower: { x: 0, y: 0, z: 0 },
        upper: { x: 100, y: 50, z: 50 },
        frame: {
          location: { x: 0, y: 0, z: 0 },
          axis: { x: 0, y: 0, z: 1 },
          refDirection: { x: 1, y: 0, z: 0 },
        },
      }
      const lines = (stock: PartEstimateResponse['stock']) =>
        toBaselineLines(
          { ...RESPONSE, ...(stock === undefined ? {} : { stock }) },
          settings(ALUMINIUM),
          5,
          SIZE,
        )
      expect(lines({ input: { mode: 'automaticFlatBar' }, resolved })).toEqual(lines(resolved))
    })

    it('weighs the resolved round stock by cylinder volume', () => {
      const planned: PartEstimateResponse = {
        ...RESPONSE,
        stock: {
          input: { mode: 'automaticRoundStock' },
          resolved: {
            shape: 'cylinder',
            origin: { x: 0, y: 0, z: 0 },
            axis: { x: 0, y: 0, z: 1 },
            diameter: 100,
            length: 50,
          },
        },
      }
      expect(
        find(toBaselineLines(planned, settings(ALUMINIUM), 5, SIZE), 'material:stock'),
      ).toMatchObject({
        quantity: 5.3,
        metadata: { stockSize: { length: 100, width: 100, height: 50 }, stockShape: 'cylinder' },
      })
    })

    it('falls back to measured dimensions when the new envelope has no geometry', () => {
      const planned = {
        ...RESPONSE,
        stock: { input: { mode: 'automaticFlatBar' }, resolved: null },
      }
      expect(
        find(toBaselineLines(planned, settings(ALUMINIUM), 1, SIZE), 'material:stock')?.quantity,
      ).toBe(2.7)
      expect(
        find(toBaselineLines(planned, settings(ALUMINIUM), 1, null), 'material:stock'),
      ).toBeUndefined()
    })

    it('falls back to the part’s own size for a plan made before stock was reported', () => {
      // Absent, not zero: an older plan carries no block, and the part's measured box is the only
      // thing left to weigh. It under-weighs the job by whatever allowance the stock had.
      const line = find(toBaselineLines(RESPONSE, settings(ALUMINIUM), 1, SIZE), 'material:stock')

      expect(line?.quantity).toBe(2.7)
    })

    it('weighs the resolved machining stock rather than the part’s measured size', () => {
      const set = { length: 200, width: 50, height: 50 }
      const planned = {
        ...RESPONSE,
        stock: {
          lower: { x: 0, y: 0, z: 0 },
          upper: { x: set.length, y: set.width, z: set.height },
          frame: {
            location: { x: 0, y: 0, z: 0 },
            axis: { x: 0, y: 0, z: 1 },
            refDirection: { x: 1, y: 0, z: 0 },
          },
        },
      }
      const line = find(toBaselineLines(planned, settings(ALUMINIUM), 1, SIZE), 'material:stock')

      expect(line).toMatchObject({ quantity: 1.35, metadata: { stockSize: set } })
    })

    it('prices nothing for a part whose size has not been measured', () => {
      expect(
        find(toBaselineLines(RESPONSE, settings(ALUMINIUM), 1, null), 'material:stock'),
      ).toBeUndefined()
    })

    it('falls back to a generic name when the profile has no material', () => {
      const line = find(
        toBaselineLines(RESPONSE, settings({ ...ALUMINIUM, materialName: null }), 1, SIZE),
        'material:stock',
      )
      expect(line?.name).toBe('Material')
    })
  })

  it('keeps the Materials group counted as material for the whole run', () => {
    const group = find(toBaselineLines(RESPONSE, settings()), 'group:materials')
    // Both matter: the type is what puts a rolled-up group under "Material Cost", and the scope
    // is what stops the run quantity being applied to its children twice.
    expect(group).toMatchObject({ type: 'material', totalScope: 'quote' })
  })

  it('prices setups and actions at the profile rate', () => {
    const lines = toBaselineLines(RESPONSE, settings({ ratePerHour: 210 }))
    expect(find(lines, 'setup:0')?.ratePerHour).toBe(210)
    expect(find(lines, 'action:0:0')?.ratePerHour).toBe(210)
  })

  it('charges the profile setup cost once per setup, over the whole quote', () => {
    const lines = toBaselineLines(RESPONSE, settings({ setupChargePerSetup: 300 }))
    expect(find(lines, 'setup-charge:0')).toMatchObject({
      unitPrice: 300,
      totalScope: 'quote',
    })
  })

  describe('tool', () => {
    /** RESPONSE with each action keyed to a tool, and the two tools stored once in the dictionary. */
    const WITH_TOOLS: PartEstimateResponse = {
      ...RESPONSE,
      tools: {
        'endmill-key': {
          name: 'endmill',
          key: 'endmill-key',
          kind: 'FlatEndmill',
          diameter: 6,
          fluteLength: 20,
        },
        'chamfer-key': {
          name: 'chamfer',
          key: 'chamfer-key',
          kind: 'ChamferMill',
          diameter: 10,
          fluteLength: 8,
        },
      },
      setups: [
        {
          idx: 0,
          actions: [
            {
              actionId: 'a',
              idx: 0,
              planCase: 'WholePartRoughing',
              toolName: 'endmill',
              toolKey: 'endmill-key',
              machiningTime: 100,
            },
            {
              actionId: 'b',
              idx: 1,
              planCase: 'FinishFacing',
              toolName: 'endmill',
              toolKey: 'endmill-key',
              machiningTime: 50,
            },
            {
              actionId: 'c',
              idx: 2,
              planCase: 'Chamfer2d',
              toolName: 'chamfer',
              toolKey: 'chamfer-key',
              machiningTime: 20,
            },
          ],
        },
      ],
    }

    it('resolves an action’s tool from the dictionary by its key', () => {
      const line = find(toBaselineLines(WITH_TOOLS, settings()), 'action:0:2')
      expect(line?.metadata?.tool).toMatchObject({
        kind: 'ChamferMill',
        diameter: 10,
        fluteLength: 8,
      })
    })

    it('shares the one stored spec across actions that repeat a tool', () => {
      const lines = toBaselineLines(WITH_TOOLS, settings())
      expect(find(lines, 'action:0:0')?.metadata?.tool).toBe(WITH_TOOLS.tools?.['endmill-key'])
      expect(find(lines, 'action:0:1')?.metadata?.tool).toBe(WITH_TOOLS.tools?.['endmill-key'])
    })

    it('resolves to null when the baseline predates tool capture', () => {
      // No `tools` dictionary and no `toolKey` on the actions — the panel degrades to name-only.
      expect(find(toBaselineLines(RESPONSE, settings()), 'action:0:0')?.metadata?.tool).toBeNull()
    })

    it('resolves to null when an action’s key is missing from the dictionary', () => {
      const orphaned: PartEstimateResponse = { ...WITH_TOOLS, tools: {} }
      expect(find(toBaselineLines(orphaned, settings()), 'action:0:0')?.metadata?.tool).toBeNull()
    })
  })

  describe('operation metadata', () => {
    it('numbers the setup and operation 1-based for the panel heading', () => {
      const lines = toBaselineLines(RESPONSE, settings())
      expect(find(lines, 'action:0:0')?.metadata).toMatchObject({
        setupNumber: 1,
        operationNumber: 1,
      })
      expect(find(lines, 'action:0:2')?.metadata).toMatchObject({
        setupNumber: 1,
        operationNumber: 3,
      })
    })

    it('marks a tool change on the first action and when the tool differs', () => {
      const lines = toBaselineLines(RESPONSE, settings())
      expect(find(lines, 'action:0:0')?.metadata?.toolChange).toBe(true) // first of the setup
      expect(find(lines, 'action:0:1')?.metadata?.toolChange).toBe(false) // same tool as before
      expect(find(lines, 'action:0:2')?.metadata?.toolChange).toBe(true) // tool changed
    })

    it('carries the action’s feed/speed and raw machining time', () => {
      const withFeeds: PartEstimateResponse = {
        ...RESPONSE,
        setups: [
          {
            idx: 0,
            actions: [
              {
                actionId: 'a',
                idx: 0,
                planCase: 'FinishFacing',
                toolName: 'em',
                machiningTime: 4,
                feedSpeed: { spindleSpeed: 1910, cuttingFeedRate: 4850 },
              },
            ],
          },
        ],
      }
      const line = find(toBaselineLines(withFeeds, settings()), 'action:0:0')
      expect(line?.metadata?.feedSpeed).toEqual({ spindleSpeed: 1910, cuttingFeedRate: 4850 })
      expect(line?.metadata?.machiningTime).toBe(4)
    })

    it('resolves feedSpeed to null on a baseline without one', () => {
      const line = find(toBaselineLines(RESPONSE, settings()), 'action:0:0')
      expect(line?.metadata?.feedSpeed).toBeNull()
    })
  })
})

describe('numberTools', () => {
  it('numbers tools in the order they are first used, and keeps a reused tool’s number', () => {
    const numbers = numberTools([
      ...RESPONSE.setups,
      {
        idx: 1,
        actions: [
          { actionId: 'd', idx: 0, planCase: 'Chamfer2d', toolName: 'chamfer', machiningTime: 5 },
          { actionId: 'e', idx: 1, planCase: 'Drill', toolName: 'drill', machiningTime: 5 },
        ],
      },
    ])
    expect([...numbers]).toEqual([
      ['endmill', '@st-01'],
      ['chamfer', '@st-02'],
      ['drill', '@st-03'],
    ])
  })

  it('keys by the plan’s tool key where there is one, so two tools sharing a name stay apart', () => {
    const numbers = numberTools([
      {
        idx: 0,
        actions: [
          {
            actionId: 'a',
            idx: 0,
            planCase: 'Rough',
            toolName: 'em',
            toolKey: 'k1',
            machiningTime: 1,
          },
          {
            actionId: 'b',
            idx: 1,
            planCase: 'Finish',
            toolName: 'em',
            toolKey: 'k2',
            machiningTime: 1,
          },
        ],
      },
    ])
    expect(numbers.get('k1')).toBe('@st-01')
    expect(numbers.get('k2')).toBe('@st-02')
  })

  const action = (actionId: string, toolKey: string) => ({
    actionId,
    idx: 0,
    planCase: 'Rough',
    toolName: toolKey,
    toolKey,
    machiningTime: 1,
  })
  const tool = (
    key: string,
    from: { library?: ToolLibraryOf; assembly?: RotatingToolAssembly } = {},
  ): SyntheticTool => ({
    name: key,
    key,
    kind: 'FlatEndmill',
    diameter: 6,
    fluteLength: 20,
    ...from,
  })
  /** The labels of a plan of one setup using these tools in this order. */
  const labels = (order: Array<string>, tools: PartEstimateResponse['tools']) => [
    ...numberTools(
      [{ idx: 0, actions: order.map((key, i) => action(`a${i}`, key)) }],
      tools,
    ).values(),
  ]
  // A library tool stored before plans stated assemblies: no `assembly`.
  const shop = { library: { name: 'Shop tools', version: 2 } }
  /** The plan's assembly of a tool, numbered where `number` is. */
  const assembly = (number: number | null): RotatingToolAssembly => ({
    tool: { type: 'solid', kind: 'FlatEndmill', name: 'Shop', diameter: 6, fluteLength: 20 },
    holder: null,
    collet: null,
    stickout: 30,
    ...(number === null ? {} : { number }),
  })
  /** A library tool whose assembly carries this T number, or none where it is null. */
  const numbered = (number: number | null, name = 'Shop tools') => ({
    library: { name, version: 2 },
    assembly: assembly(number),
  })

  it('numbers every tool in one sequence, a library tool @lt and any other @st', () => {
    const numbers = numberTools(
      [{ idx: 0, actions: ['s1', 'l1', 's2', 'l2', 'l1'].map((key, i) => action(`a${i}`, key)) }],
      { s1: tool('s1'), l1: tool('l1', shop), s2: tool('s2'), l2: tool('l2', shop) },
    )
    expect([...numbers]).toEqual([
      ['s1', '@st-01'],
      ['l1', '@lt-02'],
      ['s2', '@st-03'],
      ['l2', '@lt-04'],
    ])
    // Tools stored before libraries were read say none: each is @st, as it was.
    const before = numberTools(
      [{ idx: 0, actions: ['s1', 'l1'].map((key, i) => action(`a${i}`, key)) }],
      { s1: tool('s1'), l1: tool('l1') },
    )
    expect([...before]).toEqual([
      ['s1', '@st-01'],
      ['l1', '@st-02'],
    ])
  })

  it('labels a library tool by its own number where no other library tool shares it', () => {
    expect(labels(['l1'], { l1: tool('l1', numbered(9)) })).toEqual(['T9'])
    expect(labels(['l1'], { l1: tool('l1', numbered(0)) })).toEqual(['T0'])
    expect(labels(['l1'], { l1: tool('l1', numbered(null)) })).toEqual(['@lt-01'])
    // A number that is no tool number reads as none.
    expect(labels(['l1'], { l1: tool('l1', numbered(-1)) })).toEqual(['@lt-01'])
    expect(labels(['l1'], { l1: tool('l1', numbered(2.5)) })).toEqual(['@lt-01'])
  })

  it('never labels a tool Toolpath made by a number, whatever its assembly says', () => {
    expect(
      labels(['s1', 'l1'], {
        s1: tool('s1', { assembly: assembly(9) }),
        l1: tool('l1', numbered(9)),
      }),
    ).toEqual(['@st-01', 'T9'])
  })

  it('reads a library tool stored with no assembly as before, a number stored on its library too', () => {
    // Stored for a while, before plans stated assemblies, with the number on the library marker.
    const stored = { library: { name: 'Shop tools', version: 2, number: 9 } as ToolLibraryOf }
    expect(labels(['l1', 's1'], { l1: tool('l1', stored), s1: tool('s1') })).toEqual([
      '@lt-01',
      '@st-02',
    ])
  })

  it('keeps every position in the sequence, a T-numbered tool holding its own', () => {
    expect(
      labels(['l9', 's1', 'lx', 'l12', 's1', 'l9'], {
        l9: tool('l9', numbered(9)),
        s1: tool('s1'),
        lx: tool('lx', shop),
        l12: tool('l12', numbered(12, 'Harvey')),
      }),
    ).toEqual(['T9', '@st-02', '@lt-03', 'T12'])
  })

  it('labels library tools sharing a number by position, in one library or across two', () => {
    expect(
      labels(['l1', 's1', 'l2'], {
        l1: tool('l1', numbered(4)),
        s1: tool('s1'),
        l2: tool('l2', numbered(4)),
      }),
    ).toEqual(['@lt-01', '@st-02', '@lt-03'])
    expect(
      labels(['l1', 'l2', 'l3'], {
        l1: tool('l1', numbered(4)),
        l2: tool('l2', numbered(4, 'Harvey')),
        l3: tool('l3', numbered(5, 'Harvey')),
      }),
    ).toEqual(['@lt-01', '@lt-02', 'T5'])
  })

  it('puts a T number on the line, in the label rows, the panel and the CSV share', () => {
    const lines = toBaselineLines(
      {
        ...RESPONSE,
        setups: [
          { idx: 0, actions: [{ ...action('a', 'l9'), toolName: '1/4" 3FL Square Endmill' }] },
        ],
        tools: { l9: { ...tool('l9', numbered(9)), name: '1/4" 3FL Square Endmill' } },
      },
      settings(),
    )
    const line = find(lines, 'action:0:0')
    expect(line?.metadata?.toolNumber).toBe('T9')
    expect(toolLabel(line?.metadata, 'mm')).toBe('T9 · 1/4" 3FL Square Endmill')
  })

  it('puts each action’s tool number on its line', () => {
    const lines = toBaselineLines(RESPONSE, settings())
    expect(find(lines, 'action:0:2')?.metadata?.toolNumber).toBe('@st-02')
  })
})

describe('planCaseOf', () => {
  it('reads the planCase, or the intent the API now sends in its place, or says Operation', () => {
    expect(planCaseOf({ planCase: 'WholePartRoughing', intent: 'Rough' })).toBe('WholePartRoughing')
    expect(planCaseOf({ intent: 'Rough' })).toBe('Rough')
    expect(planCaseOf({})).toBe('Operation')
  })
})

describe('an estimate from an API that sends intent in place of planCase', () => {
  it('builds, naming each operation by its intent', () => {
    const response = {
      partId: 'p',
      planId: 'plan',
      setups: [
        {
          idx: 0,
          actions: [
            { actionId: 'a', idx: 0, intent: 'Rough', toolName: 'FaceSynth', machiningTime: 12 },
          ],
        },
      ],
    } as unknown as PartEstimateResponse
    const lines = toBaselineLines(response, DEFAULT_SETTINGS)
    expect(lines.find((line) => line.type === 'action')?.name).toBe('Rough')
  })
})

describe('toBaselineLines, with the plan’s holds', () => {
  // A 3+2 setup Toolpath cut as two setups, and a second setup of its own.
  const held: PartEstimateResponse = {
    partId: 'part',
    planId: 'plan',
    setups: [
      { idx: 0, actions: [{ actionId: 'a', idx: 0, toolName: 'em', machiningTime: 60 }] },
      { idx: 1, actions: [{ actionId: 'b', idx: 0, toolName: 'em', machiningTime: 30 }] },
      { idx: 2, actions: [{ actionId: 'c', idx: 0, toolName: 'drill', machiningTime: 10 }] },
    ],
    holds: [
      { key: 'top', name: 'Top', setupIdxs: [0, 1] },
      { key: 'bottom', name: 'Bottom', setupIdxs: [2] },
    ],
  }

  it('charges an indexed setup once, however many tilts Toolpath cut it as', () => {
    const lines = toBaselineLines(held, settings({ setupChargePerSetup: 100 }))
    const charges = lines.filter((line) => line.parentSourceKey === 'group:setup-charges')
    expect(charges.map((line) => [line.sourceKey, line.name, line.metadata?.standsFor])).toEqual([
      ['setup-charge:0', 'Top', 'hold:0'],
      ['setup-charge:2', 'Bottom', 'setup:2'],
    ])
  })

  it('keeps every action, its setups grouped under the hold', () => {
    const lines = toBaselineLines(held, settings())
    expect(find(lines, 'hold:0')).toMatchObject({ name: 'Top', parentSourceKey: 'group:machining' })
    expect(find(lines, 'setup:1')).toMatchObject({
      name: 'Orientation 2',
      parentSourceKey: 'hold:0',
    })
    expect(find(lines, 'setup:2')).toMatchObject({
      name: 'Bottom',
      parentSourceKey: 'group:machining',
    })
    expect(lines.filter((line) => line.type === 'action')).toHaveLength(3)
  })

  it('charges no tool change where the part is only turned and the tool stays', () => {
    const lines = toBaselineLines(held, settings({ toolChangeSeconds: 8 }))
    expect(find(lines, 'action:1:0')?.durationSeconds).toBe(30)
    expect(find(lines, 'action:2:0')?.durationSeconds).toBe(18)
  })

  it('takes each setup’s tool changes at its own machine’s time, the part’s where none is known', () => {
    const changes = (holds: NonNullable<PartEstimateResponse['holds']>) => {
      const response: PartEstimateResponse = {
        ...held,
        setups: held.setups.map((setup) =>
          setup.idx === 2
            ? {
                ...setup,
                actions: [
                  ...setup.actions,
                  { actionId: 'd', idx: 1, toolName: 'tap', machiningTime: 10 },
                ],
              }
            : setup,
        ),
        holds,
      }
      const lines = toBaselineLines(
        response,
        settings({ toolChangeSeconds: 5, toolChangeSecondsByMachine: { still: 0, slow: 8 } }),
      )
      return ['action:0:0', 'action:2:0', 'action:2:1'].map(
        (key) => find(lines, key)?.durationSeconds,
      )
    }
    const [top, bottom] = held.holds!
    expect(
      changes([
        { ...top!, machineProfileId: 'still' },
        { ...bottom!, machineProfileId: 'slow' },
      ]),
    ).toEqual([60, 18, 18])
    // A baseline from before its holds named a machine, and a machine deleted since.
    expect(changes([top!, bottom!])).toEqual([65, 15, 15])
    expect(changes([top!, { ...bottom!, machineProfileId: 'gone' }])).toEqual([65, 15, 15])
  })

  it('charges nothing for a hold of no setups, and orders every row by a number', () => {
    const empty: PartEstimateResponse = {
      ...held,
      holds: [...held.holds!, { key: 'none', name: 'Nothing held', setupIdxs: [] }],
    }
    const charged = settings({ setupChargePerSetup: 100 })
    const lines = toBaselineLines(empty, charged)

    const charges = lines.filter((line) => line.parentSourceKey === 'group:setup-charges')
    expect(charges.map((line) => line.sourceKey)).toEqual(['setup-charge:0', 'setup-charge:2'])
    expect(lines.filter((line) => !Number.isFinite(line.sortOrder))).toEqual([])
    expect(resolveEstimate(lines, EMPTY_ESTIMATE_STATE, charged).totals.setup).toBe(200)
  })
})

describe('an estimate without a plan', () => {
  it('tells the plan’s lines from the person’s', () => {
    for (const key of [
      'group:machining',
      'group:setup-charges',
      'setup:0',
      'hold:1',
      'action:0:2',
      'setup-charge:0',
    ]) {
      expect(isPlanLineKey(key)).toBe(true)
    }
    for (const key of ['group:materials', 'group:other', 'material:stock', 'other:nre']) {
      expect(isPlanLineKey(key)).toBe(false)
    }
  })

  it('starts blank as the four groups, machining priced by the time typed into it', () => {
    const blank = blankBaseline('engine-1', 'plan-1')
    expect(isWithoutPlan(blank)).toBe(true)
    const lines = toBaselineLines(blank, settings({ ratePerHour: 120 }))
    expect(
      lines.filter((line) => line.sourceKey.startsWith('group:')).map((l) => l.sourceKey),
    ).toEqual(['group:machining', 'group:materials', 'group:setup-charges', 'group:other'])
    const { totals } = resolveEstimate(
      lines,
      { ...EMPTY_ESTIMATE_STATE, patches: { 'group:machining': { durationSeconds: 1800 } } },
      settings({ ratePerHour: 120 }),
    )
    expect(totals.machining).toBe(60)
  })
})

describe('estimateResponseOf', () => {
  it('reads a stored baseline with its setups as the response it was saved from', () => {
    expect(estimateResponseOf(RESPONSE)).toBe(RESPONSE)
    const blank = blankBaseline('part', 'plan')
    expect(estimateResponseOf(blank)).toBe(blank)
  })

  it.each([
    ['nothing stored', null],
    ['a baseline that is no object', 'baseline'],
    ['a list', [RESPONSE]],
    ['setups that are no list', { ...RESPONSE, setups: {} }],
  ])('reads %s as no baseline, not as one to price', (_, stored) => {
    expect(estimateResponseOf(stored)).toBeNull()
  })

  it('reads an old baseline stored without setups as stating none, as the server prices it', () => {
    expect(estimateResponseOf({ partId: 'part', planId: 'plan' })).toEqual({
      partId: 'part',
      planId: 'plan',
      setups: [],
    })
  })
})
