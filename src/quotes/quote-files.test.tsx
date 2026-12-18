import { createEvent, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Dialog, Toast } from '@toolpath/ui'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import '../../test/helpers/ui-matchers'
import type { PartSummary, QuoteFileSummary } from '../api'
import { MAX_PURCHASE_ORDER_BYTES } from '../pay/purchase-order'
import { FILE_TOO_LARGE, PartFiles, QuoteFiles, useQuoteFiles } from './quote-files'
import type * as ApiModule from '../api'

const api = vi.hoisted(() => ({
  fetchQuoteFiles: vi.fn(),
  uploadQuoteFile: vi.fn(),
  fetchQuoteFile: vi.fn(),
  fetchQuoteFilePreview: vi.fn(),
  deleteQuoteFile: vi.fn(),
  setQuoteFilePart: vi.fn(),
}))
const saved = vi.hoisted(() => vi.fn())

vi.mock('../api', async (original) => ({
  ...(await original<typeof ApiModule>()),
  ...api,
}))
vi.mock('../common/download', () => ({ download: saved }))

const part = (id: string, extra: Partial<PartSummary> = {}) =>
  ({
    id,
    name: id,
    assemblyId: id,
    assemblyName: id,
    count: 1,
    unmarked: false,
    assemblyBodiesUnmarked: 0,
    stockBodyIndex: null,
    ...extra,
  }) as PartSummary

const file = (id: string, extra: Partial<QuoteFileSummary> = {}): QuoteFileSummary => ({
  id,
  filename: `${id}.bin`,
  sizeBytes: 2_000,
  previewType: null,
  createdAt: '2026-01-01T00:00:00Z',
  partIds: [],
  ...extra,
})

const Section = ({ parts }: { parts: Array<PartSummary> }) => (
  <QuoteFiles quoteId="q1" parts={parts} files={useQuoteFiles('q1', 'r2')} />
)

const renderSection = (parts: Array<PartSummary>) =>
  render(
    <Toast.Provider>
      <Toast.List />
      <Dialog.Provider>
        <Section parts={parts} />
      </Dialog.Provider>
    </Toast.Provider>,
  )

const rows = async () =>
  within(await screen.findByRole('list', { name: 'Files' })).getAllByRole('listitem')

let blobs: Array<Blob>

beforeEach(() => {
  vi.resetAllMocks()
  blobs = []
  URL.createObjectURL = vi.fn((blob: Blob) => {
    blobs.push(blob)
    return `blob:${blobs.length}`
  })
  URL.revokeObjectURL = vi.fn()
})

