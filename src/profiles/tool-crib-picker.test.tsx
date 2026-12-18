import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { implicitLibraryIds, type ToolCrib } from '@toolpath/quoting/inputs'
import { ToolCribPicker } from './tool-crib-picker'
import { crib, explicit, fusionLibrary, library, loaded } from './test-support'
import { defaultLibrarySettings } from '../common/implicit-tool-libraries'
import '../../test/helpers/ui-matchers'

const LIBRARIES = loaded([library('Default tools', ['N'], true), library('Steel Only', ['P'])])
/** Shop mills is at v3; Old catalog was deleted. */
const UPLOADED = loaded([
  fusionLibrary('Shop mills', 63, { latest: 3 }),
  fusionLibrary('Harvey', 11412),
  fusionLibrary('Old catalog', 5, { deleted: true }),
])

/** The workspace's two libraries and fifteen more, and a crib of the fifteen. */
const FIFTEEN = loaded([
  ...LIBRARIES.profiles,
  ...Array.from({ length: 15 }, (_, index) => library(`l${index}`, [])),
])
const FIFTEEN_CRIB = crib(...Array.from({ length: 15 }, (_, index) => `l${index}`))

/** The picker as a dialog holds it: whatever it hands back is what it is drawn with next. */
const Held = ({
  start,
  onChange,
  libraries = LIBRARIES,
  uploaded = UPLOADED,
}: {
  start: ToolCrib
  onChange: (next: ToolCrib) => void
  libraries?: typeof LIBRARIES
  uploaded?: typeof UPLOADED
}) => {
  const [held, setHeld] = useState(start)
  return (
    <ToolCribPicker
      crib={held}
      libraries={libraries}
      explicitLibraries={uploaded}
      materialFamily="P"
      disabled={false}
      onChange={(next) => {
        setHeld(next)
        onChange(next)
      }}
    />
  )
}

