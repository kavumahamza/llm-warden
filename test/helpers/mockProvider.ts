import { createServer, type Server } from 'node:http'
import { readFileSync } from 'node:fs'

/**
 * Replays recorded SSE fixtures as an upstream LLM provider.
 * POST /v1/chat/completions -> openai fixture; POST /v1/messages -> anthropic fixture.
 * Non-streaming bodies (stream !== true) get a JSON completion instead.
 */
export function startMockProvider(): Promise<{ server: Server; baseUrl: string }> {
  const openaiSse = readFileSync('test/fixtures/openai-stream.txt', 'utf8')
  const anthropicSse = readFileSync('test/fixtures/anthropic-stream.txt', 'utf8')

  const server = createServer((req, res) => {
    let body = ''
    req.on('data', (c) => (body += c))
    req.on('end', () => {
      const stream = (JSON.parse(body || '{}') as { stream?: boolean }).stream === true
      if (req.url?.endsWith('/chat/completions')) {
        if (stream) {
          res.writeHead(200, { 'content-type': 'text/event-stream' })
          res.end(openaiSse)
        } else {
          res.writeHead(200, { 'content-type': 'application/json' })
          res.end(JSON.stringify({
            id: 'chatcmpl-1', model: 'gpt-test',
            choices: [{ index: 0, message: { role: 'assistant', content: 'Contact kavuma@example.com for help.' }, finish_reason: 'stop' }],
          }))
        }
      } else if (req.url?.endsWith('/v1/messages')) {
        if (stream) {
          res.writeHead(200, { 'content-type': 'text/event-stream' })
          res.end(anthropicSse)
        } else {
          res.writeHead(200, { 'content-type': 'application/json' })
          res.end(JSON.stringify({
            id: 'msg_1', model: 'claude-test', stop_reason: 'end_turn',
            content: [{ type: 'text', text: 'Contact kavuma@example.com for help.' }],
            usage: { input_tokens: 7, output_tokens: 9 },
          }))
        }
      } else {
        res.writeHead(404).end()
      }
    })
  })

  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as { port: number }
      resolve({ server, baseUrl: `http://127.0.0.1:${port}` })
    })
  })
}
