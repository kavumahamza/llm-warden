import { describe, it, expect } from 'vitest'
import { detectPii } from '../src/guardrails/detectors/pii.js'

const types = (text: string, entities?: string[]) =>
  detectPii(text, entities as never).map((d) => d.entity_type)

describe('detectPii', () => {
  it('detects emails', () => {
    expect(types('reach me at kavuma.h@example.co.ug ok')).toContain('EMAIL')
  })

  it('detects phone numbers', () => {
    expect(types('call +256 700 123456 now')).toContain('PHONE')
  })

  it('detects Luhn-valid cards and rejects Luhn-invalid digit runs', () => {
    expect(types('card 4111 1111 1111 1111 thanks')).toContain('CREDIT_CARD')
    expect(types('card 4111 1111 1111 1112 thanks')).not.toContain('CREDIT_CARD')
  })

  it('detects US SSNs', () => {
    expect(types('ssn is 536-90-4399')).toContain('US_SSN')
  })

  it('detects mod97-valid IBANs and rejects invalid ones', () => {
    expect(types('pay GB82 WEST 1234 5698 7654 32 today')).toContain('IBAN')
    expect(types('pay GB82 WEST 1234 5698 7654 33 today')).not.toContain('IBAN')
  })

  it('detects IPv4, IPv6 and MAC addresses', () => {
    expect(types('from 192.168.1.50')).toContain('IP_ADDRESS')
    expect(types('from 2001:0db8:85a3:0000:0000:8a2e:0370:7334')).toContain('IP_ADDRESS')
    expect(types('nic 00:1A:2B:3C:4D:5E')).toContain('MAC')
  })

  it('detects URLs and crypto wallets', () => {
    expect(types('see https://internal.corp/secret')).toContain('URL')
    expect(types('send to 0x52908400098527886E0F7030069857D2E4169EE7')).toContain('CRYPTO')
    expect(types('send to bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq')).toContain('CRYPTO')
  })

  it('respects the requested entity subset', () => {
    const out = detectPii('a@b.com at 192.168.1.50', ['EMAIL'])
    expect(out.map((d) => d.entity_type)).toEqual(['EMAIL'])
  })

  it('returns correct spans', () => {
    const [d] = detectPii('hi a@b.com bye', ['EMAIL'])
    expect('hi a@b.com bye'.slice(d!.start, d!.end)).toBe('a@b.com')
  })
})