describe('ToolCribPicker', () => {
  it('says the libraries failed to load as a note, in gray words, with Retry (D-74)', async () => {
    const reload = vi.fn()
    render(
      <ToolCribPicker
        crib={crib('Default tools')}
        libraries={{ ...LIBRARIES, error: 'Could not load tool libraries', reload }}
        explicitLibraries={UPLOADED}
        materialFamily="P"
        disabled={false}
        onChange={vi.fn()}
      />,
    )
    const said = screen.getByText('Could not load tool libraries').closest('[data-note]')
    expect(said?.getAttribute('data-note')).toBe('failed')
    expect(said?.className).not.toContain('text-danger')
    await userEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(reload).toHaveBeenCalledOnce()
  })

  it('lets the last library go, and does not put one back', async () => {
    const onChange = vi.fn()
    render(<Held start={crib('Steel Only')} onChange={onChange} />)

    await userEvent.click(screen.getByRole('button', { name: 'Remove Steel Only' }))

    expect(onChange).toHaveBeenCalledExactlyOnceWith([])
    // An attention note, its words gray: no warning-coloured text.
    const said = screen.getByText(/No tool library/).closest('[data-note]')
    expect(said?.getAttribute('data-note')).toBe('attention')
    expect(said?.innerHTML).not.toMatch(/text-warning/)
    expect(screen.queryByRole('button', { name: /^Remove/ })).toBeNull()
  })

  it('reorders the crib', async () => {
    const onChange = vi.fn<(next: ToolCrib) => void>()
    render(<Held start={crib('Default tools', 'Steel Only')} onChange={onChange} />)

    await userEvent.click(screen.getByRole('button', { name: 'Move Steel Only up' }))

    expect(implicitLibraryIds(onChange.mock.lastCall![0])).toEqual(['Steel Only', 'Default tools'])
  })

  it('offers a library meant for another material, and says whom it is for', async () => {
    const onChange = vi.fn()
    render(<Held start={[]} onChange={onChange} />)

    await userEvent.click(screen.getByRole('combobox'))
    const offered = await screen.findAllByRole('option')
    expect(offered.map((option) => option.textContent)).toEqual([
      'Shop millsFusion',
      'HarveyFusion',
      'Steel Only',
      'Default toolsMeant for Aluminium & non-ferrous (N)',
    ])
    expect(
      screen
        .getByText(/^Meant for/)
        .closest('[data-note]')
        ?.getAttribute('data-note'),
    ).toBe('attention')

    await userEvent.click(offered[3]!)
    expect(onChange).toHaveBeenCalledExactlyOnceWith(crib('Default tools'))
  })

  it('lists uploaded libraries first, numbered on through the implicit ones, at their versions', async () => {
    render(
      <Held
        start={[explicit('Shop mills', 2), explicit('Harvey'), ...crib('Steel Only')]}
        onChange={vi.fn()}
      />,
    )

    const uploaded = within(screen.getByRole('list', { name: 'Uploaded tool libraries' }))
    const implicit = within(screen.getByRole('list', { name: 'Implicit tool libraries' }))
    expect(uploaded.getAllByRole('listitem').map((item) => item.textContent)).toEqual([
      '1Shop millsFusionv2 · 63 toolsUpdate to v3',
      '2HarveyFusionv1 · 11,412 tools',
    ])
    expect(implicit.getAllByRole('listitem').map((item) => item.textContent.slice(0, 11))).toEqual([
      '3Steel Only',
    ])
    // Behind the uploads, the fallback library is tried last, and no family is filled in.
    expect(
      screen.getByText(
        'Default tools, the fallback library, is tried last, for tools these libraries lack.',
      ),
    ).toBeTruthy()
    expect(screen.queryByText(/kernel’s defaults/)).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'About library order' }))
    expect(await screen.findByText(/Uploaded libraries always come first\./)).toBeTruthy()
  })

  it('adds an uploaded library ahead of every implicit one', async () => {
    const onChange = vi.fn()
    render(<Held start={crib('Steel Only')} onChange={onChange} />)

    await userEvent.click(screen.getByRole('combobox'))
    await userEvent.click(await screen.findByRole('option', { name: /Harvey/ }))

    expect(onChange).toHaveBeenCalledExactlyOnceWith([explicit('Harvey'), ...crib('Steel Only')])
  })

  it('adds an uploaded library at its latest version, and offers none already in at any version', async () => {
    const onChange = vi.fn()
    render(<Held start={[explicit('Harvey'), ...crib('Steel Only')]} onChange={onChange} />)

    await userEvent.click(screen.getByRole('combobox'))
    const offered = await screen.findAllByRole('option')
    // Neither Harvey, already in, nor Old catalog, deleted.
    expect(offered.map((option) => option.textContent)).toEqual([
      'Shop millsFusion',
      'Default toolsMeant for Aluminium & non-ferrous (N)',
    ])
    await userEvent.click(offered[0]!)
    expect(onChange).toHaveBeenCalledExactlyOnceWith([
      explicit('Harvey'),
      explicit('Shop mills', 3),
      ...crib('Steel Only'),
    ])
  })

  it('updates an entry to its library’s latest version in its place, offered only where there is one', async () => {
    const onChange = vi.fn()
    render(
      <Held
        start={[explicit('Harvey'), explicit('Shop mills', 2), ...crib('Steel Only')]}
        onChange={onChange}
      />,
    )
    expect(screen.queryByRole('button', { name: /^Update Harvey/ })).toBeNull()

    await userEvent.click(screen.getByRole('button', { name: 'Update Shop mills to version 3' }))

    expect(onChange).toHaveBeenCalledExactlyOnceWith([
      explicit('Harvey'),
      explicit('Shop mills', 3),
      ...crib('Steel Only'),
    ])
    expect(screen.getByText('v3 · 63 tools')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /^Update/ })).toBeNull()
  })

  it('leaves a deleted library’s entry unlisted, but plans behind it as the server will', () => {
    render(<Held start={[explicit('Old catalog'), ...crib('Steel Only')]} onChange={vi.fn()} />)

    expect(screen.queryByRole('list', { name: 'Uploaded tool libraries' })).toBeNull()
    expect(screen.queryByText(/Old catalog/)).toBeNull()
    // One library listed: no order to explain.
    expect(screen.queryByRole('button', { name: 'About library order' })).toBeNull()
    // Its version is still sent with the plan, so the fallback is tried last behind it.
    expect(
      screen.getByText(
        'Default tools, the fallback library, is tried last, for tools these libraries lack.',
      ),
    ).toBeTruthy()
  })

  it('sends every edit without a deleted library’s entry: add, remove, move and update', async () => {
    const start = [
      explicit('Old catalog'),
      explicit('Shop mills', 2),
      ...crib('Steel Only', 'Default tools'),
    ]
    const edits: Array<[string, () => Promise<void>, ToolCrib]> = [
      [
        'add',
        async () => {
          await userEvent.click(screen.getByRole('combobox'))
          await userEvent.click(await screen.findByRole('option', { name: /Harvey/ }))
        },
        [explicit('Shop mills', 2), explicit('Harvey'), ...crib('Steel Only', 'Default tools')],
      ],
      [
        'remove',
        () => userEvent.click(screen.getByRole('button', { name: 'Remove Default tools' })),
        [explicit('Shop mills', 2), ...crib('Steel Only')],
      ],
      [
        'move',
        () => userEvent.click(screen.getByRole('button', { name: 'Move Default tools up' })),
        [explicit('Shop mills', 2), ...crib('Default tools', 'Steel Only')],
      ],
      [
        'update',
        () =>
          userEvent.click(screen.getByRole('button', { name: 'Update Shop mills to version 3' })),
        [explicit('Shop mills', 3), ...crib('Steel Only', 'Default tools')],
      ],
    ]
    for (const [, edit, sent] of edits) {
      const onChange = vi.fn()
      const { unmount } = render(<Held start={start} onChange={onChange} />)
      await edit()
      expect(onChange).toHaveBeenCalledExactlyOnceWith(sent)
      unmount()
    }
  })

  it('keeps every uploaded entry, a deleted library’s too, through implicit edits while the uploaded list failed', async () => {
    const failed = { ...UPLOADED, error: 'Could not load the tool libraries.' }
    const uploads = [explicit('Old catalog'), explicit('Shop mills', 2)]
    const edits: Array<[ToolCrib, () => Promise<void>, ToolCrib]> = [
      [
        [...uploads, ...crib('Steel Only')],
        async () => {
          await userEvent.click(screen.getByRole('combobox'))
          await userEvent.click(await screen.findByRole('option', { name: /^Default tools/ }))
        },
        [...uploads, ...crib('Steel Only', 'Default tools')],
      ],
      [
        [...uploads, ...crib('Steel Only', 'Default tools')],
        () => userEvent.click(screen.getByRole('button', { name: 'Remove Default tools' })),
        [...uploads, ...crib('Steel Only')],
      ],
      [
        [...uploads, ...crib('Steel Only', 'Default tools')],
        () => userEvent.click(screen.getByRole('button', { name: 'Move Default tools up' })),
        [...uploads, ...crib('Default tools', 'Steel Only')],
      ],
    ]
    for (const [start, edit, sent] of edits) {
      const onChange = vi.fn()
      const { unmount } = render(<Held start={start} onChange={onChange} uploaded={failed} />)
      await edit()
      expect(onChange).toHaveBeenCalledExactlyOnceWith(sent)
      unmount()
    }
  })

  it('keeps every implicit entry through a version update while the implicit list failed', async () => {
    const failed = { ...LIBRARIES, error: 'Could not load the tool libraries.' }
    const onChange = vi.fn()
    render(
      <Held
        start={[explicit('Shop mills', 2), ...crib('Steel Only', 'gone')]}
        onChange={onChange}
        libraries={failed}
      />,
    )
    await userEvent.click(screen.getByRole('button', { name: 'Update Shop mills to version 3' }))
    expect(onChange).toHaveBeenCalledExactlyOnceWith([
      explicit('Shop mills', 3),
      ...crib('Steel Only', 'gone'),
    ])
  })

  it('counts the crib full by what it sends while the uploaded list failed', () => {
    render(
      <Held
        start={[explicit('Old catalog'), ...FIFTEEN_CRIB]}
        onChange={vi.fn()}
        libraries={FIFTEEN}
        uploaded={{ ...UPLOADED, error: 'Could not load the tool libraries.' }}
      />,
    )
    // The deleted entry could not be judged, so it is sent: sixteen, and nothing more offered.
    expect(screen.queryByRole('combobox')).toBeNull()
  })

  it('still offers libraries where a deleted library’s entry holds the sixteenth place', () => {
    render(
      <Held
        start={[explicit('Old catalog'), ...FIFTEEN_CRIB]}
        onChange={vi.fn()}
        libraries={FIFTEEN}
      />,
    )
    expect(screen.getByRole('combobox')).toBeTruthy()
  })

  it('warns of no library only for a crib with none, not one of a deleted library alone', () => {
    const { unmount } = render(<Held start={[explicit('Old catalog')]} onChange={vi.fn()} />)
    expect(screen.queryByText(/No tool library/)).toBeNull()
    unmount()
    render(<Held start={[]} onChange={vi.fn()} />)
    expect(screen.getByText(/No tool library/)).toBeTruthy()
  })

  it('moves a library within its own list only: no implicit one above an uploaded one', async () => {
    const onChange = vi.fn()
    render(
      <Held
        start={[explicit('Shop mills'), explicit('Harvey'), ...crib('Steel Only', 'Default tools')]}
        onChange={onChange}
      />,
    )

    // The first implicit library cannot move up past the last uploaded one.
    expect(
      screen.getByRole('button', { name: 'Move Steel Only up' }).hasAttribute('disabled'),
    ).toBe(true)
    expect(screen.getByRole('button', { name: 'Move Harvey down' }).hasAttribute('disabled')).toBe(
      true,
    )
    await userEvent.click(screen.getByRole('button', { name: 'Move Harvey up' }))
    expect(onChange.mock.lastCall![0]).toEqual([
      explicit('Harvey'),
      explicit('Shop mills'),
      ...crib('Steel Only', 'Default tools'),
    ])
    await userEvent.click(screen.getByRole('button', { name: 'Move Default tools up' }))
    expect(onChange.mock.lastCall![0]).toEqual([
      explicit('Harvey'),
      explicit('Shop mills'),
      ...crib('Default tools', 'Steel Only'),
    ])
  })

  it('offers nothing more once the crib holds sixteen libraries', () => {
    render(
      <Held
        start={[explicit('Shop mills'), ...FIFTEEN_CRIB]}
        onChange={vi.fn()}
        libraries={FIFTEEN}
      />,
    )
    expect(screen.queryByRole('combobox')).toBeNull()
    // Nor is the default planned behind a full crib.
    expect(screen.queryByText(/tried last/)).toBeNull()
  })

  it('explains the priority order in a help popover, and only once there is an order', async () => {
    const { rerender } = render(<Held start={crib('Default tools')} onChange={vi.fn()} />)
    expect(screen.queryByRole('button', { name: 'About library order' })).not.toBeInTheDocument()

    rerender(<Held key="two" start={crib('Default tools', 'Steel Only')} onChange={vi.fn()} />)
    expect(screen.queryByText(/priority order/)).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'About library order' }))
    expect(
      await screen.findByText(/each operation uses the first one with a tool for it/),
    ).toBeInTheDocument()
  })

  it('names the tool types no library supplies, without the kernel jargon', () => {
    const milling = {
      ...library('Milling only', ['P']),
      settings: { ...defaultLibrarySettings('in'), drill: { enabled: false } },
    }
    render(
      <ToolCribPicker
        crib={crib('Milling only')}
        libraries={loaded([milling])}
        explicitLibraries={loaded([])}
        materialFamily="P"
        disabled={false}
        onChange={vi.fn()}
      />,
    )

    expect(screen.getByText(/No library here supplies/)).toHaveTextContent(
      /^No library here supplies Drills: sizes come from the defaults of Milling only, in inch units \(drills in both\)\.$/,
    )
    expect(screen.queryByText(/kernel/i)).not.toBeInTheDocument()
  })
})
