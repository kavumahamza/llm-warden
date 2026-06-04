import { describe, it, expect } from 'vitest'
import { parseConfig } from '../src/config/load.js'

const VALID = `
providers:
  anthropic:
    api_key_env: ANTHROPIC_API_KEY
  openai_compat:
    base_url: https://api.openai.com/v1
    api_key_env: OPENAI_API_KEY
virtual_keys:
  - name: demo-app
    key_hash: "sha256:9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08"
    rate_limit: { rpm: 60, burst: 10 }
guardrails:
  pii:
    stages: [input, stream, output]
    entities: [EMAIL, CREDIT_CARD]
    action: redact
  secrets:
    stages: [input, stream, output]
    action: block
  injection:
    stages: [input]
    action: flag
  blocklist:
    stages: [input, output]
    terms: []
    action: block
`

describe('parseConfig', () => {
  it('parses a valid config', () => {
    const cfg = parseConfig(VALID)
    expect(cfg.virtual_keys[0]!.name).toBe('demo-app')
    expect(cfg.guardrails.pii.action).toBe('redact')
    expect(cfg.virtual_keys[0]!.hmac.enabled).toBe(false) // default
  })

  it('rejects an invalid action with a precise error', () => {
    const bad = VALID.replace('action: redact', 'action: obliterate')
    expect(() => parseConfig(bad)).toThrow(/guardrails\.pii\.action/)
  })

  it('rejects a key_hash without sha256 prefix', () => {
    const bad = VALID.replace('sha256:', 'md5:')
    expect(() => parseConfig(bad)).toThrow(/key_hash/)
  })

  it('rejects empty blocklist terms', () => {
    const bad = VALID.replace('terms: []', "terms: ['ok', '']")
    expect(() => parseConfig(bad)).toThrow(/blocklist\.terms/)
  })
})
