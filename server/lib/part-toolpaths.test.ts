import { describe, expect, it } from 'vitest'
import { toolpathKey } from './part-toolpaths'

describe('toolpathKey', () => {
  it('isolates recalculations of the same plan/action and retains encoded action identities', () => {
    const run = { planId: 'plan', jobId: 'job-a' }
    const key = toolpathKey('workspace1', 'part1', 'a/b', run)
    expect(key).toBe(
      'orgs/workspace1/parts/part1/plans/plan/runs/job-a/actions/a%2Fb/toolpath.json',
    )
    expect(key).not.toBe(toolpathKey('workspace1', 'part1', 'a_b', run))
    expect(key).not.toBe(toolpathKey('workspace1', 'part1', 'a/b', { ...run, jobId: 'job-b' }))
    expect(key).not.toBe(toolpathKey('workspace2', 'part1', 'a/b', run))
  })
  it('neutralises path separators so a crafted action id cannot escape the prefix', () => {
    const key = toolpathKey('workspace1', 'part1', '../../../etc/passwd', {
      planId: 'plan',
      jobId: 'run',
    })
    const folder = 'orgs/workspace1/parts/part1/plans/plan/runs/run/actions/'
    expect(key.startsWith(folder)).toBe(true)
    // Whatever the id became, it is a single filename — no separator to climb out on.
    expect(key.slice(folder.length, -'/toolpath.json'.length)).not.toContain('/')
  })
})
