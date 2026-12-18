import { defineConfig, type MarkdownRenderer } from 'vitepress'

/*
  The documentation site, published to GitHub Pages from the public repository
  (`pnpm docs:build`). Its pages are the Markdown files of `docs/`, which also read as plain
  Markdown on GitHub. A link that leaves `docs/` (`../compose.yaml`) works on GitHub as it is;
  on the site it points at the file in the repository instead.
*/

const REPOSITORY = 'https://github.com/toolpath/quoting'

const OUTSIDE_DOCS = '../'

// Where the site is served: GitHub Pages serves a project site under its repository's name.
const BASE = (process.env.DOCS_BASE ?? '/quoting/').replace(/\/?$/, '/')

const linksIntoRepository = (md: MarkdownRenderer): void => {
  const render = md.renderer.rules.link_open
  md.renderer.rules.link_open = (tokens, index, options, env, self) => {
    const token = tokens[index]
    const href = token?.attrGet('href')
    if (token && href?.startsWith(OUTSIDE_DOCS)) {
      token.attrSet('href', `${REPOSITORY}/blob/main/${href.slice(OUTSIDE_DOCS.length)}`)
    }
    return render
      ? render(tokens, index, options, env, self)
      : self.renderToken(tokens, index, options)
  }
}

export default defineConfig({
  title: 'Toolpath Quoting',
  description: 'CNC parts quoting from CAD files: an open-source quoting app for machine shops.',
  base: BASE,
  cleanUrls: true,
  // The guides tell people to open the app on their own machine (http://localhost:3000).
  ignoreDeadLinks: 'localhostLinks',
  lastUpdated: false,
  head: [
    [
      'link',
      {
        rel: 'icon',
        type: 'image/svg+xml',
        href: `${BASE}icon.svg`,
      },
    ],
  ],
  markdown: { config: linksIntoRepository },
  themeConfig: {
    logo: '/icon.svg',
    search: { provider: 'local' },
    nav: [
      { text: 'Guide', link: '/first-quote' },
      { text: 'Troubleshooting', link: '/troubleshooting' },
      { text: 'Run your own copy', link: '/getting-started' },
      { text: 'Toolpath API', link: 'https://developers.toolpath.com/' },
    ],
    sidebar: [
      {
        text: 'Using Quoting',
        items: [
          { text: 'Your first quote', link: '/first-quote' },
          { text: 'Quotes', link: '/quotes' },
          { text: 'A quote', link: '/quote' },
          { text: 'Plan Part', link: '/plan-part' },
          { text: 'Review Plan', link: '/review-plan' },
          { text: 'Estimate', link: '/estimate' },
          { text: 'The quote document', link: '/quote-document' },
          { text: "Your customer's page", link: '/customer-page' },
          { text: 'Statuses', link: '/statuses' },
        ],
      },
      {
        text: 'Setting up your shop',
        items: [
          { text: 'Customers', link: '/settings/customers' },
          { text: 'Account Settings', link: '/settings/account' },
          { text: 'Estimates', link: '/settings/estimates' },
          { text: 'Email Templates', link: '/settings/email-templates' },
          { text: 'Materials', link: '/settings/materials' },
          { text: 'Processes', link: '/settings/processes' },
          { text: 'Machines', link: '/settings/machines' },
          { text: 'Tool Libraries', link: '/settings/tool-libraries' },
          { text: 'Stock', link: '/settings/stock' },
          { text: 'Rules', link: '/settings/rules' },
        ],
      },
      {
        text: 'Help',
        items: [
          { text: 'Troubleshooting', link: '/troubleshooting' },
          { text: "Toolpath's hosted app", link: '/hosted' },
        ],
      },
      {
        text: 'Run your own copy',
        items: [
          { text: 'Getting started', link: '/getting-started' },
          { text: 'Configuration', link: '/configuration' },
          { text: 'Sign in to your own copy', link: '/sign-in' },
          { text: 'Storage and deployment', link: '/deployment' },
          { text: 'Development', link: '/development' },
        ],
      },
    ],
    socialLinks: [{ icon: 'github', link: REPOSITORY }],
    outline: [2, 3],
    footer: { message: 'Released under the MIT license.' },
  },
})
