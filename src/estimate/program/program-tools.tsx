import { CheckCircleIcon, FunnelSimpleIcon, WarningDiamondIcon } from '@phosphor-icons/react'
import { Button, Checkbox, Input, Tooltip } from '@toolpath/ui'
import { useEffect, useRef, useState } from 'react'
import { money } from '../../common/currencies'
import { onListKeyDown, SELECTING_ROW } from '../../common/list-nav'
import { formatDuration } from '../duration'
import type { UserLine } from '../types'
import { parseToolPrice, type ProgramTool } from './catalog'

type SortKey = 'number' | 'library' | 'seconds'
type Sort = { key: SortKey; direction: 1 | -1 } | null
const natural = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })

export const ProgramTools = ({
  tools,
  charged,
  selected,
  lit,
  currency,
  readOnly,
  saving,
  pick,
  add,
  reveal,
}: {
  tools: ReadonlyArray<ProgramTool>
  charged: ReadonlyMap<string, UserLine>
  selected: string | undefined
  lit: ReadonlySet<string>
  currency: string
  readOnly: boolean
  saving: boolean
  pick: (key: string) => void
  add: (charges: Array<{ key: string; name: string; price: number }>) => void
  reveal: (id: string) => void
}) => {
  const [sort, setSort] = useState<Sort>(null)
  const [libraries, filter] = useState<ReadonlySet<string>>(new Set())
  const [filterOpen, setFilterOpen] = useState(false)
  const [draft, setDraft] = useState<ReadonlyMap<string, string | null> | null>(null)
  const [shared, setShared] = useState('')
  const adding = draft !== null && !readOnly
  const root = useRef<HTMLDivElement>(null)
  // The button that opened add mode goes away with it: keep focus in the list so Escape cancels
  // add mode here before the page's own Escape handler sees it.
  useEffect(() => {
    if (adding) {
      root.current?.focus({ preventScroll: true })
    }
  }, [adding])
  const allLibraries = new Map<string, number>()
  for (const tool of tools) {
    allLibraries.set(tool.library, (allLibraries.get(tool.library) ?? 0) + 1)
  }
  const visible = tools.filter((tool) => libraries.size === 0 || libraries.has(tool.library))
  if (sort) {
    visible.sort((a, b) => {
      const left = a[sort.key]
      const right = b[sort.key]
      if (left === '' || right === '') {
        return Number(left === '') - Number(right === '')
      }
      return (
        sort.direction *
        (typeof left === 'number' && typeof right === 'number'
          ? left - right
          : natural.compare(String(left), String(right)))
      )
    })
  }
  const available = visible.filter((tool) => !charged.has(tool.key))
  const pending = available
    .filter((tool) => draft?.has(tool.key))
    .map((tool) => ({
      key: tool.key,
      name: tool.name,
      price: parseToolPrice(draft?.get(tool.key) ?? shared),
    }))
  const total = pending.reduce((sum, tool) => sum + (tool.price ?? 0), 0)
  const valid = pending.length > 0 && pending.every((tool) => tool.price !== null)
  const toggleTools = (keys: ReadonlyArray<string>, on: boolean) => {
    setDraft((draft) => {
      const next = new Map(draft)
      for (const key of keys) {
        if (!on) {
          next.delete(key)
        } else if (!next.has(key)) {
          next.set(key, null)
        }
      }
      return next
    })
  }
  const submit = () => {
    if (valid && !saving) {
      add(pending.flatMap(({ price, ...tool }) => (price === null ? [] : [{ ...tool, price }])))
      setDraft(null)
    }
  }
  const heading = (key: SortKey, title: string) => (
    <button
      type="button"
      className="truncate rounded px-1 text-left hover:bg-gray-100 dark:hover:bg-zinc-800"
      onClick={() =>
        setSort(
          !sort || sort.key !== key
            ? { key, direction: 1 }
            : sort.direction === 1
              ? { key, direction: -1 }
              : null,
        )
      }
    >
      {title}
      {sort?.key === key ? (sort.direction === 1 ? ' ↑' : ' ↓') : ''}
    </button>
  )
  const allChecked = available.length > 0 && available.every((tool) => draft?.has(tool.key))
  const columns = adding
    ? 'grid-cols-[auto_3.75rem_minmax(0,1fr)_3.8rem_3.5rem]'
    : 'grid-cols-[1.25rem_minmax(0,1fr)_4.5rem_3.5rem]'
  return (
    // oxlint-disable-next-line jsx-a11y/no-static-element-interactions -- hears Escape and Enter from the controls inside it as they bubble up; it is no control itself
    <div
      ref={root}
      tabIndex={-1}
      className="flex min-h-0 flex-1 flex-col text-xs outline-none"
      onKeyDown={(event) => {
        if (event.key === 'Escape' && (filterOpen || adding)) {
          event.preventDefault()
          event.stopPropagation()
          if (filterOpen) {
            setFilterOpen(false)
          } else {
            setDraft(null)
          }
        } else if (
          event.key === 'Enter' &&
          adding &&
          !filterOpen &&
          event.target instanceof HTMLInputElement &&
          event.target.type !== 'checkbox'
        ) {
          event.preventDefault()
          submit()
        } else {
          onListKeyDown(event)
        }
      }}
    >
      <div
        className={`relative grid items-center gap-1 border-b border-gray-100 p-1.5 dark:border-zinc-800 ${columns}`}
      >
        {adding ? (
          <>
            <Checkbox
              name="select-visible-tools"
              aria-label="Select visible tools"
              checked={allChecked}
              indeterminate={!allChecked && pending.length > 0}
              disabled={available.length === 0}
              onChange={(on) =>
                toggleTools(
                  available.map((tool) => tool.key),
                  on,
                )
              }
            />
            <span>Price</span>
          </>
        ) : (
          <span />
        )}
        {heading('number', 'Tool')}
        <span className="flex items-center">
          {heading('library', 'Library')}
          <Tooltip tip="Filter by library">
            <button
              type="button"
              aria-label="Filter by library"
              aria-expanded={filterOpen}
              aria-pressed={libraries.size > 0}
              onClick={() => setFilterOpen(!filterOpen)}
            >
              <FunnelSimpleIcon weight={libraries.size > 0 ? 'fill' : 'regular'} />
            </button>
          </Tooltip>
        </span>
        {heading('seconds', 'Cut time')}
        {filterOpen ? (
          <div className="absolute right-2 top-full z-20 grid min-w-36 rounded-lg border border-gray-100 bg-white p-1 shadow-lg dark:border-zinc-700 dark:bg-zinc-900">
            {[...allLibraries].map(([library, count]) => (
              <label
                key={library}
                className="flex cursor-pointer items-center gap-2 rounded p-1.5 hover:bg-gray-100 dark:hover:bg-zinc-800"
              >
                <Checkbox
                  name={`library-${library}`}
                  aria-label={`${library || 'Unknown'} (${count})`}
                  checked={libraries.has(library)}
                  onChange={(on) => {
                    const next = new Set(libraries)
                    if (on) {
                      next.add(library)
                    } else {
                      next.delete(library)
                    }
                    filter(next)
                  }}
                />
                {library || 'Unknown'} ({count})
              </label>
            ))}
            <Button size="sm" variant="secondary" onClick={() => filter(new Set())}>
              Show all
            </Button>
          </div>
        ) : null}
      </div>
      <div className="min-h-0 flex-1 overflow-auto">
        {visible.map((tool) => {
          const saved = charged.get(tool.key)
          const ticked = draft?.has(tool.key)
          return (
            <div
              key={tool.key}
              className={`grid items-center gap-1 px-1.5 py-1 ${columns} ${lit.has(tool.key) ? 'bg-info/15' : ''}`}
            >
              {adding ? (
                <>
                  <Checkbox
                    name={`charge-${tool.key}`}
                    aria-label={`Charge for ${tool.name}`}
                    checked={!!saved || !!ticked}
                    disabled={!!saved}
                    onChange={(on) => toggleTools([tool.key], on)}
                  />
                  {saved ? (
                    <span>{money(saved.patch.unitPrice ?? 0, currency)}</span>
                  ) : ticked ? (
                    <Input
                      name={`price-${tool.key}`}
                      id={`price-${tool.key}`}
                      variant="secondary"
                      size="md"
                      textEnd
                      aria-label={`Price for ${tool.name}`}
                      inputMode="decimal"
                      className="h-5 min-w-0 text-gray dark:text-zinc-300"
                      value={draft.get(tool.key) ?? shared}
                      onChange={(event) => {
                        const raw = event.currentTarget.value
                        setDraft((old) => new Map(old).set(tool.key, raw))
                      }}
                    />
                  ) : (
                    <span />
                  )}
                </>
              ) : saved ? (
                <Tooltip tip="Go to line">
                  <button
                    type="button"
                    aria-label={`Go to line for ${tool.name}`}
                    onClick={() => reveal(saved.id)}
                  >
                    <CheckCircleIcon className="text-success" weight="fill" />
                  </button>
                </Tooltip>
              ) : (
                <span />
              )}
              <span className="flex min-w-0 items-center gap-1">
                <button
                  type="button"
                  {...SELECTING_ROW}
                  aria-pressed={selected === tool.key}
                  className="min-w-0 truncate text-left font-medium focus-visible:outline-info"
                  data-program-tool={tool.key}
                  onClick={() => pick(tool.key)}
                >
                  {tool.name}
                </button>
                {tool.outside ? (
                  <Tooltip tip="Outside tool library · not in your tool libraries">
                    <span role="img" aria-label="Outside tool library">
                      <WarningDiamondIcon className="text-orange-500" weight="fill" />
                    </span>
                  </Tooltip>
                ) : null}
              </span>
              <span className="truncate">{tool.library}</span>
              <span className="text-right tabular-nums">{formatDuration(tool.seconds)}</span>
            </div>
          )
        })}
      </div>
      {adding ? (
        <form
          className="flex flex-wrap items-center gap-1 border-t border-gray-100 p-1.5 dark:border-zinc-800"
          onSubmit={(event) => {
            event.preventDefault()
            submit()
          }}
        >
          <label className="flex items-center gap-1">
            {pending.length} tools at
            <Input
              name="shared-tool-price"
              id="shared-tool-price"
              variant="secondary"
              size="md"
              aria-label="Shared tool price"
              inputMode="decimal"
              className="h-5 w-14 text-gray dark:text-zinc-300"
              value={shared}
              onChange={(event) => {
                setShared(event.currentTarget.value)
                setDraft((old) => new Map([...(old?.keys() ?? [])].map((key) => [key, null])))
              }}
            />
          </label>
          <span className="mr-auto">= {money(total, currency)}</span>
          <Button size="sm" variant="secondary" onClick={() => setDraft(null)}>
            Cancel
          </Button>
          <Button type="submit" size="sm" variant="success" disabled={!valid || saving}>
            Add {pending.length}
          </Button>
        </form>
      ) : readOnly ? null : (
        <div className="border-t border-gray-100 p-1.5 dark:border-zinc-800">
          <Button
            variant="secondary"
            size="sm"
            disabled={saving || tools.every((tool) => charged.has(tool.key))}
            onClick={() => {
              setShared('')
              setDraft(new Map(selected && !charged.has(selected) ? [[selected, null]] : []))
            }}
          >
            Add tools to estimate…
          </Button>
        </div>
      )}
    </div>
  )
}
