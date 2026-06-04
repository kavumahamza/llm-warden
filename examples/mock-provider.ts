// Standalone mock LLM provider for the docker-compose demo.
// Streams a canned reply containing PII so you can watch warden redact it.
import { createServer } from 'node:http'

const REPLY = 'Sure — contact kavuma@example.com or card 4111 1111 1111 1111 for billing. Anything else?'

const sseOpenai = () => {
  const chunks = REPLY.match(/.{1,9}/g) ?? []
  return [
    `data: ${JSON.stringify({ id: 'chatcmpl-demo', model: 'mock', choices: [{ index: 0, delta: { role: 'assistant', content: '' }, finish_reason: null }] })}\n\n`,
    ...chunks.map((c) => `data: ${JSON.stringify({ choices: [{ index: 0, delta: { content: c }, finish_reason: null }] })}\n\n`),
    `data: ${JSON.stringify({ choices: [{ index: 0, delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 5, completion_tokens: 20 } })}\n\n`,
    'data: [DONE]\n\n',
  ].join('')
}

createServer((req, res) => {
  let body = ''
  req.on('data', (c) => (body += c))
  req.on('end', () => {
    const stream = (JSON.parse(body || '{}') as { stream?: boolean }).stream === true
    if (stream) {
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      res.end(sseOpenai())
    } else {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ id: 'chatcmpl-demo', model: 'mock', choices: [{ index: 0, message: { role: 'assistant', content: REPLY }, finish_reason: 'stop' }] }))
    }
  })
}).listen(9797, () => console.log('mock provider on :9797'))
