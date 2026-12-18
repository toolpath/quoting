import type { DraftSetup } from '@toolpath/plan'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { quotingPlan } from './intent-session'
import type { Intent, PlanDraft } from './plan-draft'
import {
  clearPlanEdits,
  readPlanEdits,
  restorePlanEdits,
  writePlanEdits,
} from './plan-edits-storage'

/** A `localStorage` stand-in — these tests run in Node, which has none. */
const fakeStorage = (): Storage => {
  const entries = new Map<string, string>()
  return {
    get length() {
      return entries.size
    },
    clear: () => entries.clear(),
    getItem: (key) => entries.get(key) ?? null,
    key: (index) => [...entries.keys()][index] ?? null,
    removeItem: (key) => void entries.delete(key),
    setItem: (key, value) => void entries.set(key, value),
  }
}

const inputs = {
  materialId: 'steel',
  machineProfileId: 'mill',
  toolCrib: [{ kind: 'implicit' as const, id: 'lib' }],
  stock: { policy: null, profileId: null },
  dfmRuleSetIds: [] as Array<string>,
  processId: null as string | null,
}
const intent: Intent = {
  setups: [],
  mayAddSetups: true,
  done: [3],
  doneKernel: 'k1',
  threads: [],
  inputs,
  holeSplits: [],
}
const up = { x: 0, y: 0, z: 1 }
/** A 3+2 setup of two features, one cut at a tilt. */
const setups: Array<DraftSetup> = [
  {
    id: 's',
    name: 'Top',
    machineProfileId: 'dmu',
    toolCrib: [{ kind: 'implicit', id: 'lib' }],
    workholding: 'syntheticVise',
    process: '3+2',
    direction: up,
    features: [{ tag: '2a' }, { tag: '3b', direction: { x: 0, y: 1, z: 0 } }],
    frames: [up, { x: 0, y: 1, z: 0 }],
  },
]
/** The plan as saved at `version`, its inputs as applied. */
const at = (version: number) => ({
  version,
  inputs: { ...inputs, materialId: 'aluminium' },
  holeSplits: [{ regions: [9], preparationId: 'prep-1', from: null }],
})

