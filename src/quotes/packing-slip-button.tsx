import { CaretDownIcon, PackageIcon, RowsIcon, StackIcon } from '@phosphor-icons/react'
import { Button, Menu, Toast } from '@toolpath/ui'
import { useState, type FC } from 'react'
import { exportPackingSlip, type QuoteDetail } from '../api'
import { download } from '../common/download'
import { failed, reason } from '../common/toast-message'
import { PACKING_SLIP_LAYOUT_NAMES, type PackingSlipLayout } from './packing-slip-layout'

/**
 * Downloads a won quote's packing slip from the page its order is read on, the invoice or the
 * purchase order, so nobody goes back to the quote for it: a page for each shipment, or every item
 * together. Nothing while the quote is not won: there is no order to pack.
 */
export const PackingSlipButton: FC<{ quote: QuoteDetail }> = ({ quote }) => {
  const toasts = Toast.useToastManager()
  const [busy, setBusy] = useState(false)

  if (quote.status !== 'won') {
    return null
  }

  const downloadSlip = async (layout: PackingSlipLayout) => {
    setBusy(true)
    try {
      const slip = await exportPackingSlip(quote.id, quote.revision.id, layout)
      download(slip.blob, slip.filename)
    } catch (err) {
      toasts.add(
        failed('Packing slip not downloaded', reason(err, 'Could not download the packing slip.')),
      )
    } finally {
      setBusy(false)
    }
  }

  return (
    <Menu>
      <Menu.Trigger
        nativeButton
        disabled={busy}
        render={
          <Button variant="secondary" isLoading={busy} disabled={busy}>
            <span className="flex items-center gap-1">
              <PackageIcon className="size-3.5" aria-hidden />
              Packing slip
              <CaretDownIcon weight="bold" className="size-3" aria-hidden />
            </span>
          </Button>
        }
      />
      <Menu.Popover className="min-w-44" sideOffset={4}>
        <Menu.Item
          onClick={() => void downloadSlip('shipments')}
          icon={<RowsIcon className="size-3.5" aria-hidden />}
          description="A page for each lead time"
        >
          {PACKING_SLIP_LAYOUT_NAMES.shipments}
        </Menu.Item>
        <Menu.Item
          onClick={() => void downloadSlip('together')}
          icon={<StackIcon className="size-3.5" aria-hidden />}
          description="Every item on one slip"
        >
          {PACKING_SLIP_LAYOUT_NAMES.together}
        </Menu.Item>
      </Menu.Popover>
    </Menu>
  )
}
