import { CaretDownIcon, CaretUpIcon, XIcon } from '@phosphor-icons/react'
import { Badge, Button, Combobox, HelpPopover, IconButton } from '@toolpath/ui'
import type { FC, ReactNode } from 'react'
import type { ExplicitToolLibrarySummary, ImplicitToolLibrarySummary } from '../api'
import { FAMILY_LABELS } from '../common/implicit-tool-libraries'
import { dropdownProps } from '../common/modal'
import { DocsLink } from '../docs/docs-link'
import { describeToolSettings } from './profile-descriptions'
import { addLibrary, removeLibrary, swapLibraries, type ToolCrib } from '@toolpath/quoting/inputs'
import { materialClassInfo } from '../common/materials'
import { Note } from '../common/note'
import { toolCountLabel } from './explicit-tool-libraries'
import { cribView, updateVersion } from './part-inputs'
import type { ProfilesState } from './use-profiles'

/** What a part's crib of no library says. */
export const EMPTY_CRIB = 'No tool library. Add at least one to plan this part with.'

/** One library's row in a crib's list. */
export const CRIB_ROW =
  'flex items-center gap-2 rounded-md border border-gray-100 px-2 py-1.5 dark:border-zinc-800'

/** A library the crib offers to add, of either kind. */
type Offer =
  | { kind: 'explicit'; library: ExplicitToolLibrarySummary }
  | { kind: 'implicit'; library: ImplicitToolLibrarySummary; suits: boolean }

/**
 * A part's tool crib: the tool libraries it draws its tools from, in priority order — each pass
 * uses the first library with a tool for it, so the order decides whose tools cut what. The shop's
 * uploaded libraries come first, in a list of their own, then the implicit ones, numbered on across
 * both; each moves up or down within its own list only, so no synthesized library is ever tried
 * before the shop's own tools. An uploaded library is held at the version it was added at, until
 * someone updates it to the latest here; one since deleted is left unlisted, and every edit sends
 * the crib without it, as the server would drop it then anyway. Add from the workspace's libraries,
 * uploaded ones first — an uploaded one at its latest version — until the crib holds as many as a
 * crib may. Below, the families none of them supply — which the Engine still makes as part of the
 * first library, at its own settings in the system the crib works in — or, with uploaded libraries,
 * the fallback library tried last for what they cannot do, so a shop sees what it has not described
 * rather than finding out from a quote.
 *
 * The one crib control: the single-part fields draw it inline and the upload table in a cell's
 * popover, so both offer the same libraries in the same order (`cribView`). Every library is
 * offered whatever the material, those meant for another saying so. The last one can be removed;
 * an empty crib is refused when the part is uploaded or saved (`missingPartInput`), not refilled.
 */
