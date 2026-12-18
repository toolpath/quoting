import type { Frame } from './frame'
import { isRecord } from '../quotes/offer/guards'

type Vector = { x: number; y: number; z: number }

/** Legacy cached boxes have no shape tag. */
export interface StockBox {
  shape?: 'box'
  lower: Vector
  upper: Vector
  frame: Frame
}

export interface StockCylinder {
  shape: 'cylinder'
  origin: Vector
  axis: Vector
  diameter: number
  length: number
}

export type EngineStock =
  | StockBox
  | StockCylinder
  | { input: Record<string, unknown>; resolved: StockBox | StockCylinder | null }

const isFiniteNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value)

const isPositiveLength = (value: unknown): value is number => isFiniteNumber(value) && value > 0

const isVector = (value: unknown): value is Vector =>
  isRecord(value) && isFiniteNumber(value.x) && isFiniteNumber(value.y) && isFiniteNumber(value.z)

const isFrame = (value: unknown): value is Frame =>
  isRecord(value) &&
  isVector(value.location) &&
  isVector(value.axis) &&
  isVector(value.refDirection)

const isStockCylinder = (
  geometry: Record<string, unknown>,
): geometry is Record<string, unknown> & StockCylinder =>
  geometry.shape === 'cylinder' &&
  isVector(geometry.origin) &&
  isVector(geometry.axis) &&
  Math.hypot(geometry.axis.x, geometry.axis.y, geometry.axis.z) > 0 &&
  isPositiveLength(geometry.diameter) &&
  isPositiveLength(geometry.length)

const isStockBox = (
  geometry: Record<string, unknown>,
): geometry is Record<string, unknown> & StockBox =>
  (geometry.shape === undefined || geometry.shape === 'box') &&
  isVector(geometry.lower) &&
  isVector(geometry.upper) &&
  isFrame(geometry.frame)

/** Read both Engine 1.21 responses and cached geometry from earlier releases. */
export const resolvedStock = (stock: unknown): StockBox | StockCylinder | null => {
  if (!isRecord(stock)) {
    return null
  }
  const candidate = 'resolved' in stock ? stock.resolved : stock
  if (!isRecord(candidate)) {
    return null
  }
  if (candidate.shape === 'cylinder') {
    return isStockCylinder(candidate) ? candidate : null
  }
  if (!isStockBox(candidate)) {
    return null
  }
  const size = [
    Math.abs(candidate.upper.x - candidate.lower.x),
    Math.abs(candidate.upper.y - candidate.lower.y),
    Math.abs(candidate.upper.z - candidate.lower.z),
  ]
  return size.every((value) => Number.isFinite(value) && value > 0) ? candidate : null
}