describe('QuoteFiles', () => {
  const choose = async (filename: string, item: string) => {
    await userEvent.click(screen.getByRole('button', { name: `Actions for ${filename}` }))
    await userEvent.click(await screen.findByRole('menuitem', { name: item }))
  }

  const openLinker = async (filename: string) => {
    await choose(filename, 'Link parts…')
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole('combobox', { name: `Search parts to link ${filename} to` }),
      ),
    )
  }

  const options = () =>
    screen
      .getAllByRole('option')
      .map((option) => [option.textContent, option.getAttribute('aria-selected')])

  it('names only the links to the shown revision’s parts', async () => {
    // `old-plate` is the plate on an earlier revision: the same file, linked there too.
    api.fetchQuoteFiles.mockResolvedValue([file('drawing', { partIds: ['old-plate', 'plate'] })])
    renderSection([part('plate'), part('bolt')])
    const [row] = await rows()
    expect(row).toHaveTextContent('drawing.bin2 KB · plate')
    await openLinker('drawing.bin')
    await screen.findAllByRole('option')
    expect(options()).toEqual([
      ['plate', 'true'],
      ['bolt', 'false'],
    ])
  })

  it('narrows the parts by part or assembly name as you type', async () => {
    api.fetchQuoteFiles.mockResolvedValue([file('drawing')])
    renderSection([
      part('plate'),
      part('bolt', { assemblyId: 'frame', assemblyName: 'Frame' }),
      part('nut', { assemblyId: 'frame', assemblyName: 'Frame' }),
    ])
    await rows()
    await openLinker('drawing.bin')
    await screen.findAllByRole('option')
    await userEvent.keyboard('fra')
    await waitFor(() =>
      expect(options()).toEqual([
        ['boltFrame', 'false'],
        ['nutFrame', 'false'],
      ]),
    )
    await userEvent.keyboard('x')
    expect(await screen.findByText('No matching parts')).toBeInTheDocument()
  })

  it('links and unlinks parts from the search, kept open, and reads the files again', async () => {
    api.fetchQuoteFiles.mockResolvedValue([file('drawing', { partIds: ['plate'] })])
    api.setQuoteFilePart.mockResolvedValue(undefined)
    renderSection([part('plate'), part('bolt'), part('bracket'), part('nut')])
    await rows()
    await openLinker('drawing.bin')
    await screen.findAllByRole('option')
    await userEvent.keyboard('bo')
    await waitFor(() => expect(options()).toEqual([['bolt', 'false']]))
    await userEvent.keyboard('{Enter}')
    expect(api.setQuoteFilePart).toHaveBeenCalledWith('q1', 'drawing', 'bolt', true)
    await userEvent.clear(
      screen.getByRole('combobox', { name: 'Search parts to link drawing.bin to' }),
    )
    await userEvent.click(await screen.findByRole('option', { name: 'plate' }))
    expect(api.setQuoteFilePart).toHaveBeenCalledWith('q1', 'drawing', 'plate', false)
    expect(screen.getByRole('listbox')).toBeInTheDocument()
    await waitFor(() => expect(api.fetchQuoteFiles).toHaveBeenCalledTimes(3))
    await userEvent.keyboard('{Escape}')
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole('button', { name: 'Actions for drawing.bin' }),
      ),
    )
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
  })

  it('says so when the revision has no parts to link', async () => {
    api.fetchQuoteFiles.mockResolvedValue([file('drawing')])
    renderSection([])
    await rows()
    await openLinker('drawing.bin')
    expect(await screen.findByText('No parts on this revision')).toBeInTheDocument()
  })

  it('previews a file as the type the server read, whatever its name says', async () => {
    api.fetchQuoteFiles.mockResolvedValue([file('photo', { previewType: 'image/png' })])
    api.fetchQuoteFilePreview.mockResolvedValue(new Blob(['png'], { type: 'text/html' }))
    renderSection([part('plate')])
    await rows()
    await choose('photo.bin', 'Preview')
    expect(await screen.findByRole('img', { name: 'photo.bin' })).toHaveAttribute('src', 'blob:1')
    expect(api.fetchQuoteFilePreview).toHaveBeenCalledWith('q1', 'photo')
    expect(blobs[0]?.type).toBe('image/png')
    await userEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:1')
  })

  it('offers a file it cannot preview as a download only, saved under its stored name', async () => {
    const bytes = new Blob(['step'])
    api.fetchQuoteFiles.mockResolvedValue([file('model', { filename: 'model.step' })])
    api.fetchQuoteFile.mockResolvedValue(bytes)
    renderSection([part('plate')])
    await rows()
    await userEvent.click(screen.getByRole('button', { name: 'Actions for model.step' }))
    expect((await screen.findAllByRole('menuitem')).map((item) => item.textContent)).toEqual([
      'Download',
      'Link parts…',
      'Delete file',
    ])
    await userEvent.click(screen.getByRole('menuitem', { name: 'Download' }))
    await waitFor(() => expect(saved).toHaveBeenCalledWith(bytes, 'model.step'))
    expect(api.fetchQuoteFile).toHaveBeenCalledWith('q1', 'model')
  })

  it('deletes a file from its menu once confirmed', async () => {
    api.fetchQuoteFiles.mockResolvedValue([file('drawing')])
    api.deleteQuoteFile.mockResolvedValue(undefined)
    renderSection([part('plate')])
    await rows()
    await choose('drawing.bin', 'Delete file')
    await userEvent.click(await screen.findByRole('button', { name: 'Delete file' }))
    await waitFor(() => expect(api.deleteQuoteFile).toHaveBeenCalledWith('q1', 'drawing'))
  })

  it('refuses a file over the limit before sending it, and sends the rest', async () => {
    api.fetchQuoteFiles.mockResolvedValue([])
    api.uploadQuoteFile.mockResolvedValue({ file: file('small') })
    renderSection([part('plate')])
    await screen.findByText('Add or drop files')
    const large = new File(['x'], 'scan.pdf')
    Object.defineProperty(large, 'size', { value: MAX_PURCHASE_ORDER_BYTES + 1 })
    const small = new File(['x'], 'small.txt')
    await userEvent.upload(screen.getByLabelText('Choose files'), [large, small])
    expect(await screen.findByText(`scan.pdf: ${FILE_TOO_LARGE}`)).toBeInTheDocument()
    expect(api.uploadQuoteFile).toHaveBeenCalledTimes(1)
    expect(api.uploadQuoteFile).toHaveBeenCalledWith('q1', small)
  })

  it('offers an empty list as a button that opens the file picker, not as a sentence', async () => {
    api.fetchQuoteFiles.mockResolvedValue([])
    renderSection([part('plate')])
    const add = await screen.findByRole('button', { name: 'Add or drop files' })
    expect(screen.queryByText('Drop files here')).toBeNull()
    const choose = vi.spyOn(screen.getByLabelText('Choose files'), 'click')
    await userEvent.click(add)
    expect(choose).toHaveBeenCalledOnce()
  })

  it('keeps the + off until every upload under way has finished', async () => {
    api.fetchQuoteFiles.mockResolvedValue([])
    const finish: Array<() => void> = []
    api.uploadQuoteFile.mockImplementation(
      () => new Promise((resolve) => finish.push(() => resolve({ file: file('any') }))),
    )
    renderSection([part('plate')])
    const zone = await screen.findByText('Add or drop files')
    const add = screen.getByRole('button', { name: 'Add files' })
    await userEvent.upload(screen.getByLabelText('Choose files'), new File(['x'], 'a.txt'))
    const drop = createEvent.drop(zone)
    Object.defineProperty(drop, 'dataTransfer', {
      value: { types: ['Files'], files: [new File(['y'], 'b.txt')] },
    })
    fireEvent(zone, drop)
    expect(api.uploadQuoteFile).toHaveBeenCalledTimes(2)
    finish[0]!()
    await waitFor(() => expect(api.fetchQuoteFiles).toHaveBeenCalledTimes(2))
    expect(add).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Add or drop files' })).toBeDisabled()
    finish[1]!()
    await waitFor(() => expect(add).not.toBeDisabled())
    expect(screen.getByRole('button', { name: 'Add or drop files' })).not.toBeDisabled()
  })

  it('shows the server’s refusal of an upload', async () => {
    api.fetchQuoteFiles.mockResolvedValue([])
    api.uploadQuoteFile.mockRejectedValue(new Error('Choose a file that is not empty.'))
    renderSection([part('plate')])
    await screen.findByText('Add or drop files')
    await userEvent.upload(screen.getByLabelText('Choose files'), new File([''], 'empty.txt'))
    expect(
      await screen.findByText('empty.txt: Choose a file that is not empty.'),
    ).toBeInTheDocument()
  })
})

describe('PartFiles', () => {
  it('lists only the files linked to its part', async () => {
    render(
      <Toast.Provider>
        <PartFiles
          quoteId="q1"
          partId="plate"
          files={[
            file('drawing', { partIds: ['plate'], previewType: 'application/pdf' }),
            file('model', { partIds: ['plate', 'bolt'] }),
            file('other', { partIds: ['bolt'] }),
          ]}
        />
      </Toast.Provider>,
    )
    await userEvent.click(screen.getByText('2 files'))
    expect(
      (await screen.findAllByRole('menuitem')).map((item) => item.getAttribute('aria-label')),
    ).toEqual(['Preview drawing.bin', 'Download model.bin'])
  })

  it('shows nothing for a part with no files', () => {
    const { container } = render(
      <Toast.Provider>
        <PartFiles quoteId="q1" partId="plate" files={[file('other', { partIds: ['bolt'] })]} />
      </Toast.Provider>,
    )
    expect(container.innerHTML).toBe('')
  })
})