export const ToolCribPicker: FC<{
  crib: ToolCrib
  /**
   * The workspace's implicit tool libraries, loaded by the fields around it, which also need them.
   */
  libraries: ProfilesState<ImplicitToolLibrarySummary>
  /** The workspace's uploaded tool libraries, loaded likewise. */
  explicitLibraries: ProfilesState<ExplicitToolLibrarySummary>
  /** The part's material family, which orders the libraries offered and warns of the rest. */
  materialFamily: string | null
  disabled: boolean
  onChange: (next: ToolCrib) => void
  /** Names what the crib belongs to in its controls' labels, where several are on one page. */
  partName?: string
  /** What an empty crib says; omitted, that a part needs a library to be planned with. */
  emptyMessage?: string
  /** A control at the end of its label's line: a folder's Use part's. */
  labelAction?: ReactNode | undefined
}> = ({
  crib,
  libraries,
  explicitLibraries,
  materialFamily,
  disabled,
  onChange,
  partName,
  emptyMessage = EMPTY_CRIB,
  labelAction,
}) => {
  const loading = libraries.loading || explicitLibraries.loading
  const error = libraries.error ?? explicitLibraries.error
  const { explicitAttached, sent, explicitOffered, attached, offered, uncovered, fallback, units } =
    cribView(libraries.profiles, crib, materialFamily, explicitLibraries.profiles, {
      implicit: !libraries.loading && !libraries.error,
      explicit: !explicitLibraries.loading && !explicitLibraries.error,
    })
  const retry = () => [libraries, explicitLibraries].forEach((each) => each.error && each.reload())
  const of = partName ? ` for ${partName}` : ''
  // A deleted library's entry is planned with until the crib is changed, but not listed; an edit
  // sends the crib without it (`sent`).
  const listed = explicitAttached.filter(({ library }) => !library.deleted)
  const count = listed.length + attached.length
  const offers: Array<Offer> = [
    ...explicitOffered.map((library) => ({ kind: 'explicit' as const, library })),
    ...offered.map(({ library, suits }) => ({ kind: 'implicit' as const, library, suits })),
  ]

  /**
   * One entry's row: its place, its library's name and what it holds, any action of its own, and
   * the controls of its list — each by the entry's id, which for an uploaded library is a version's.
   */
  const row = (
    id: string,
    name: string,
    detail: ReactNode,
    place: number,
    group: ReadonlyArray<string>,
    index: number,
    action: ReactNode = null,
  ) => (
    <li key={id} className={CRIB_ROW}>
      {count > 1 ? (
        <span className="w-4 shrink-0 text-center text-xs tabular-nums text-gray-300 dark:text-zinc-400">
          {place}
        </span>
      ) : null}
      <div className="min-w-0 flex-1">
        <div className="truncate text-gray-600 dark:text-zinc-100">{name}</div>
        {detail}
      </div>
      {action}
      {group.length > 1 ? (
        <>
          <IconButton
            variant="muted"
            aria-label={`Move ${name} up${of}`}
            disabled={disabled || index === 0}
            onClick={() => onChange(swapLibraries(sent, id, group[index - 1]!))}
          >
            <CaretUpIcon />
          </IconButton>
          <IconButton
            variant="muted"
            aria-label={`Move ${name} down${of}`}
            disabled={disabled || index === group.length - 1}
            onClick={() => onChange(swapLibraries(sent, id, group[index + 1]!))}
          >
            <CaretDownIcon />
          </IconButton>
        </>
      ) : null}
      <IconButton
        variant="muted"
        aria-label={`Remove ${name}${of}`}
        disabled={disabled}
        onClick={() => onChange(removeLibrary(sent, id))}
      >
        <XIcon />
      </IconButton>
    </li>
  )

  return (
    <div className="text-sm text-gray dark:text-zinc-300">
      <div className="flex items-center gap-1">
        Tool Crib
        {count > 1 ? (
          <HelpPopover label="About library order" popupProps={dropdownProps}>
            Libraries are in priority order: each operation uses the first one with a tool for it.
            Uploaded libraries always come first.{' '}
            <DocsLink place="settings/tool-libraries#library-order" />
          </HelpPopover>
        ) : null}
        {labelAction === undefined ? null : <span className="ml-auto">{labelAction}</span>}
      </div>
      {error ? (
        <Note kind="failed" className="mt-1" action={{ label: 'Retry', onClick: retry }}>
          {error}
        </Note>
      ) : null}
      {!loading && crib.length === 0 ? (
        <Note kind="attention" className="mt-1 text-xs" docs="settings/tool-libraries">
          {emptyMessage}
        </Note>
      ) : null}
      {listed.length > 0 ? (
        <ol aria-label={`Uploaded tool libraries${of}`} className="mt-1 space-y-1">
          {listed.map(({ library, version }, index) =>
            row(
              version.id,
              library.name,
              <div className="flex items-center gap-1.5 text-xs text-gray-300 dark:text-zinc-400">
                <FusionBadge />
                <span className="truncate">
                  v{version.number} · {toolCountLabel(version.toolCount)}
                </span>
              </div>,
              index + 1,
              listed.map((each) => each.version.id),
              index,
              library.latest.number > version.number ? (
                <Button
                  variant="secondary"
                  size="sm"
                  aria-label={`Update ${library.name} to version ${library.latest.number}${of}`}
                  disabled={disabled}
                  onClick={() => onChange(updateVersion(sent, version.id, library.latest.id))}
                >
                  Update to v{library.latest.number}
                </Button>
              ) : null,
            ),
          )}
        </ol>
      ) : null}
      {attached.length > 0 ? (
        <ol aria-label={`Implicit tool libraries${of}`} className="mt-1 space-y-1">
          {attached.map(({ library, suits }, index) =>
            row(
              library.id,
              library.name,
              <>
                <div className="truncate text-xs text-gray-300 dark:text-zinc-400">
                  {describeToolSettings(library.settings)}
                </div>
                {suits ? null : <MeantFor profile={library} />}
              </>,
              listed.length + index + 1,
              attached.map((each) => each.library.id),
              index,
            ),
          )}
        </ol>
      ) : null}
      {offers.length > 0 ? (
        <div className="mt-2">
          <Combobox<Offer>
            items={offers}
            value={null}
            onValueChange={(offer) => {
              if (offer) {
                onChange(
                  offer.kind === 'explicit'
                    ? addLibrary(sent, offer.library.latest.id, 'explicit')
                    : addLibrary(sent, offer.library.id),
                )
              }
            }}
            // Typed as the kit has them, but the combobox hands over null where nothing is chosen.
            itemToStringLabel={(offer: Offer | null) => offer?.library.name ?? ''}
            itemToStringValue={(offer: Offer | null) => offer?.library.id ?? ''}
            isItemEqualToValue={(a: Offer | null, b: Offer | null) =>
              a?.library.id === b?.library.id
            }
            disabled={disabled || loading}
            size="lg"
            variant="secondary"
          >
            <Combobox.Button placeholder="Add a tool library" />
            <Combobox.Input placeholder="Search tool libraries…" />
            <Combobox.Popover>
              <Combobox.List>
                {(offer: Offer) => (
                  <Combobox.Item key={offer.library.id} value={offer}>
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate">{offer.library.name}</span>
                        {offer.kind === 'explicit' ? <FusionBadge /> : null}
                      </div>
                      {offer.kind === 'implicit' && !offer.suits ? (
                        <MeantFor profile={offer.library} />
                      ) : null}
                    </div>
                  </Combobox.Item>
                )}
              </Combobox.List>
              <Combobox.Empty>No tool libraries found.</Combobox.Empty>
            </Combobox.Popover>
          </Combobox>
        </div>
      ) : null}
      {!loading && fallback ? (
        <Note kind="hint" className="mt-2">
          {fallback.name}, the fallback library, is tried last, for tools these libraries lack.
        </Note>
      ) : null}
      {!loading && attached.length > 0 && uncovered.length > 0 ? (
        <Note kind="hint" className="mt-2">
          No library here supplies {uncovered.map((family) => FAMILY_LABELS[family]).join(', ')}:
          sizes come from the defaults of {attached[0]!.library.name}, in{' '}
          {units === 'mm' ? 'metric' : 'inch'} units
          {uncovered.includes('drill') ? ' (drills in both)' : ''}.
        </Note>
      ) : null}
    </div>
  )
}

/** What marks an uploaded library: a Fusion export. */
const FusionBadge: FC = () => (
  <Badge size="sm" variant="info">
    Fusion
  </Badge>
)

/** Which materials a library not meant for the part's is meant for, as a note. */
const MeantFor: FC<{ profile: ImplicitToolLibrarySummary }> = ({ profile }) => (
  <Note kind="attention" className="text-xs">
    <span className="block truncate">
      Meant for{' '}
      {profile.materialFamilies
        .map((family) => materialClassInfo(family)?.label ?? family)
        .join(', ')}
    </span>
  </Note>
)
