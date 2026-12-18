import type { FC, ReactNode } from 'react'

/** A top-level page: its title, then its content, in one scrolling column of readable width. */
export const Page: FC<{ title: string; wide?: boolean; children: ReactNode }> = ({
  title,
  wide = false,
  children,
}) => (
  <div className="h-full overflow-y-auto">
    <div className={`mx-auto w-full px-6 py-10 ${wide ? 'max-w-[84rem]' : 'max-w-5xl'}`}>
      <h1 className="mb-4 text-lg font-bold text-gray-600 dark:text-zinc-50">{title}</h1>
      {children}
    </div>
  </div>
)
