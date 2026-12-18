import { Link } from '@toolpath/ui'
import type { FC } from 'react'
import { docsUrl, type DocsPlace } from './docs-links'

/** Learn more: a place in the documentation, opened in a new tab. */
export const DocsLink: FC<{ place: DocsPlace }> = ({ place }) => (
  <Link href={docsUrl(place)} target="_blank" rel="noreferrer">
    Learn more
  </Link>
)
