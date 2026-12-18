import { HelpPopover } from '@toolpath/ui'
import type { FC, KeyboardEvent, ReactNode } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { BusinessProfile } from '../account/business'
import { Page } from '../common/page'
import { DocsLink } from '../docs/docs-link'
import { tourAnchor, useOfferTour, type PageTourStep } from '../common/tours'
import { CustomerTable } from '../quotes/customer-table'
import { TemplateManager } from '../templates/template-manager'
import { DFM_RULE_SET_KIND, PROCESS_KIND, STOCK_KIND } from './profile-kinds'
import { ProfileList } from './profile-list'
import { ToolLibraryList } from './tool-library-list'
import { EstimateProfileTable, MachineProfileTable, MaterialTable } from './profile-tables'
import {
  pageForKey,
  SETTINGS_SECTIONS,
  settingsPageFor,
  type SettingsNavPage,
  type SettingsPageName,
} from './settings-pages'

/** Settings' tour, down the nav: the pages that shape what a quote says and how a part is priced. */
const SETTINGS_TOUR: ReadonlyArray<PageTourStep> = [
  {
    id: 'account',
    anchor: tourAnchor('settings-account'),
    title: 'Account Settings',
    body: 'What you enter here heads every quote. The currency is every rate, material price and total.',
    side: 'right',
    docs: 'settings/account',
  },
  {
    id: 'estimates',
    anchor: tourAnchor('settings-estimates'),
    title: 'Estimates',
    body: 'Each new quote picks a profile: its rates, lead times and email template. Changes to a shared profile apply to the quotes using it.',
    side: 'right',
    docs: 'settings/estimates',
  },
  {
    id: 'email-templates',
    anchor: tourAnchor('settings-email-templates'),
    title: 'Email Templates',
    body: 'The emails quotes are sent with. Each estimate profile names the one its quotes use.',
    side: 'right',
    docs: 'settings/email-templates',
  },
  {
    id: 'processes',
    anchor: tourAnchor('settings-processes'),
    title: 'Processes',
    body: 'A part starts with a process: a material, machine, tool crib, stock and rules. Editing one leaves parts already uploaded as they are.',
    side: 'right',
    docs: 'settings/processes',
  },
  {
    id: 'tool-libraries',
    anchor: tourAnchor('settings-tool-libraries'),
    title: 'Tool Libraries',
    body: 'The tools parts are planned with. A feature that no tool in a part’s crib fits is left out of the plan.',
    side: 'right',
    docs: 'settings/tool-libraries',
  },
]

/** A side-nav entry, at rest and when it is the page shown — the top bar's look, stacked. */
const itemClass = (current: boolean): string =>
  `block rounded-lg px-2.5 py-1.5 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-info/75 ${
    current
      ? 'bg-white font-semibold text-gray-600 shadow-xs dark:bg-zinc-800 dark:text-zinc-100'
      : 'text-gray hover:bg-white dark:text-zinc-300 dark:hover:bg-zinc-800'
  }`

/**
 * Links rather than tabs: each page is its own address, so a link can land on the one it means and
 * a reload keeps the reader where they were. The kit's tabs only run across, and headed groups
 * need to run down.
 *
 * It reads as one list from the keyboard, as a settings sidebar does: Tab lands on the page shown
 * and leaves for its content, and the arrow keys (Home and End too) walk the pages across the
 * groups and the pages nested beneath others, opening each as it is reached.
 */
export const SettingsNav: FC<{ current: SettingsPageName }> = ({ current }) => {
  const navigate = useNavigate()

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) {
      return
    }
    const next = pageForKey(event.key, current)
    if (!next) {
      return
    }
    event.preventDefault()
    void navigate(`/settings/${next}`)
    event.currentTarget.querySelector<HTMLElement>(`[data-page="${next}"]`)?.focus()
  }

  return (
    // oxlint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- the arrow keys move between the pages' links as their keydown bubbles up to the nav; the nav is no control itself
    <nav aria-label="Settings" className="w-full shrink-0 space-y-5 sm:w-48" onKeyDown={onKeyDown}>
      {SETTINGS_SECTIONS.map((section) => (
        <div key={section.label}>
          <h2 className="mb-1 px-2.5 text-xs font-semibold uppercase tracking-wide text-gray-300 dark:text-zinc-500">
            {section.label}
          </h2>
          <NavPages pages={section.pages} current={current} />
        </div>
      ))}
    </nav>
  )
}

