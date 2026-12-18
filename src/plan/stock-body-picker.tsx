import { Combobox, Tooltip, FormField } from '@toolpath/ui'
import type { FC } from 'react'
import type { BodyStock } from '@toolpath/quoting/inputs'
import type { AssemblyBody, PartSummary } from '../api'
import { Note } from '../common/note'

/*
  A part of a split assembly cut from another body of its file (`docs/specs/assemblies.md`, Plan
  page): its stock's From body mode, in Plan Part only, held in its draft and sent with the plan's
  next Apply. The body chosen is stock only, so it comes off its shape's count — the picker says
  whose — and is stock for one part at most: one another part is cut from can't be chosen.
*/

/** One choice of the picker: a body of the file. */
export interface StockBodyChoice {
  index: number
  label: string
  /** Whose count falls, or why it can't be chosen; null for nothing to say. */
  note: string | null
  disabled: boolean
}

/**
 * Why `partId` can't be cut from `body`, as the picker says it; null where it can. Its own body
 * can't be, nor another copy of its shape, nor one another part is cut from already (`stockFor`),
 * which says whose stock it is (`nameOf`).
 */
const whyNotStock = (
  body: AssemblyBody,
  partId: string,
  nameOf: (id: string) => string | null,
): string | null => {
  if (body.ownPartId === partId) {
    return 'This part’s own body'
  }
  if (body.partId === partId) {
    return 'Same shape as this part'
  }
  const holder = body.stockFor.find((id) => id !== partId)
  return holder === undefined ? null : `Stock for ${nameOf(holder) ?? 'another part'}`
}

/**
 * Whether `partId` can be cut from body `index` where it is not already: a body the picker offers
 * it, other than the one it is cut from now. What a part's place in the assembly's tree takes.
 */
export const takesStockBody = (
  bodies: ReadonlyArray<AssemblyBody>,
  partId: string,
  index: number,
): boolean => {
  const body = bodies.find((each) => each.index === index)
  return (
    body !== undefined &&
    !body.stockFor.includes(partId) &&
    whyNotStock(body, partId, () => null) === null
  )
}

/**
 * The choices for `partId`'s stock: each body of the file. One it can't be cut from
 * (`whyNotStock`) is disabled, saying why; any other says whose count it comes off — the part of
 * its shape (`partId`).
 */
export const stockBodyChoices = (
  bodies: ReadonlyArray<AssemblyBody>,
  partId: string,
  parts: ReadonlyArray<Pick<PartSummary, 'id' | 'name'>>,
): Array<StockBodyChoice> => {
  const nameOf = (id: string) => parts.find((part) => part.id === id)?.name ?? null
  return bodies.map((body): StockBodyChoice => {
    const why = whyNotStock(body, partId, nameOf)
    if (why !== null) {
      return { index: body.index, label: body.name, note: why, disabled: true }
    }
    const shape = body.partId ? nameOf(body.partId) : null
    return {
      index: body.index,
      label: body.name,
      note: shape ? `Comes off ${shape}’s count` : null,
      disabled: false,
    }
  })
}

/** Body `index` of the file as a part's stock, with the shape the bodies read it as. */
export const bodyStockAt = (bodies: ReadonlyArray<AssemblyBody>, index: number): BodyStock => ({
  mode: 'body',
  bodyIndex: index,
  shapeIndex: bodies.find((body) => body.index === index)?.shapeIndex ?? null,
})

/** What body `index` of the file is called: its name as the bodies read it, else its place. */
export const stockBodyLabel = (bodies: ReadonlyArray<AssemblyBody> | null, index: number): string =>
  bodies?.find((body) => body.index === index)?.name ?? `Body ${index + 1}`

/**
 * The bodies as the parts' drafts hold their stocks: each part in `held` — its stock body as held,
 * where that is not the one saved (`stockBodyHeld`), by its id; null for none — cut from that body
 * rather than the one the server read (`stockFor`).
 */
export const withHeldStock = (
  bodies: ReadonlyArray<AssemblyBody>,
  held: ReadonlyMap<string, number | null>,
): ReadonlyArray<AssemblyBody> =>
  held.size === 0
    ? bodies
    : bodies.map((body) => ({
        ...body,
        stockFor: [
          ...body.stockFor.filter((id) => !held.has(id)),
          ...[...held].filter(([, index]) => index === body.index).map(([id]) => id),
        ],
      }))

/** The file's bodies, for a part of a split assembly: what its stock is cut from, and named by. */
export interface StockBodies {
  partId: string
  /** The assembly's parts: whose counts a body comes off. */
  parts: ReadonlyArray<Pick<PartSummary, 'id' | 'name'>>
  /** As its parts' drafts hold them (`withHeldStock`); null while they are read. */
  bodies: ReadonlyArray<AssemblyBody> | null
  /** Why the bodies could not be read, or null. */
  error: string | null
  /** Read the bodies again, after `error`. */
  reload?: () => void
  /** From body offered as a stock mode: in Plan Part. */
  offered: boolean
}

/** What choosing a body does, before one is chosen. */
const CHOOSE_TIP = 'Choose a body: it becomes the stock once the plan is applied'

/**
 * Which body of its file a part is cut from: chosen here (`onChoose`), held as its stock until the
 * plan's Apply. Why the bodies could not be read is said in its place.
 */
export const StockBodyPicker: FC<{
  stockBodies: StockBodies
  /** The body held, or null: none chosen yet. */
  value: number | null
  disabled: boolean
  onChoose: (stock: BodyStock) => void
}> = ({ stockBodies: { partId, parts, bodies, error, reload }, value, disabled, onChoose }) => {
  if (error) {
    return (
      <Note
        kind="failed"
        role="alert"
        className="text-xs"
        {...(reload ? { action: { label: 'Retry', onClick: reload } } : {})}
      >
        {error}
      </Note>
    )
  }
  const choices = bodies ? stockBodyChoices(bodies, partId, parts) : []
  const current = choices.find((choice) => choice.index === value) ?? null
  return (
    <div data-stock-body>
      <FormField label="Body">
        <Combobox<StockBodyChoice>
          items={choices}
          value={current}
          onValueChange={(choice) => {
            if (bodies && choice && choice.index !== value) {
              onChoose(bodyStockAt(bodies, choice.index))
            }
          }}
          itemToStringLabel={(choice) => choice.label}
          itemToStringValue={(choice) => String(choice.index)}
          isItemEqualToValue={(a, b) => a.index === b.index}
          disabled={disabled || bodies === null}
          size="sm"
          variant="secondary"
        >
          {/* With none chosen yet, what choosing one does, on its tooltip. */}
          <Tooltip tip={value === null && bodies !== null ? CHOOSE_TIP : null}>
            <Combobox.Button
              placeholder={bodies === null ? 'Reading the file…' : 'Choose a body'}
            />
          </Tooltip>
          <Combobox.Popover>
            <Combobox.List>
              {(choice: StockBodyChoice) => (
                <Combobox.Item key={choice.index} value={choice} disabled={choice.disabled}>
                  <span>{choice.label}</span>
                  {choice.note ? (
                    <span className="ml-1 text-gray-300 dark:text-zinc-500">{choice.note}</span>
                  ) : null}
                </Combobox.Item>
              )}
            </Combobox.List>
          </Combobox.Popover>
        </Combobox>
      </FormField>
      {current?.note ? (
        <p className="mt-1 text-xs text-gray-300 dark:text-zinc-400">{current.note}</p>
      ) : null}
    </div>
  )
}
