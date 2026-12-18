import { isIPv6 } from 'node:net'

/** The 16-bit groups of an IPv6 address, with `::` written out; null for an address that is not one. */
const groupsOf = (address: string): Array<string> | null => {
  const bare = address.replace(/%.*$/, '')
  if (!isIPv6(bare) || bare.includes('.')) {
    return null
  }
  const [head = '', tail] = bare.split('::')
  const left = head ? head.split(':') : []
  const right = tail ? tail.split(':') : []
  const missing = tail === undefined ? 0 : 8 - left.length - right.length
  return [...left, ...Array<string>(missing).fill('0'), ...right]
}

/**
 * Who a keyless import is counted against: its sender's address, or for IPv6 the sender's /64 (the
 * block one network is given), so a sender cannot pass for many by changing the end of its address.
 */
export const importClientOf = (address: string): string => {
  const groups = groupsOf(address)
  if (!groups) {
    return address
  }
  const prefix = groups.slice(0, 4).map((group) => Number.parseInt(group, 16).toString(16))
  return `${prefix.join(':')}::/64`
}
