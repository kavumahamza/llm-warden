import express from 'express'
import { loadConfig } from './config/load.js'
import { InMemoryStore } from './ratelimit/store.js'
import { GuardrailEngine } from './guardrails/engine.js'
import { CircuitBreaker } from './resilience/circuitBreaker.js'
import { ReplayCache } from './auth/hmac.js'
import { makeHandler, type PipelineDeps } from './pipeline.js'
import { anthropicAdapter } from './providers/anthropic.js'
import { openaiAdapter } from './providers/openaiCompat.js'
import { logger } from './observability/logger.js'

export function createApp(deps: PipelineDeps): express.Express {
  const app = express()
  app.use(express.json({
    limit: '1mb',
    verify: (req, _res, buf) => { (req as express.Request & { rawBody?: string }).rawBody = buf.toString('utf8') },
  }))
  app.get('/healthz', (_req, res) => { res.json({ ok: true }) })
  app.post('/v1/messages', makeHandler(anthropicAdapter, 'anthropic', deps))
  app.post('/v1/chat/completions', makeHandler(openaiAdapter, 'openai_compat', deps))
  return app
}

// Entrypoint (skipped under vitest)
if (process.env.VITEST === undefined) {
  const config = loadConfig(process.env.WARDEN_CONFIG ?? 'warden.yaml') // fail-closed: throws on bad config
  const deps: PipelineDeps = {
    config,
    store: new InMemoryStore(),
    engine: new GuardrailEngine(config.guardrails),
    breakers: new Map([
      ['anthropic', new CircuitBreaker({ failureThreshold: 5, cooldownMs: 30_000 })],
      ['openai_compat', new CircuitBreaker({ failureThreshold: 5, cooldownMs: 30_000 })],
    ]),
    replayCache: new ReplayCache(),
  }
  const port = Number(process.env.PORT ?? 8787)
  createApp(deps).listen(port, () => logger.info({ port }, 'llm-warden listening'))
}
