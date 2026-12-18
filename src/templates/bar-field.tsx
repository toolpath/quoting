import type { ReactNode } from 'react'

/** A labeled field in a toolbar panel, such as the link bar or the color picker. */
export const BarField = ({
  id,
  label,
  children,
}: {
  id: string
  label: string
  children: ReactNode
}) => (
  <div className="min-w-0">
    <label htmlFor={id} className="text-xs">
      {label}
    </label>
    <div className="mt-1">{children}</div>
  </div>
)
