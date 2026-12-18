import { asPartStage, type PartStage } from '@toolpath/quoting'

/**
 * How `parts.stage` is read and written: the one place a stage is minted from the database. A
 * stored value outside the four stages reads as Plan Part on every read of the row, so every
 * gate, standing and event sees the same stage (the column's TypeORM transformer, in
 * `entities/part.ts`).
 */
export const PART_STAGE_COLUMN = {
  from: (value: string): PartStage => asPartStage(value),
  to: (value: PartStage): string => value,
}
