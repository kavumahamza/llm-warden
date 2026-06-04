import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import type { Server } from 'node:http'
import type { Express } from 'express'
import { createApp } from '../src/server.js'
import { hashKey } from '../src/auth/apiKey.js'
import { InMemoryStore } from '../src/ratelimit/store.js'
import { GuardrailEngine } from '../src/guardrails/engine.js'
import { CircuitBreaker } from '../src/resilience/circuitBreaker.js'
import { ReplayCache } from '../src/auth/hmac.js'
import type { WardenConfig } from '../src/config/schema.js'
import { startMockProvider } from './helpers/mockProvider.js'

let upstream: { server: Server; baseUrl: string }
let warden: Server
let wardenUrl: string

beforeAll(async () => {
  upstream = await startMockProvider()
  process.env.TEST_UPSTREAM_KEY = 'upstream-key'
  process.env.ANTHROPIC_BASE_URL = upstream.baseUrl
  const config: WardenConfig = {
    providers: {
      anthropic: { api_key_env: 'TEST_UPSTREAM_KEY' },
      openai_compat: { base_url: `${upstream.baseUrl}/v1`, api_key_env: 'TEST_UPSTREAM_KEY' },
    },
    virtual_keys: [{
      name: 'demo', key_hash: hashKey('demo-key'),
      rate_limit: { rpm: 600, burst: 50 }, hmac: { enabled: false },
    }],
    guardrails: {
      pii: { stages: ['input', 'stream', 'output'], entities: ['EMAIL'], action: 'redact' },
      secrets: { stages: ['input', 'stream', 'output'], action: 'block' },
      injection: { stages: ['input'], action: 'flag' },
      blocklist: { stages: ['input', 'output'], terms: [], action: 'block' },
    },
  }
  const app: Express = createApp({
    config,
    store: new InMemoryStore(),
    engine: new GuardrailEngine(config.guardrails),
    breakers: new Map([
      ['anthropic', new CircuitBreaker({ failureThreshold: 5, cooldownMs: 30_000 })],
      ['openai_compat', new CircuitBreaker({ failureThreshold: 5, cooldownMs: 30_000 })],
    ]),
    replayCache: new ReplayCache(),
  })
  warden = app.listen(0)
  wardenUrl = `http://127.0.0.1:${(warden.address() as { port: number }).port}`
})

afterAll(() => {
  warden.close()
  upstream.server.close()
  delete process.env.ANTHROPIC_BASE_URL
})

describe('end-to-end streaming through warden', () => {
  it('OpenAI dialect: streams with the email redacted mid-stream', async () => {
    const res = await fetch(`${wardenUrl}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer demo-key' },
      body: JSON.stringify({ model: 'gpt-test', stream: true, messages: [{ role: 'user', content: 'hi' }] }),
    })
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toContain('text/event-stream')
    const raw = await res.text()
    // fixture text was "Contact kavuma@example.com for help." split mid-email
    expect(raw).toContain('[REDACTED_EMAIL]')
    expect(raw).not.toContain('kavuma@example.com')
    expect(raw.trimEnd().endsWith('data: [DONE]')).toBe(true)
  })

  it('Anthropic dialect: streams named events with the email redacted', async () => {
    const res = await fetch(`${wardenUrl}/v1/messages`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer demo-key' },
      body: JSON.stringify({ model: 'claude-test', stream: true, max_tokens: 100, messages: [{ role: 'user', content: 'hi' }] }),
    })
    expect(res.status).toBe(200)
    const raw = await res.text()
    expect(raw).toContain('event: content_block_delta')
    expect(raw).toContain('[REDACTED_EMAIL]')
    expect(raw).not.toContain('kavuma@example.com')
    expect(raw).toContain('event: message_stop')
  })

  it('non-streaming Anthropic round trip redacts output text', async () => {
    const res = await fetch(`${wardenUrl}/v1/messages`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer demo-key' },
      body: JSON.stringify({ model: 'claude-test', max_tokens: 100, messages: [{ role: 'user', content: 'hi' }] }),
    })
    const body = await res.json() as { content: Array<{ text: string }> }
    expect(body.content[0]!.text).toBe('Contact [REDACTED_EMAIL] for help.')
  })
})
