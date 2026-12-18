import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { UnitsProvider } from '../../common/units-context'
import { createPlaybackClock } from '../../viewer/playback'
import type { Playback } from '../../viewer/use-playback'
import type { DfmEntry } from '../dfm/dfm-explain'
import type { ProgramCatalog, ProgramOperation, ProgramTarget } from './catalog'
import { ProgramView } from './program-view'
import type { ProgramReads } from './use-program-reads'

vi.mock('../operation-details-panel', () => ({
  OperationDetailsPanel: ({ dfm }: { dfm: React.ReactNode }) => <div>{dfm}</div>,
}))
vi.mock('../dfm/dfm-explain', () => ({
  rowReasons: (entries: Array<DfmEntry>) =>
    entries.length > 0 ? [{ color: 'red', text: 'This hole is too deep for its tool.' }] : [],
}))

afterEach(cleanup)

const line = (sourceKey: string, durationSeconds: number, patch: object = {}) => ({
  sourceKey,
  name: sourceKey,
  enabled: true,
  durationSeconds,
  patch,
  metadata: { setupNumber: 1, operationNumber: 1 },
})

const operation = {
  sourceKey: 'action:0:0',
  folder: 'setup:0',
  toolKey: 't',
  seconds: 60,
  total: 60,
  tags: [],
  toolChange: false,
  line: line('action:0:0', 60),
} as unknown as ProgramOperation

const shown = ({
  setupPatch = {},
  current = false,
  arriveAt = null as ProgramTarget | null,
} = {}) => {
  const changeDuration = vi.fn()
  const catalog = {
    operations: [operation],
    tools: new Map(),
    byFolder: new Map([
      [
        'setup:0',
        {
          key: 'setup:0',
          name: 'Folder 1',
          operations: [operation],
          seconds: 60,
          line: line('setup:0', 600, setupPatch),
        },
      ],
    ]),
    machining: line('group:machining', 600),
    cycleSeconds: 60,
  } as unknown as ProgramCatalog
  const playback = {
    clock: createPlaybackClock(),
    speed: 1,
    open: false,
  } as unknown as Playback
  render(
    <UnitsProvider>
      <ProgramView
        title="Part"
        dimensions={null}
        actions={null}
        messages={[]}
        viewer={() => null}
        back={() => undefined}
        catalog={catalog}
        focus={null}
        members={new Set()}
        current={current ? operation : undefined}
        reads={
          { details: null, ignored: [], featureOf: () => undefined } as unknown as ProgramReads
        }
        entries={new Map([['action:0:0', [{} as DfmEntry]]])}
        leftOut={<p>Two faces left uncut</p>}
        currency="USD"
        price={0}
        each={0}
        pieces={1}
        charged={new Map()}
        readOnly={false}
        saving={false}
        playback={playback}
        removal={false}
        removalStatus={null}
        colorOf={() => '#2563eb'}
        startTab="operations"
        arriveAt={arriveAt}
        pickFocus={() => undefined}
        pick={() => undefined}
        close={() => undefined}
        whole={() => undefined}
        clearFocus={() => undefined}
        escape={() => undefined}
        changeRemoval={() => undefined}
        changeDuration={changeDuration}
        charge={() => undefined}
        reveal={() => undefined}
        emptyReason={null}
      />
    </UnitsProvider>,
  )
  return { changeDuration }
}

describe('View program', () => {
  it('names its views as the plan pages do', () => {
    shown({ arriveAt: null })
    const views = within(screen.getByRole('group', { name: 'Part paint' }))
      .getAllByRole('button')
      .map((button) => button.textContent)
    expect(views).toEqual(['Selected', 'Directions', 'Rules', 'Not Machined'])
  })

  it('gives the keyboard to the setup its link was about', () => {
    shown({ arriveAt: { kind: 'folder', key: 'setup:0' } })
    expect(document.activeElement?.getAttribute('data-program-folder')).toBe('setup:0')
  })

  it('leaves the keyboard alone where the link was about the whole program', () => {
    shown()
    expect(document.activeElement).toBe(document.body)
  })

  it('takes a typed time for a whole setup', () => {
    const { changeDuration } = shown()
    const input = screen.getByRole('textbox', { name: 'Duration for Folder 1' })
    fireEvent.focus(input)
    fireEvent.change(input, { target: { value: '45m' } })
    fireEvent.blur(input)
    expect(changeDuration).toHaveBeenCalledWith('setup:0', 2700)
    expect(screen.queryByRole('img', { name: 'Folder 1 time edited' })).toBeNull()
  })

  it('marks a setup whose time was typed over', () => {
    shown({ setupPatch: { durationSeconds: 600 } })
    expect(screen.getByRole('img', { name: 'Folder 1 time edited' })).toBeTruthy()
  })

  it('opens what is not machined in a panel of its own, beside the part', () => {
    shown()
    expect(screen.queryByText('Two faces left uncut')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /Not machined by Toolpath/ }))
    const panel = screen.getByRole('region', { name: 'Not machined by Toolpath' })
    expect(within(panel).getByText('Two faces left uncut')).toBeTruthy()
    fireEvent.click(within(panel).getByRole('button', { name: 'Close not machined' }))
    expect(screen.queryByText('Two faces left uncut')).toBeNull()
  })

  it('writes out why the selected operation is flagged', () => {
    shown({ current: true })
    expect(screen.getByText('This hole is too deep for its tool.')).toBeTruthy()
  })
})
