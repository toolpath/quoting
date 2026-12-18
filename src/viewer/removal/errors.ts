/** Retry at lower sampling quality only for resource limits, never for invalid provenance/geometry. */
export class RemovalBudgetError extends Error {
  readonly reason: 'capacity' | 'shared-room'
  constructor(message: string, reason: 'capacity' | 'shared-room' = 'capacity') {
    super(message)
    this.reason = reason
  }
}
