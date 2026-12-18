import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ToolDrawingProps } from '@toolpath/tool-drawing'
import type { RotatingToolAssembly } from '@toolpath/tool-support'
import { Dialog } from '@toolpath/ui'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { UnitsProvider } from '../common/units-context'
import { OperationDetailsPanel } from './operation-details-panel'
import { toDrawnTool } from './tool-drawing-input'
import type { ResolvedLine } from './types'
import '../../test/helpers/ui-matchers'
import type * as ToolDrawingModule from '@toolpath/tool-drawing'

const mocks = vi.hoisted(() => ({ drawing: vi.fn((_props: ToolDrawingProps) => null) }))
// What the preview is given to draw, rather than the SVG it draws.
vi.mock('@toolpath/tool-drawing', async (importOriginal) => ({
  ...(await importOriginal<typeof ToolDrawingModule>()),
  ToolDrawing: mocks.drawing,
}))

const tool = { name: 'em-6', key: 'k', kind: 'FlatEndmill', diameter: 6.35, fluteLength: 19 }

const panelFor = (metadata: Record<string, unknown>) =>
  render(
    <UnitsProvider>
      <Dialog.Provider>
        <OperationDetailsPanel
          line={{ id: 'l1', name: 'Adaptive rough', metadata } as unknown as ResolvedLine}
          onClose={() => undefined}
        />
      </Dialog.Provider>
    </UnitsProvider>,
  )

