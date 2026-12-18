import { Pagination } from '@toolpath/ui'
import type { FC } from 'react'
import { useSearchParams } from 'react-router'

interface Props {
  page: number
  pageCount: number
  pageSize: number
  total: number
}

/**
 * The footer under a listing. Page one clears `?page=` rather than writing `page=1`, so the
 * default URL stays canonical, and nothing renders while the listing fits on one page.
 */
export const Paginated: FC<Props> = ({ page, pageCount, pageSize, total }) => {
  const [, setSearchParams] = useSearchParams()

  if (total === 0 || pageCount <= 1) {
    return null
  }

  const goTo = (next: number) => {
    setSearchParams((previous) => {
      const params = new URLSearchParams(previous)
      if (next <= 1) {
        params.delete('page')
      } else {
        params.set('page', String(next))
      }
      return params
    })
  }

  return (
    <div className="mt-4 flex items-center justify-center px-1 text-sm text-gray dark:text-zinc-400">
      <Pagination
        page={page}
        pagination={{ totalPages: pageCount, perPage: pageSize }}
        onClick={goTo}
      />
    </div>
  )
}
