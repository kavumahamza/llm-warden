import { describe, it, expect } from 'vitest'
import { hashKey, findVirtualKey } from '../src/auth/apiKey.js'

const keys = [
  { name: 'app-a', key_hash: hashKey('secret-a') },
  { name: 'app-b', key_hash: hashKey('secret-b') },
]

describe('virtual keys', () => {
  it('hashes with sha256: prefix', () => {
    expect(hashKey('hello')).toMatch(/^sha256:[0-9a-f]{64}$/)
  })

  it('finds the matching key', () => {
    expect(findVirtualKey('secret-b', keys)?.name).toBe('app-b')
  })

  it('returns undefined for unknown keys', () => {
    expect(findVirtualKey('nope', keys)).toBeUndefined()
  })
})
