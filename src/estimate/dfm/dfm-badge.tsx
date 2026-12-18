import { colorValue, compareColors } from '@toolpath/rules'
import { Tooltip, cn } from '@toolpath/ui'
import type { FC, MouseEvent, ReactNode } from 'react'
import type { DfmReason } from './dfm-explain'
import { RuleMark } from '../../common/rule-mark'

/** A line of a DFM tooltip, with a dot in its rule's colour. */
export interface DfmTipRow {
  key: string
  /** Its rule's palette colour. */
  color: string
  text: ReactNode
}

/**
 * What a DFM flag says on hover: a heading, a line per reason with a dot in its rule's colour, and
 * any note — `note` above the lines, `children` below them.
 */
export const DfmTip: FC<{
  heading: string
  rows: ReadonlyArray<DfmTipRow>
  note?: ReactNode
  children?: ReactNode
}> = ({ heading, rows, note, children }) => (
  <div className="max-w-sm space-y-1 text-left">
    <p className="font-semibold">{heading}</p>
    {note}
    <ul className="space-y-1">
      {rows.map((row) => (
        <li key={row.key} className="flex gap-1.5">
          <span
            aria-hidden
            className="mt-1.5 size-1.5 shrink-0 rounded-full"
            style={{ backgroundColor: colorValue(row.color) }}
          />
          <span>{row.text}</span>
        </li>
      ))}
    </ul>
    {children}
  </div>
)

/**
 * A row's DFM flag: an icon beside its name, and on hover why, a line per rule (see
 * `summarizeHits`), each with a dot in its rule's colour. The icon is in the worst reason's colour:
 * what nothing machines, else the highest-ranked rule's. Nothing at all for a row with no reasons.
 */
export const DfmBadge: FC<{
  reasons: ReadonlyArray<DfmReason> | undefined
  /** Show what it is about on the part; given, the badge is a button. */
  onShow?: ((tags: Array<string>) => void) | undefined
  className?: string
}> = ({ reasons, onShow, className }) => {
  if (!reasons || reasons.length === 0) {
    return null
  }
  const uncut = reasons.some((reason) => reason.unmachined)
  const worst =
    reasons.find((reason) => reason.unmachined) ??
    [...reasons].sort((a, b) => compareColors(a.color, b.color))[0]!
  const title = uncut ? 'Not machined' : 'Rules'
  // What nothing machines first: that is the flag somebody clicks to find.
  const tags = [
    ...new Set(
      [...reasons]
        .sort((a, b) => Number(Boolean(b.unmachined)) - Number(Boolean(a.unmachined)))
        .flatMap((reason) => reason.tags ?? []),
    ),
  ]
  const Tag = onShow && tags.length > 0 ? 'button' : 'span'
  return (
    <Tooltip
      tip={
        <DfmTip
          heading={title}
          rows={reasons.map((reason, index) => ({
            key: String(index),
            color: reason.color,
            text: reason.text,
          }))}
        />
      }
    >
      <Tag
        {...(Tag === 'button'
          ? {
              type: 'button' as const,
              // Its own click, not the row's: selecting the row would light the row's features.
              onClick: (event: MouseEvent) => {
                event.stopPropagation()
                onShow?.(tags)
              },
              'aria-label': `Show on the part — ${title}: ${reasons.map((reason) => reason.text).join(' ')}`,
            }
          : {
              role: 'img',
              'aria-label': `${title}: ${reasons.map((reason) => reason.text).join(' ')}`,
            })}
        // A block of its own, not inline: the tooltip's trigger is a bare span, and inline the icon
        // would sit on that span's line of text rather than centred in the row.
        className={cn(
          'flex shrink-0 items-center',
          Tag === 'button' &&
            'cursor-pointer rounded outline-none focus-visible:ring-2 focus-visible:ring-info/75',
          className,
        )}
      >
        <RuleMark color={colorValue(worst.color)} className="size-3.5" />
      </Tag>
    </Tooltip>
  )
}