/** A group's pages, each with the pages beneath it indented on a guide line. */
const NavPages: FC<{
  pages: ReadonlyArray<SettingsNavPage>
  current: SettingsPageName
  nested?: boolean
}> = ({ pages, current, nested = false }) => (
  <ul
    className={
      nested
        ? 'ml-4 mt-0.5 space-y-0.5 border-l border-gray-200 pl-1.5 dark:border-zinc-700'
        : 'space-y-0.5'
    }
  >
    {pages.map(({ value, label, children }) => (
      <li key={value}>
        <Link
          to={`/settings/${value}`}
          data-page={value}
          data-tour={`settings-${value}`}
          tabIndex={value === current ? 0 : -1}
          aria-current={value === current ? 'page' : undefined}
          className={itemClass(value === current)}
        >
          {label}
        </Link>
        {children ? <NavPages pages={children} current={current} nested /> : null}
      </li>
    ))}
  </ul>
)

const CONTENT: Record<SettingsPageName, () => ReactNode> = {
  customers: () => <CustomerTable />,
  account: () => <BusinessProfile />,
  'email-templates': () => (
    <section className="rounded-xl border border-gray-100 bg-white p-6 dark:border-zinc-800 dark:bg-zinc-900">
      <TemplateManager />
    </section>
  ),
  processes: () => (
    <ProfileList
      kind={PROCESS_KIND}
      lead={
        <span className="flex items-center gap-1 text-sm font-semibold text-gray-600 dark:text-zinc-100">
          Processes
          <HelpPopover label="About processes" size="sm">
            A part starts with its process’s material, machine, tool crib, stock and rules, and can
            still change any of them. Editing a process leaves parts already uploaded as they are.{' '}
            <DocsLink place="settings/processes" />
          </HelpPopover>
        </span>
      }
    />
  ),
  'tool-libraries': () => <ToolLibraryList />,
  machines: () => <MachineProfileTable />,
  materials: () => <MaterialTable />,
  stock: () => <ProfileList kind={STOCK_KIND} />,
  estimates: () => <EstimateProfileTable />,
  'dfm-flags': () => (
    <ProfileList
      kind={DFM_RULE_SET_KIND}
      lead={
        <span className="flex items-center gap-1 text-sm font-semibold text-gray-600 dark:text-zinc-100">
          Rule sets
          <HelpPopover label="About rule sets">
            Features, tools and operations that break a rule are flagged in each part’s summary. A
            part is checked against the sets chosen for it that still exist, else every set. Only
            rules for the part’s material, or for no material, apply.{' '}
            <DocsLink place="settings/rules#rule-sets" />
          </HelpPopover>
        </span>
      }
    />
  ),
}

/**
 * Settings: everything that outlives any one quote.
 *
 * Business: the customers quotes are for, the business they are from and paid to (Account
 * Settings), the shop's rates (Estimates, each naming the email template its quotes are sent
 * with), and those templates. Shop Toolbox: materials, the family a part machines as and what its
 * stock costs. Process: processes, what a part starts with, and beneath them what each is made of —
 * machines say how fast the spindle turns and how long a tool change takes; tool libraries how its
 * tools are synthesized, and a crib lists the ones it draws on; stock the blank it is cut from; DFM
 * flags which features and tools a part's summary calls out — by set, some of them the default,
 * and by material.
 */
export const SettingsPage: FC = () => {
  const page = settingsPageFor(useParams().kind)
  useOfferTour('settings', SETTINGS_TOUR, true)

  return (
    <Page title="Settings" wide={page === 'estimates'}>
      <div className="flex flex-col gap-6 sm:flex-row sm:items-start">
        <SettingsNav current={page} />
        {/* Keyed by page: several pages are the same list component, and without it one would
            open showing the last one's rows and dialogs until its own had loaded. */}
        <div key={page} className="min-w-0 flex-1">
          {CONTENT[page]()}
        </div>
      </div>
    </Page>
  )
}
