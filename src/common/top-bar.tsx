import {
  BookOpenIcon,
  GearIcon,
  QuestionIcon,
  SignOutIcon,
  SignpostIcon,
  SquaresFourIcon,
} from '@phosphor-icons/react'
import { IconButton, Menu, Tooltip } from '@toolpath/ui'
import type { ComponentType, FC, Ref } from 'react'
import { Link, NavLink, useLocation } from 'react-router'
import { docsUrl, type DocsPlace } from '../docs/docs-links'
import { helpPlaceOf } from '../docs/help-page'
import type { SessionUser } from '../session'
import { LogoMark } from './logo-mark'
import { ThemeToggle } from './theme-toggle'
import { useTours } from './tours'

/** What a nav item looks like, at rest and when it is where you are. */
const itemClass = (current: boolean): string =>
  `flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-info/75 ${
    current
      ? 'bg-gray-50 text-gray-600 dark:bg-zinc-800 dark:text-zinc-100'
      : 'text-gray hover:bg-gray-50 dark:text-zinc-300 dark:hover:bg-zinc-800'
  }`

/** The mark beside each item's word — the same ones the dashboard's row of icons carried. */
const ItemIcon: FC<{ icon: ComponentType<{ className?: string; weight?: 'fill' }> }> = ({
  icon: Icon,
}) => <Icon className="size-3.5 shrink-0" weight="fill" />

/**
 * The `?`: a menu of two. "Tour this page" starts the page's tour, or says there is none (greyed,
 * its reason in the item); "Help for this page" opens its documentation in a new tab. Help's own,
 * and a full-window dialog's, which covers Help.
 */
export const HelpMenu: FC<{
  ref?: Ref<HTMLButtonElement>
  /** Starts the page's tour; null where the page offers none. */
  onStart: (() => void) | null
  /** Where the page's documentation is. */
  page: DocsPlace
}> = ({ ref, onStart, page }) => (
  <Menu>
    <Tooltip tip="Help">
      <Menu.Trigger
        nativeButton
        render={
          <IconButton {...(ref === undefined ? {} : { ref })} variant="muted" aria-label="Help">
            <QuestionIcon className="size-3.5" weight="bold" aria-hidden />
          </IconButton>
        }
      />
    </Tooltip>
    <Menu.Popover>
      <Menu.Item
        disabled={onStart === null}
        onClick={onStart ?? undefined}
        icon={<SignpostIcon weight="bold" className="size-3.5" aria-hidden />}
        description={onStart === null ? 'No tour for this page' : undefined}
      >
        Tour this page
      </Menu.Item>
      <Menu.Item
        onClick={() => window.open(docsUrl(page), '_blank', 'noopener,noreferrer')}
        icon={<BookOpenIcon weight="bold" className="size-3.5" aria-hidden />}
      >
        Help for this page
      </Menu.Item>
    </Menu.Popover>
  </Menu>
)

/**
 * Help, on every page: its tour and its documentation. Not drawn while tours are off (`TOURS`).
 */
export const HelpButton: FC = () => {
  const { enabled, offered, start, helpButton } = useTours()
  const { pathname } = useLocation()
  if (!enabled) {
    return null
  }
  return (
    <HelpMenu
      ref={helpButton}
      onStart={offered === null ? null : start}
      page={helpPlaceOf(pathname, offered)}
    />
  )
}

/** Who is signed in through the shop's own provider, and the way to sign them out. */
export interface Account {
  user: SessionUser | null
  onSignOut: () => void
}

/** Sign out, with who is signed in on its tooltip. */
const SignOutButton: FC<{ account: Account }> = ({ account: { user, onSignOut } }) => {
  const who = user?.email ?? user?.name
  return (
    <Tooltip tip={who ? `Sign out ${who}` : 'Sign out'}>
      <IconButton variant="muted" aria-label="Sign out" onClick={onSignOut}>
        <SignOutIcon className="size-3.5" weight="bold" aria-hidden />
      </IconButton>
    </Tooltip>
  )
}

/**
 * The bar across the top of every page: where in the app you are, and the things that belong to
 * the whole app rather than to any one page. It leads with the Toolpath mark, which goes home.
 *
 * The quotes, and Settings: the customers they are for, the business they are from, the email
 * templates they are sent with, and everything a part is quoted with — its tool libraries,
 * machines, materials, stock and rates.
 * Help and the theme live on the right, for the same reason they live here at all: they belong to
 * the app, not to the quote in front of you. Signing out is there too, where the app signs people
 * in through the shop's own provider (`account`); a deployment without sign-in has nothing to end.
 */
export const TopBar: FC<{ account?: Account }> = ({ account }) => (
  <header className="border-b border-gray-100 bg-white print:hidden dark:border-zinc-800 dark:bg-zinc-900">
    <nav
      aria-label="Main"
      className="flex h-12 w-full items-center justify-between gap-2 px-4 sm:px-6"
    >
      <div className="flex items-center gap-1">
        <Link
          to="/"
          aria-label="Toolpath home"
          className="mr-3 flex items-center gap-2 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-info/75"
        >
          <LogoMark className="size-6" />
          <span className="text-sm font-bold tracking-tight text-gray-600 dark:text-zinc-100">
            Toolpath
          </span>
        </Link>
        <NavLink to="/" end className={({ isActive }) => itemClass(isActive)}>
          <ItemIcon icon={SquaresFourIcon} />
          Dashboard
        </NavLink>
        <NavLink to="/settings" className={({ isActive }) => itemClass(isActive)}>
          <ItemIcon icon={GearIcon} />
          Settings
        </NavLink>
      </div>
      <div className="flex items-center gap-1">
        <HelpButton />
        <ThemeToggle />
        {account ? <SignOutButton account={account} /> : null}
      </div>
    </nav>
  </header>
)
