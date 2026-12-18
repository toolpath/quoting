import { describe, expect, it } from 'vitest'
import { importClientOf } from './import-client'

describe('importClientOf', () => {
  it('counts an IPv4 sender by its address', () => {
    expect(importClientOf('203.0.113.7')).toBe('203.0.113.7')
  })

  it('counts every IPv6 address of one /64 as one sender', () => {
    expect(importClientOf('2001:db8:1:2:aaaa:bbbb:cccc:dddd')).toBe('2001:db8:1:2::/64')
    expect(importClientOf('2001:0db8:0001:0002::1')).toBe('2001:db8:1:2::/64')
  })

  it('tells two /64s apart', () => {
    expect(importClientOf('2001:db8:1:3::1')).not.toBe(importClientOf('2001:db8:1:2::1'))
  })

  it.each([
    ['::1', '0:0:0:0::/64'],
    ['2001:db8::', '2001:db8:0:0::/64'],
    ['fe80::1%eth0', 'fe80:0:0:0::/64'],
  ])('writes out a shortened address %s', (address, client) => {
    expect(importClientOf(address)).toBe(client)
  })

  it.each(['::ffff:203.0.113.7', 'unknown', ''])('keeps %j as it is', (address) => {
    expect(importClientOf(address)).toBe(address)
  })
})
