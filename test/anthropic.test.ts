import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { anthropicAdapter } from '../src/providers/anthropic.js'
import type { NormalizedEvent } from '../src/providers/types.js'

function streamFrom(text: string, chunkSize = 11): ReadableStream<Uint8Array> {
  const bytes = new TextEncoder().encode(text)
  let i = 0
  return new ReadableStream({
    pull(c) {
      if (i >= bytes.length) return c.close()
      c.enqueue(bytes.slice(i, i + chunkSize))
      i += chunkSize
    },
  })
}

const FIXTURE = readFileSync('test/fixtures/anthropic-stream.txt', 'utf8')

async function collect(events: AsyncIterable<NormalizedEvent>) {
  const out: NormalizedEvent[] = []
  for await (const e of events) out.push(e)
  return out
}

describe('anthropicAdapter', () => {
  it('parses a Messages API stream into normalized events', async () => {
    const events = await collect(anthropicAdapter.parseStream(streamFrom(FIXTURE)))
    expect(events[0]).toEqual({ type: 'message_start', meta: { id: 'msg_1', model: 'claude-test' } })
    const text = events.filter((e) => e.type === 'text_delta').map((e) => e.text).join('')
    expect(text).toBe('Contact kavuma@example.com for help.')
    const end = events.at(-1)
    expect(end).toEqual({
      type: 'message_end',
      usage: { input_tokens: 7, output_tokens: 9 },
      stopReason: 'end_turn',
    })
  })

  it('serializes back to named Anthropic SSE events', async () => {
    const events = await collect(anthropicAdapter.parseStream(streamFrom(FIXTURE)))
    const sse = events.map((e) => anthropicAdapter.serializeEvent(e)).join('')
    expect(sse).toContain('event: message_start')
    expect(sse).toContain('event: content_block_delta')
    expect(sse.trimEnd()).toMatch(/event: message_stop\ndata: \{"type":"message_stop"\}$/)
  })

  it('extracts and rewrites texts including content-block arrays', () => {
    const body = {
      messages: [
        { role: 'user', content: 'plain a@b.com' },
        { role: 'user', content: [{ type: 'text', text: 'block c@d.com' }] },
      ],
    }
    expect(anthropicAdapter.extractText(body)).toEqual(['plain a@b.com', 'block c@d.com'])
    const out = anthropicAdapter.rewriteText(body, ['plain [REDACTED_EMAIL]', 'block [REDACTED_EMAIL]'])
    const msgs = out.messages as Array<{ content: unknown }>
    expect(msgs[0]!.content).toBe('plain [REDACTED_EMAIL]')
    expect((msgs[1]!.content as Array<{ text: string }>)[0]!.text).toBe('block [REDACTED_EMAIL]')
  })

  it('builds the upstream request with x-api-key', () => {
    const r = anthropicAdapter.buildRequest(
      { body: { model: 'claude-test', messages: [] }, stream: true },
      { baseUrl: 'https://api.anthropic.com', apiKey: 'k' },
    )
    expect(r.url).toBe('https://api.anthropic.com/v1/messages')
    expect(r.headers['x-api-key']).toBe('k')
    expect(r.headers['anthropic-version']).toBe('2023-06-01')
  })
})
