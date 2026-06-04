import { parseSse } from './sse.js'
import type { GatewayRequest, NormalizedEvent, ProviderAdapter, ProviderTarget } from './types.js'

interface OpenAiChunk {
  id?: string
  model?: string
  choices?: Array<{
    delta?: { content?: string; tool_calls?: Array<{ index: number; function?: { arguments?: string } }> }
    finish_reason?: string | null
  }>
  usage?: { prompt_tokens?: number; completion_tokens?: number }
}

export const openaiAdapter: ProviderAdapter = {
  dialect: 'openai',

  buildRequest(incoming: GatewayRequest, target: ProviderTarget) {
    return {
      url: `${target.baseUrl.replace(/\/$/, '')}/chat/completions`,
      headers: { 'content-type': 'application/json', authorization: `Bearer ${target.apiKey}` },
      body: JSON.stringify(incoming.body),
    }
  },

  async *parseStream(body) {
    let started = false
    let usage = { input_tokens: 0, output_tokens: 0 }
    let stopReason = 'stop'
    for await (const frame of parseSse(body)) {
      if (frame.data === '[DONE]') break
      const chunk = JSON.parse(frame.data) as OpenAiChunk
      if (!started) {
        started = true
        yield { type: 'message_start', meta: { id: chunk.id ?? '', model: chunk.model ?? '' } }
      }
      if (chunk.usage) {
        usage = {
          input_tokens: chunk.usage.prompt_tokens ?? 0,
          output_tokens: chunk.usage.completion_tokens ?? 0,
        }
      }
      const choice = chunk.choices?.[0]
      if (choice?.delta?.content) yield { type: 'text_delta', text: choice.delta.content }
      for (const tc of choice?.delta?.tool_calls ?? []) {
        yield { type: 'tool_call_delta', index: tc.index, json: tc.function?.arguments ?? '' }
      }
      if (choice?.finish_reason) stopReason = choice.finish_reason
    }
    yield { type: 'message_end', usage, stopReason }
  },

  serializeEvent(e: NormalizedEvent): string {
    switch (e.type) {
      case 'message_start':
        return `data: ${JSON.stringify({ id: e.meta.id, model: e.meta.model, choices: [{ index: 0, delta: { role: 'assistant', content: '' }, finish_reason: null }] })}\n\n`
      case 'text_delta':
        return `data: ${JSON.stringify({ choices: [{ index: 0, delta: { content: e.text }, finish_reason: null }] })}\n\n`
      case 'tool_call_delta':
        return `data: ${JSON.stringify({ choices: [{ index: 0, delta: { tool_calls: [{ index: e.index, function: { arguments: e.json } }] }, finish_reason: null }] })}\n\n`
      case 'message_end':
        return (
          `data: ${JSON.stringify({ choices: [{ index: 0, delta: {}, finish_reason: e.stopReason }], usage: { prompt_tokens: e.usage.input_tokens, completion_tokens: e.usage.output_tokens } })}\n\n` +
          'data: [DONE]\n\n'
        )
      case 'provider_error':
        return `data: ${JSON.stringify({ error: e.error })}\n\n`
    }
  },

  extractText(body) {
    const messages = (body.messages ?? []) as Array<{ content?: unknown }>
    return messages.map((m) => (typeof m.content === 'string' ? m.content : ''))
  },

  rewriteText(body, texts) {
    const messages = (body.messages ?? []) as Array<{ content?: unknown }>
    return {
      ...body,
      messages: messages.map((m, i) =>
        typeof m.content === 'string' ? { ...m, content: texts[i] ?? m.content } : m,
      ),
    }
  },
}