beforeEach(() => {
  vi.stubGlobal('localStorage', fakeStorage())
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('plan edits kept for a reload', () => {
  it('round-trips setups and their features’ directions, and whether Toolpath may add setups', () => {
    const held: Intent = { ...intent, setups, mayAddSetups: false }
    writePlanEdits('p1', { version: 2, intent: held })
    expect(restorePlanEdits('p1', at(2))).toEqual(held)
  })

  it('round-trips the edits under the part, and clears them', () => {
    expect(readPlanEdits('p1')).toBeNull()
    writePlanEdits('p1', { version: 2, intent })
    expect(readPlanEdits('p1')).toEqual({ version: 2, intent })
    expect(readPlanEdits('p2')).toBeNull()
    clearPlanEdits('p1')
    expect(readPlanEdits('p1')).toBeNull()
  })

  it('restores them onto the version they were made on, and lets them go on another', () => {
    writePlanEdits('p1', { version: 2, intent })
    expect(restorePlanEdits('p1', at(2))).toEqual(intent)
    // Still kept: a restore is not a take.
    expect(restorePlanEdits('p1', at(2))).toEqual(intent)
    expect(restorePlanEdits('p1', at(3))).toBeNull()
    expect(readPlanEdits('p1')).toBeNull()
  })

  it('restores edits without hole splits or threads with those as saved', () => {
    const { holeSplits: _splits, threads: _threads, ...before } = intent
    writePlanEdits('p1', { version: 2, intent: before })
    expect(restorePlanEdits('p1', { ...at(2), threads: [] })).toEqual({
      ...intent,
      holeSplits: at(2).holeSplits,
    })
  })

  it('restores edits whose inputs can’t be read with the inputs as saved', () => {
    const { inputs: _inputs, ...constraints } = intent
    for (const malformed of [
      undefined,
      'steel',
      { ...inputs, materialId: 3 },
      { ...inputs, toolCrib: ['lib'] },
      { ...inputs, stock: { policy: 'box', profileId: null } },
      { ...inputs, stock: null },
      { ...inputs, dfmRuleSetIds: 'deep' },
      { ...inputs, dfmRuleSetIds: [3] },
      { ...inputs, processId: 3 },
    ]) {
      localStorage.setItem(
        'toolpath.planEdits.p1',
        JSON.stringify({ format: 4, version: 2, intent: { ...constraints, inputs: malformed } }),
      )
      expect(restorePlanEdits('p1', at(2))).toEqual({ ...constraints, inputs: at(2).inputs })
    }
  })

  it('reads a kept crib longer than sixteen back as long, so it still reads as unchanged', () => {
    const toolCrib = [
      { kind: 'explicit' as const, id: 'fusion@v2' },
      ...Array.from({ length: 17 }, (_, index) => ({
        kind: 'implicit' as const,
        id: `lib-${index}`,
      })),
    ]
    writePlanEdits('p1', { version: 2, intent: { ...intent, inputs: { ...inputs, toolCrib } } })
    expect(readPlanEdits('p1')?.intent.inputs?.toolCrib).toEqual(toolCrib)
  })

  it('reads a kept crib with uploaded libraries first, whatever order it was kept in', () => {
    const toolCrib = [
      { kind: 'implicit' as const, id: 'lib' },
      { kind: 'explicit' as const, id: 'fusion' },
    ]
    writePlanEdits('p1', { version: 2, intent: { ...intent, inputs: { ...inputs, toolCrib } } })
    expect(readPlanEdits('p1')?.intent.inputs?.toolCrib).toEqual([
      { kind: 'explicit', id: 'fusion' },
      { kind: 'implicit', id: 'lib' },
    ])
  })

  describe('edits kept in an older shape', () => {
    /** Folders as kept before jobs: a setup holding a group, with no `format`. */
    const asFolders = {
      version: 2,
      intent: {
        ...intent,
        setups: [
          {
            id: 's',
            name: 'Top',
            direction: up,
            features: [],
            groups: [{ id: 'g', name: 'Folder 1', features: ['2a'], groups: [] }],
          },
        ],
        additionalDirections: null,
      },
    }
    /** Jobs as kept before setups held their machines: format 2, setups under each job. */
    const asJobs = {
      format: 2,
      version: 2,
      intent: {
        ...intent,
        setups: undefined,
        mayAddSetups: undefined,
        jobs: [{ id: 'j', name: 'Job 1', machineProfileId: 'dmu', toolCrib: [], setups }],
      },
    }

    /** Setups holding frames, as format 3 kept them. */
    const asFrames = {
      format: 3,
      version: 2,
      intent: {
        ...intent,
        setups: [
          {
            ...setups[0]!,
            features: undefined,
            frames: [{ id: 'f', name: 'Frame 1', direction: up, features: ['2a'] }],
          },
        ],
      },
    }

    it('lets them go, without throwing, and the plan as saved stands', () => {
      for (const old of [asFolders, asJobs, asFrames]) {
        localStorage.setItem('toolpath.planEdits.p1', JSON.stringify(old))
        expect(readPlanEdits('p1')).toBeNull()
        expect(restorePlanEdits('p1', at(2))).toBeNull()
        // Let go for good: nothing is held for an Apply.
        expect(localStorage.getItem('toolpath.planEdits.p1')).toBeNull()
      }
    })

    it('lets go of an older record even where it happens to hold setups as they are now', () => {
      for (const format of [3, 2, 1]) {
        localStorage.setItem(
          'toolpath.planEdits.p1',
          JSON.stringify({ format, version: 2, intent: { ...intent, setups } }),
        )
        expect(readPlanEdits('p1')).toBeNull()
      }
    })

    it('reads as no edits on the plan as saved', () => {
      localStorage.setItem('toolpath.planEdits.p1', JSON.stringify(asJobs))
      const saved: PlanDraft = {
        ...intent,
        setups,
        kernelVersion: 'k1',
        editedAt: null,
        version: 2,
        changed: false,
      }
      const session = quotingPlan.start(saved, restorePlanEdits('p1', saved))
      expect(quotingPlan.hasEdits(session)).toBe(false)
    })
  })

  it('lets go of kept edits with no list of setups', () => {
    localStorage.setItem(
      'toolpath.planEdits.p1',
      JSON.stringify({ format: 4, version: 2, intent: { ...intent, setups: 'none' } }),
    )
    expect(readPlanEdits('p1')).toBeNull()
    expect(localStorage.getItem('toolpath.planEdits.p1')).toBeNull()
  })

  it('lets go of kept edits whose setups the server would refuse', () => {
    localStorage.setItem(
      'toolpath.planEdits.p1',
      JSON.stringify({ format: 4, version: 2, intent: { ...intent, setups: [{}] } }),
    )
    expect(readPlanEdits('p1')).toBeNull()
    expect(localStorage.getItem('toolpath.planEdits.p1')).toBeNull()
  })

  it('reads nothing it cannot understand', () => {
    localStorage.setItem('toolpath.planEdits.p1', '{not json')
    expect(readPlanEdits('p1')).toBeNull()
    localStorage.setItem(
      'toolpath.planEdits.p1',
      JSON.stringify({ format: 4, version: '2', intent }),
    )
    expect(readPlanEdits('p1')).toBeNull()
    localStorage.setItem(
      'toolpath.planEdits.p1',
      JSON.stringify({ format: 4, version: 2, intent: {} }),
    )
    expect(readPlanEdits('p1')).toBeNull()
  })

  it('keeps and reads nothing, rather than throwing, where storage is blocked', () => {
    vi.stubGlobal('localStorage', undefined)
    expect(() => writePlanEdits('p1', { version: 1, intent })).not.toThrow()
    expect(readPlanEdits('p1')).toBeNull()
    expect(restorePlanEdits('p1', at(1))).toBeNull()
    expect(() => clearPlanEdits('p1')).not.toThrow()
  })
})
