import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { openaiAdapter } from '../src/providers/openaiCompat.js'
import type { NormalizedEvent } from '../src/providers/types.js'

function streamFrom(text: string, chunkSize = 7): ReadableStream<Uint8Array> {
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

const FIXTURE = readFileSync('test/fixtures/openai-stream.txt', 'utf8')

async function collect(events: AsyncIterable<NormalizedEvent>) {
  const out: NormalizedEvent[] = []
  for await (const e of events) out.push(e)
  return out
}

describe('openaiAdapter', () => {
  it('parses a chat.completions stream into normalized events', async () => {
    const events = await collect(openaiAdapter.parseStream(streamFrom(FIXTURE)))
    expect(events[0]).toEqual({ type: 'message_start', meta: { id: 'chatcmpl-1', model: 'gpt-test' } })
    const text = events.filter((e) => e.type === 'text_delta').map((e) => e.text).join('')
    expect(text).toBe('Contact kavuma@example.com for help.')
    const end = events.at(-1)
    expect(end?.type).toBe('message_end')
  })

  it('round-trips: serialize(parse(stream)) is valid SSE ending in [DONE]', async () => {
    const events = await collect(openaiAdapter.parseStream(streamFrom(FIXTURE)))
    const sse = events.map((e) => openaiAdapter.serializeEvent(e)).join('')
    expect(sse).toContain('data: ')
    expect(sse.trimEnd().endsWith('data: [DONE]')).toBe(true)
  })

  it('extracts and rewrites message texts', () => {
    const body = { messages: [{ role: 'user', content: 'hi a@b.com' }] }
    expect(openaiAdapter.extractText(body)).toEqual(['hi a@b.com'])
    const rewritten = openaiAdapter.rewriteText(body, ['hi [REDACTED_EMAIL]'])
    expect((rewritten.messages as Array<{ content: string }>)[0]!.content).toBe('hi [REDACTED_EMAIL]')
  })

  it('builds the upstream request', () => {
    const r = openaiAdapter.buildRequest(
      { body: { model: 'gpt-test', messages: [] }, stream: true },
      { baseUrl: 'https://api.openai.com/v1', apiKey: 'k' },
    )
    expect(r.url).toBe('https://api.openai.com/v1/chat/completions')
    expect(r.headers.authorization).toBe('Bearer k')
  })
})
