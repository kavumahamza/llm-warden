import { describe, it, expect } from 'vitest'
import { detectSecrets } from '../src/guardrails/detectors/secrets.js'

const types = (t: string) => detectSecrets(t).map((d) => d.entity_type)

describe('detectSecrets', () => {
  it('detects AWS access key IDs', () => {
    expect(types('key=AKIAIOSFODNN7EXAMPLE')).toContain('AWS_ACCESS_KEY')
  })
  it('detects GitHub tokens', () => {
    expect(types('ghp_ABCDEFghijkl0123456789ABCDEFghijkl01')).toContain('GITHUB_TOKEN')
    expect(types('github_pat_22ABCDEF0123456789_' + 'a'.repeat(59))).toContain('GITHUB_TOKEN')
  })
  it('detects Anthropic/OpenAI-style provider keys', () => {
    expect(types('sk-ant-api03-' + 'x'.repeat(80))).toContain('PROVIDER_API_KEY')
    expect(types('sk-proj-' + 'A1b2'.repeat(10))).toContain('PROVIDER_API_KEY')
  })
  it('detects private key blocks', () => {
    expect(types('-----BEGIN RSA PRIVATE KEY-----')).toContain('PRIVATE_KEY')
  })
  it('does not flag ordinary prose', () => {
    expect(detectSecrets('please summarize this quarterly report')).toEqual([])
  })
})
