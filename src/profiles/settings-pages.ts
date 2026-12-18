/**
 * Settings in three groups. Business is who the shop is and who it quotes for, what it charges, and
 * how its quotes read; Shop Toolbox is the materials a part is cut from; Process is what a part
 * starts with — processes, and beneath them what each is made of: the machine it runs on, the tools
 * it is cut with, the stock it starts as, and what is worth a second look.
 *
 * A page may have pages beneath it (`children`), listed indented under it. Every page is its own
 * address either way, and the arrow keys walk them all in the order they are listed.
 */
export const SETTINGS_SECTIONS = [
  {
    label: 'Business',
    pages: [
      { value: 'customers', label: 'Customers' },
      { value: 'account', label: 'Account Settings' },
      { value: 'estimates', label: 'Estimates' },
      { value: 'email-templates', label: 'Email Templates' },
    ],
  },
  {
    label: 'Shop Toolbox',
    pages: [{ value: 'materials', label: 'Materials' }],
  },
  {
    label: 'Process',
    pages: [
      {
        value: 'processes',
        label: 'Processes',
        children: [
          { value: 'machines', label: 'Machines' },
          { value: 'tool-libraries', label: 'Tool Libraries' },
          { value: 'stock', label: 'Stock' },
          { value: 'dfm-flags', label: 'Rules' },
        ],
      },
    ],
  },
] as const

/** The addresses of a page and of every page beneath it. */
type PageValues<Page> = Page extends { value: infer Value; children: ReadonlyArray<infer Child> }
  ? Value | PageValues<Child>
  : Page extends { value: infer Value }
    ? Value
    : never

export type SettingsPageName = PageValues<(typeof SETTINGS_SECTIONS)[number]['pages'][number]>

/** A page of the nav, and the pages listed beneath it. */
export interface SettingsNavPage {
  value: SettingsPageName
  label: string
  children?: ReadonlyArray<SettingsNavPage>
}

/** A page, then the pages beneath it, depth-first: the order they are listed in. */
const withChildren = (page: SettingsNavPage): Array<SettingsNavPage> => [
  page,
  ...(page.children ?? []).flatMap(withChildren),
]

/** Every page, top to bottom across the groups: the order the arrow keys walk. */
export const SETTINGS_PAGES: ReadonlyArray<SettingsPageName> = SETTINGS_SECTIONS.flatMap(
  (section): ReadonlyArray<SettingsNavPage> => section.pages,
)
  .flatMap(withChildren)
  .map((page) => page.value)

/** Where Settings opens: the first page of the first group. */
export const DEFAULT_SETTINGS_PAGE: SettingsPageName = 'customers'

/** The page a `/settings/:kind` address names, or the default for none or one that isn't a page. */
export const settingsPageFor = (kind: string | undefined): SettingsPageName =>
  SETTINGS_PAGES.find((page) => page === kind) ?? DEFAULT_SETTINGS_PAGE

/** The page a key moves to from `current`, or null for a key the nav leaves alone. */
export const pageForKey = (key: string, current: SettingsPageName): SettingsPageName | null => {
  const index = SETTINGS_PAGES.indexOf(current)
  switch (key) {
    case 'ArrowDown':
      return SETTINGS_PAGES[(index + 1) % SETTINGS_PAGES.length]!
    case 'ArrowUp':
      return SETTINGS_PAGES[(index - 1 + SETTINGS_PAGES.length) % SETTINGS_PAGES.length]!
    case 'Home':
      return SETTINGS_PAGES[0]!
    case 'End':
      return SETTINGS_PAGES[SETTINGS_PAGES.length - 1]!
    default:
      return null
  }
}