describe('OperationDetailsPanel', () => {
  it('names a tool from an uploaded library under its heading, and the library and version', () => {
    panelFor({
      toolNumber: '@lt-03',
      tool: {
        ...tool,
        name: '1/4" 3FL Square Endmill',
        library: { name: 'Shop tools', version: 2 },
      },
    })
    expect(screen.getByText('@lt-03')).toBeInTheDocument()
    expect(screen.getByText('1/4" 3FL Square Endmill')).toBeInTheDocument()
    expect(screen.getByText('From tool library “Shop tools”, v2')).toBeInTheDocument()
  })

  it('heads a library tool with its own T number, its name and library beneath as before', () => {
    panelFor({
      toolNumber: 'T9',
      tool: {
        ...tool,
        name: '1/4" 3FL Square Endmill',
        library: { name: 'Shop tools', version: 2 },
      },
    })
    expect(screen.getByRole('heading', { name: /^Tool\s*T9$/ })).toBeInTheDocument()
    expect(screen.getByText('1/4" 3FL Square Endmill')).toBeInTheDocument()
    expect(screen.getByText('From tool library “Shop tools”, v2')).toBeInTheDocument()
  })

  it('leaves the version out where it is not known', () => {
    panelFor({
      toolNumber: '@lt-01',
      tool: { ...tool, library: { name: 'Uploaded library', version: null } },
    })
    expect(screen.getByText('From tool library “Uploaded library”')).toBeInTheDocument()
  })

  it('says no library of a tool Toolpath synthesized', () => {
    panelFor({ toolNumber: '@st-01', tool })
    expect(screen.getByText('@st-01')).toBeInTheDocument()
    expect(screen.queryByText(/From tool library/)).not.toBeInTheDocument()
  })

  describe('a tool whose plan states its assembly', () => {
    beforeEach(() => mocks.drawing.mockClear())

    /** The library's own statement of the tool: not the planned numbers in its summary. */
    const ASSEMBLY: RotatingToolAssembly = {
      tool: {
        type: 'solid',
        kind: 'FlatEndmill',
        name: '1/4" 3FL Square Endmill',
        vendor: 'Helical',
        productId: 'HEV-R-70500',
        diameter: 6.35,
        fluteLength: 19.05,
        fluteCount: 3,
        shaft: [{ thickness: 44.45, bottomDiameter: 6.35, topDiameter: 6.35 }],
      },
      holder: {
        name: 'Maritool CAT40-FMA.750-2.5',
        layers: [{ thickness: 30, bottomDiameter: 20, topDiameter: 25 }],
        gaugeLength: 60,
      },
      collet: null,
      stickout: 25.4,
      number: 9,
    }
    const planned = { ...tool, fluteCount: 2, stickout: 30 }
    /** Each row beside the preview, label and value, in order. */
    const rows = () =>
      within(screen.getByRole('heading', { name: /^Tool/ }).parentElement as HTMLElement)
        .getAllByRole('term')
        .map((term) => [term.textContent, term.nextElementSibling?.textContent])
    /** What the preview was given to draw. */
    const drawn = () => mocks.drawing.mock.calls[0]?.[0].assembly

    it('draws it in its holder, and names its vendor, product and holder above its type', () => {
      panelFor({
        toolNumber: 'T9',
        tool: { ...planned, library: { name: 'Shop tools', version: 2 }, assembly: ASSEMBLY },
      })
      expect(drawn()).toBe(ASSEMBLY)
      expect(rows()).toEqual([
        ['Vendor', 'Helical'],
        ['Product', 'HEV-R-70500'],
        ['Holder', 'Maritool CAT40-FMA.750-2.5'],
        ['Type', 'Flat endmill'],
        // The planned numbers, where the library's differ.
        ['Diameter', '6.35 mm'],
        ['Flute length', '19 mm'],
        ['Flutes', '2'],
        ['Stickout', '30 mm'],
        ['Tool change', 'No'],
      ])
    })

    it('names only what it states, a holder by its description where it has no name', () => {
      const { vendor: _, productId: __, ...unnamed } = ASSEMBLY.tool
      panelFor({
        toolNumber: 'T9',
        tool: {
          ...planned,
          assembly: {
            ...ASSEMBLY,
            tool: unnamed,
            holder: { ...ASSEMBLY.holder!, name: undefined, description: 'CAT40 shell' },
          },
        },
      })
      expect(rows().map(([label]) => label)).toEqual([
        'Holder',
        'Type',
        'Diameter',
        'Flute length',
        'Flutes',
        'Stickout',
        'Tool change',
      ])
      expect(screen.getByText('CAT40 shell')).toBeInTheDocument()
    })

    it('draws a tool with no assembly from its summary alone, with no rows of what it names', () => {
      panelFor({ toolNumber: '@st-01', tool: planned })
      expect(drawn()).toEqual(toDrawnTool(planned))
      expect(rows().map(([label]) => label)).not.toContain('Vendor')
      expect(rows().map(([label]) => label)).not.toContain('Holder')
    })

    const LIBRARY = { name: 'Shop tools', version: 2 }
    /** The preview's box, inside its button (the kit's `Button` gives its `className` there). */
    const preview = () =>
      screen.getByRole('button', { name: /^View full tool drawing/ }).firstElementChild as Element

    it('draws a tool whose assembly states a kind it cannot draw honestly from its summary', () => {
      panelFor({
        toolNumber: 'T9',
        tool: {
          ...planned,
          library: LIBRARY,
          assembly: { ...ASSEMBLY, tool: { ...ASSEMBLY.tool, kind: 'TaperedEndmill' } },
        },
      })
      expect(drawn()).toEqual(toDrawnTool(planned))
    })

    it('draws a tool of a kind this build does not know from its summary, throwing nothing', () => {
      const unknown = {
        ...ASSEMBLY.tool,
        kind: 'LaserCutter',
      } as unknown as RotatingToolAssembly['tool']
      panelFor({
        toolNumber: 'T9',
        tool: { ...planned, library: LIBRARY, assembly: { ...ASSEMBLY, tool: unknown } },
      })
      expect(drawn()).toEqual(toDrawnTool(planned))
    })

    it('draws a tool Toolpath made from its summary as before, whatever its assembly states', () => {
      panelFor({ toolNumber: '@st-01', tool: { ...planned, assembly: ASSEMBLY } })
      expect(drawn()).toEqual(toDrawnTool(planned))
      expect(preview().className).toContain('h-20')
    })

    it('draws a library tool whose holder has no extent from its summary, alone', () => {
      panelFor({
        toolNumber: 'T9',
        tool: {
          ...planned,
          library: LIBRARY,
          assembly: {
            ...ASSEMBLY,
            holder: {
              ...ASSEMBLY.holder!,
              layers: [{ thickness: 0, bottomDiameter: 20, topDiameter: 20 }],
            },
          },
        },
      })
      expect(drawn()).toEqual(toDrawnTool(planned))
    })

    it('gives a tool in its holder a taller preview, 64 × 132 px, and one alone 64 × 80', () => {
      panelFor({ toolNumber: 'T9', tool: { ...planned, library: LIBRARY, assembly: ASSEMBLY } })
      expect(preview().className).toMatch(/\bh-33\b/)
      expect(preview().className).not.toMatch(/\bh-20\b/)
      expect(preview().className).toMatch(/\bw-16\b/)
    })

    it('lets a long product id shrink beside its label, its whole text in a tooltip', async () => {
      const productId = 'X'.repeat(85)
      panelFor({
        toolNumber: 'T9',
        tool: {
          ...planned,
          library: LIBRARY,
          assembly: { ...ASSEMBLY, tool: { ...ASSEMBLY.tool, productId } },
        },
      })
      const label = screen.getByText('Product')
      expect(label).toBeInTheDocument()
      expect(label.className).toContain('shrink-0')
      const value = label.nextElementSibling as HTMLElement
      expect(value).not.toHaveAttribute('title')
      await userEvent.hover(value.querySelector('[data-trigger]')!)
      // The row's own text, and now the tooltip's beside it.
      await waitFor(() => expect(screen.getAllByText(productId)).toHaveLength(2))
      expect(value.className).toMatch(/\bmin-w-0\b.+\btruncate\b|\btruncate\b.+\bmin-w-0\b/)
      // A number keeps its own row's layout.
      expect(screen.getByText('Diameter').parentElement?.className).toContain('grid-cols-subgrid')
    })

    it("states a radius endmill's corner radius after its diameter, and no square tool's zero", () => {
      panelFor({
        toolNumber: '@st-12',
        tool: { ...planned, kind: 'RadiusEndmill', diameter: 12.7, cornerRadius: 0.762 },
      })
      expect(rows().slice(0, 3)).toEqual([
        ['Type', 'Radius endmill'],
        ['Diameter', '12.7 mm'],
        ['Corner radius', '0.762 mm'],
      ])
      cleanup()
      panelFor({ toolNumber: '@st-01', tool: { ...planned, cornerRadius: 0 } })
      expect(rows().map(([label]) => label)).not.toContain('Corner radius')
    })
  })
})
