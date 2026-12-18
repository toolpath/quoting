import { CalculatorIcon, CubeIcon, GearSixIcon, type Icon } from '@phosphor-icons/react'
import type { FC } from 'react'
import { Link } from 'react-router'
import type { PartSummary } from '../api'

/**
 * What a part is quoted with, as applied: its material on the first line (a cube) — which names
 * the feeds-and-speeds chart and prices the stock — and its machine on the second (a gear), which
 * bounds the spindle and says how long a tool change takes. Read here, never changed: they are the
 * plan's inputs, edited on the part's Plan page with the rest of the plan and applied with it, so
 * each line links to the part's Plan page (`href`). The third (a calculator) is the estimate profile
 * it is priced at — its own, else its quote's — linking to its Estimate page, where that is chosen.
 */
export const PartProfilesCell: FC<{
  part: Pick<PartSummary, 'name' | 'material' | 'machineProfileName' | 'estimateProfileName'>
  /** The part's Plan page, where its inputs are changed. */
  href: string
  /** The part's Estimate page, where its estimate profile is chosen. */
  estimateHref: string
}> = ({ part, href, estimateHref }) => (
  <>
    <ProfileLine
      kind="Material"
      partName={part.name}
      Icon={CubeIcon}
      name={part.material}
      href={href}
      page="plan"
    />
    <ProfileLine
      kind="Machine"
      partName={part.name}
      Icon={GearSixIcon}
      name={part.machineProfileName}
      href={href}
      page="plan"
    />
    <ProfileLine
      kind="Estimate profile"
      partName={part.name}
      Icon={CalculatorIcon}
      name={part.estimateProfileName}
      blank="Built-in rates"
      href={estimateHref}
      page="estimate"
    />
  </>
)

/** One line of the cell: the profile's name, a link to where it is changed. Every line alike. */
const ProfileLine: FC<{
  kind: string
  partName: string
  Icon: Icon
  name: string | null
  /** What it says where there is none. */
  blank?: string
  href: string
  /** The part's page it is changed on. */
  page: 'plan' | 'estimate'
}> = ({ kind, partName, Icon: KindIcon, name, blank = `No ${kind.toLowerCase()}`, href, page }) => (
  <Link
    to={href}
    aria-label={`${kind} for ${partName}: ${name ?? 'none'}. Changed on the part’s ${page}`}
    title={`${kind}: ${name ?? 'none'}`}
    className="flex w-full min-w-0 items-center gap-1.5 rounded px-2 py-0.5 text-left text-xs leading-5 hover:bg-gray-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-info/75 dark:hover:bg-zinc-800"
  >
    <KindIcon className="size-3.5 shrink-0 text-gray-300 dark:text-zinc-400" aria-hidden />
    <span
      className={`min-w-0 truncate ${
        name ? 'text-gray-600 dark:text-zinc-100' : 'text-gray-300 dark:text-zinc-400'
      }`}
    >
      {name ?? blank}
    </span>
  </Link>
)
