export type NormalizedEvent =
  | { type: 'message_start'; meta: { id: string; model: string } }
  | { type: 'text_delta'; text: string }
  | { type: 'tool_call_delta'; index: number; json: string }
  | { type: 'message_end'; usage: { input_tokens: number; output_tokens: number }; stopReason: string }
  | { type: 'provider_error'; error: { message: string; code: string } }

export interface GatewayRequest {
  body: Record<string, unknown>   // the client's JSON body, already input-guarded
  stream: boolean
}

export interface ProviderTarget {
  baseUrl: string
  apiKey: string
}

export interface ProviderAdapter {
  dialect: 'anthropic' | 'openai'
  buildRequest(incoming: GatewayRequest, target: ProviderTarget): { url: string; headers: Record<string, string>; body: string }
  parseStream(body: ReadableStream<Uint8Array>): AsyncIterable<NormalizedEvent>
  serializeEvent(e: NormalizedEvent): string          // SSE frame(s) in this dialect
  extractText(body: Record<string, unknown>): string[]               // prompt texts for input guardrails
  rewriteText(body: Record<string, unknown>, texts: string[]): Record<string, unknown>
}
