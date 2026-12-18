import { Alert, Badge, HelpPopover, cn } from '@toolpath/ui'
import { useState, type FC } from 'react'
import {
  explicitToolLibraryApi,
  type ExplicitToolLibrarySummary,
  type ImplicitToolLibrarySummary,
} from '../api'
import { DocsLink } from '../docs/docs-link'
import { materialClassInfo } from '../common/materials'
import {
  SUMMARY_COLUMNS,
  columnSizes,
  type Bound,
  type SystemSizes,
} from '../common/tool-library-summary'
import {
  ExplicitToolLibraryTable,
  RenameToolLibraryModal,
  UploadToolLibraryButton,
  UploadToolLibraryModal,
} from './explicit-tool-libraries'
import { IMPLICIT_TOOL_LIBRARY_KIND } from './profile-kinds'
import { ProfileList, type ListColumn } from './profile-list'
import { useProfiles } from './use-profiles'

/** A default bound greyed, as the editor greys a blank field's placeholder. */
const BoundText: FC<{ bound: Bound; unit: boolean }> = ({ bound, unit }) => (
  <span className={cn(bound.isDefault ? 'text-gray-300 dark:text-zinc-500' : null)}>
    {bound.value}
    {unit ? bound.unit : null}
  </span>
)

/** `0.0313–0.5"`, `#80–2"`, `3"`, or Auto: one system's sizes on one line. */
const SizesLine: FC<{ sizes: SystemSizes }> = ({ sizes: { min, max } }) => {
  if (!min || !max) {
    const only = min ?? max
    return only ? (
      <BoundText bound={only} unit />
    ) : (
      <span className="text-gray-300 dark:text-zinc-500">Auto</span>
    )
  }
  return (
    <>
      {/* The unit once, at the end, where both ends share it. */}
      <BoundText bound={min} unit={min.unit !== max.unit} />–<BoundText bound={max} unit />
    </>
  )
}

const USE_WITH: ListColumn<ImplicitToolLibrarySummary> = {
  label: 'Use with',
  className: 'min-w-32',
  cell: (library) => (
    <>
      <span className="block text-gray-600 dark:text-zinc-100">
        {library.materialFamilies.length > 0
          ? library.materialFamilies
              .map((family) => materialClassInfo(family)?.label ?? family)
              .join(', ')
          : 'All materials'}
      </span>
      {library.isFallback || Object.keys(library.materialSettings).length > 0 ? (
        <span className="block text-xs text-gray-300 dark:text-zinc-400">
          {[
            library.isFallback ? 'Fallback' : null,
            Object.keys(library.materialSettings).length > 0 ? 'Own lists per material' : null,
          ]
            .filter(Boolean)
            .join(' · ')}
        </span>
      ) : null}
    </>
  ),
}

/** The types a library makes, by column name: "Face mill, Endmills, Drills, Taps". */
const TOOLS: ListColumn<ImplicitToolLibrarySummary> = {
  label: 'Tools',
  cell: (library) => {
    const on = SUMMARY_COLUMNS.filter(
      (column) => columnSizes(library.settings, column.families).length > 0,
    ).map((column) => column.label)
    return on.length > 0 ? (
      on.join(', ')
    ) : (
      <span className="text-gray-300 dark:text-zinc-500">No tools</span>
    )
  },
}

/** Which kind a library is: synthesized from settings here, or a shop's uploaded tools. */
const KIND: ListColumn<ImplicitToolLibrarySummary> = {
  label: 'Kind',
  cell: () => <Badge variant="secondary">Implicit</Badge>,
}

const COLUMNS = [KIND, USE_WITH, TOOLS]

const SYSTEM_LABELS = { inch: 'Inch', metric: 'Metric' } as const

/**
 * A library opened in the list: a line per tool type it makes, with its sizes in each system, and
 * the types it leaves out named once beneath.
 */
const ToolSizes: FC<{ library: ImplicitToolLibrarySummary }> = ({ library }) => {
  const rows = SUMMARY_COLUMNS.map((column) => ({
    label: column.label,
    sizes: columnSizes(library.settings, column.families),
  }))
  const on = rows.filter((row) => row.sizes.length > 0)
  const off = rows.filter((row) => row.sizes.length === 0).map((row) => row.label)
  return (
    <div className="space-y-2 text-sm">
      {on.length > 0 ? (
        <table className="tabular-nums">
          <thead>
            <tr className="text-left text-xs text-gray-300 dark:text-zinc-400">
              <th scope="col" className="py-1 pr-6 font-semibold">
                <span className="inline-flex items-center gap-1">
                  Tool type
                  {Object.keys(library.materialSettings).length > 0 ? (
                    <HelpPopover label="About these sizes">
                      A part in a material with its own tool list is planned with that list, not
                      these sizes. <DocsLink place="settings/tool-libraries#sizes" />
                    </HelpPopover>
                  ) : null}
                </span>
              </th>
              <th scope="col" className="py-1 pr-6 font-semibold">
                {SYSTEM_LABELS.inch}
              </th>
              <th scope="col" className="py-1 font-semibold">
                {SYSTEM_LABELS.metric}
              </th>
            </tr>
          </thead>
          <tbody>
            {on.map((row) => (
              <tr key={row.label}>
                <th
                  scope="row"
                  className="py-0.5 pr-6 text-left font-normal text-gray-600 dark:text-zinc-100"
                >
                  {row.label}
                </th>
                {(['inch', 'metric'] as const).map((system) => {
                  const sizes = row.sizes.find((entry) => entry.system === system)
                  return (
                    <td key={system} className="whitespace-nowrap py-0.5 pr-6">
                      {sizes ? (
                        <SizesLine sizes={sizes} />
                      ) : (
                        <span className="text-gray-300 dark:text-zinc-500">—</span>
                      )}
                    </td>
                  )
                })}
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
      {off.length > 0 ? (
        <p className="text-xs text-gray-300 dark:text-zinc-400">Off: {off.join(', ')}</p>
      ) : null}
    </div>
  )
}

/**
 * Tool libraries of both kinds, a table each. The shop's uploaded Fusion libraries first, each its
 * latest version's file, size, date and tool count; then the implicit ones: what each is for and the
 * tool types it makes, opening onto the sizes of each type in each system — the shop's own bounds in
 * full, a blank one's default greyed, as the editor shows them. An implicit row's name opens the editor; an
 * uploaded one is renamed, given a new version or deleted from its menu.
 */
export const ToolLibraryList: FC = () => {
  const explicit = useProfiles(explicitToolLibraryApi.list)
  const [uploading, setUploading] = useState(false)
  const [renaming, setRenaming] = useState<ExplicitToolLibrarySummary | null>(null)
  return (
    <>
      {explicit.error ? (
        <Alert variant="danger" className="mb-2">
          {explicit.error}
        </Alert>
      ) : null}
      <ProfileList
        kind={IMPLICIT_TOOL_LIBRARY_KIND}
        columns={COLUMNS}
        expand={(library) => <ToolSizes library={library} />}
        actions={<UploadToolLibraryButton onClick={() => setUploading(true)} />}
        before={<ExplicitToolLibraryTable state={explicit} onRename={setRenaming} />}
      />
      {uploading ? (
        <UploadToolLibraryModal
          onUploaded={() => {
            setUploading(false)
            explicit.reload()
          }}
          onClose={() => setUploading(false)}
        />
      ) : null}
      {renaming ? (
        <RenameToolLibraryModal
          library={renaming}
          onRenamed={() => {
            setRenaming(null)
            explicit.reload()
          }}
          onClose={() => setRenaming(null)}
        />
      ) : null}
    </>
  )
}
