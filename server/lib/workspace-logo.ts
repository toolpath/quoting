import { decode as decodeJpeg } from 'jpeg-js'
import { PNG } from 'pngjs'
import { Workspace } from '../data/entities/workspace'

const MAX_PIXELS = 16_000_000
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

/** Decode the full image before retaining it for later email and PDF rendering. */
export const validLogoBytes = (mime: string, bytes: Buffer): boolean => {
  try {
    if (mime === 'image/png') {
      if (
        bytes.length < 33 ||
        !bytes.subarray(0, 8).equals(PNG_SIGNATURE) ||
        bytes.readUInt32BE(8) !== 13 ||
        bytes.toString('ascii', 12, 16) !== 'IHDR'
      ) {
        return false
      }
      const width = bytes.readUInt32BE(16)
      const height = bytes.readUInt32BE(20)
      if (width === 0 || height === 0 || width * height > MAX_PIXELS) {
        return false
      }
      const decoded = PNG.sync.read(bytes, { checkCRC: true })
      return decoded.width === width && decoded.height === height
    }
    if (mime === 'image/jpeg') {
      const decoded = decodeJpeg(bytes, {
        useTArray: true,
        tolerantDecoding: false,
        maxResolutionInMP: 16,
        maxMemoryUsageInMB: 128,
      })
      return decoded.width > 0 && decoded.height > 0 && decoded.width * decoded.height <= MAX_PIXELS
    }
  } catch (_error) {
    return false
  }
  return false
}

/** The image column is excluded from routine organization lookups. */
export const workspaceWithLogo = async (workspaceId: string): Promise<Workspace | null> =>
  Workspace.createQueryBuilder('workspace')
    .addSelect('workspace.logoBytes')
    .where('workspace.id = :workspaceId', { workspaceId })
    .getOne()

export const logoDataUrl = (
  workspace: Pick<Workspace, 'logoMime' | 'logoBytes'>,
): string | undefined =>
  workspace.logoBytes && workspace.logoMime
    ? `data:${workspace.logoMime};base64,${workspace.logoBytes.toString('base64')}`
    : undefined
