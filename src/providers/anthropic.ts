import { parseSse } from './sse.js'
import type { GatewayRequest, NormalizedEvent, ProviderAdapter, ProviderTarget } from './types.js'

type AnthropicFrame =
  | { type: 'message_start'; message: { id: string; model: string; usage?: { input_tokens?: number } } }
  | { type: 'content_block_start'; index: number; content_block: { type: string } }
  | { type: 'content_block_delta'; index: number; delta: { type: string; text?: string; partial_json?: string } }
  | { type: 'content_block_stop'; index: number }
  | { type: 'message_delta'; delta: { stop_reason?: string }; usage?: { output_tokens?: number } }
  | { type: 'message_stop' }
  | { type: 'ping' }
  | { type: 'error'; error: { type: string; message: string } }

export const anthropicAdapter: ProviderAdapter = {
  dialect: 'anthropic',

  buildRequest(incoming: GatewayRequest, target: ProviderTarget) {
    return {
      url: `${target.baseUrl.replace(/\/$/, '')}/v1/messages`,
      headers: {
        'content-type': 'application/json',
        'x-api-key': target.apiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify(incoming.body),
    }
  },

  async *parseStream(body) {
    const usage = { input_tokens: 0, output_tokens: 0 }
    let stopReason = 'end_turn'
    for await (const frame of parseSse(body)) {
      const ev = JSON.parse(frame.data) as AnthropicFrame
      switch (ev.type) {
        case 'message_start':
          usage.input_tokens = ev.message.usage?.input_tokens ?? 0
          yield { type: 'message_start', meta: { id: ev.message.id, model: ev.message.model } }
          break
        case 'content_block_delta':
          if (ev.delta.type === 'text_delta' && ev.delta.text) {
            yield { type: 'text_delta', text: ev.delta.text }
          } else if (ev.delta.type === 'input_json_delta') {
            yield { type: 'tool_call_delta', index: ev.index, json: ev.delta.partial_json ?? '' }
          }
          break
        case 'message_delta':
          if (ev.delta.stop_reason) stopReason = ev.delta.stop_reason
          if (ev.usage?.output_tokens) usage.output_tokens = ev.usage.output_tokens
          break
        case 'error':
          yield { type: 'provider_error', error: { message: ev.error.message, code: ev.error.type } }
          break
        case 'message_stop':
        case 'content_block_start':
        case 'content_block_stop':
        case 'ping':
          break
      }
    }
    yield { type: 'message_end', usage, stopReason }
  },

  serializeEvent(e: NormalizedEvent): string {
    const frame = (event: string, data: unknown) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`
    switch (e.type) {
      case 'message_start':
        return (
          frame('message_start', { type: 'message_start', message: { id: e.meta.id, model: e.meta.model } }) +
          frame('content_block_start', { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } })
        )
      case 'text_delta':
        return frame('content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: e.text } })
      case 'tool_call_delta':
        return frame('content_block_delta', { type: 'content_block_delta', index: e.index, delta: { type: 'input_json_delta', partial_json: e.json } })
      case 'message_end':
        return (
          frame('content_block_stop', { type: 'content_block_stop', index: 0 }) +
          frame('message_delta', { type: 'message_delta', delta: { stop_reason: e.stopReason }, usage: { output_tokens: e.usage.output_tokens } }) +
          frame('message_stop', { type: 'message_stop' })
        )
      case 'provider_error':
        return frame('error', { type: 'error', error: { type: e.error.code, message: e.error.message } })
    }
  },

  extractText(body) {
    const messages = (body.messages ?? []) as Array<{ content?: unknown }>
    return messages.map((m) => {
      if (typeof m.content === 'string') return m.content
      if (Array.isArray(m.content)) {
        return m.content
          .filter((b: { type?: string }) => b.type === 'text')
          .map((b: { text?: string }) => b.text ?? '')
          .join('\n')
      }
      return ''
    })
  },

  rewriteText(body, texts) {
    const messages = (body.messages ?? []) as Array<{ content?: unknown }>
    return {
      ...body,
      messages: messages.map((m, i) => {
        const t = texts[i]
        if (t === undefined) return m
        if (typeof m.content === 'string') return { ...m, content: t }
        if (Array.isArray(m.content)) {
          // single text block rewrite: replace the first text block, keep others
          let used = false
          return {
            ...m,
            content: m.content.map((b: { type?: string }) =>
              b.type === 'text' && !used ? ((used = true), { ...b, text: t }) : b,
            ),
          }
        }
        return m
      }),
    }
  },
}
