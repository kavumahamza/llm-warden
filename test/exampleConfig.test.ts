import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { parseConfig } from '../src/config/load.js'
import { hashKey } from '../src/auth/apiKey.js'

describe('warden.example.yaml', () => {
  it('parses and its demo key hash matches "demo-key"', () => {
    const cfg = parseConfig(readFileSync('warden.example.yaml', 'utf8'))
    expect(cfg.virtual_keys[0]!.key_hash).toBe(hashKey('demo-key'))
  })
})
