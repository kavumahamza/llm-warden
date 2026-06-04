import type { Request, Response } from 'express'
import type { WardenConfig } from './config/schema.js'
import { findVirtualKey } from './auth/apiKey.js'
import { verify as verifyHmac, ReplayCache } from './auth/hmac.js'
import { take, newBucket } from './ratelimit/tokenBucket.js'
import type { Store } from './ratelimit/store.js'
import { GuardrailEngine } from './guardrails/engine.js'
import { StreamFilter } from './guardrails/streamFilter.js'
import { CircuitBreaker } from './resilience/circuitBreaker.js'
import type { ProviderAdapter, ProviderTarget } from './providers/types.js'
import { logger } from './observability/logger.js'

export interface PipelineDeps {
  config: WardenConfig
  store: Store
  engine: GuardrailEngine
  breakers: Map<string, CircuitBreaker>
  replayCache: ReplayCache
  fetchImpl?: typeof fetch     // injectable for tests
  now?: () => number           // injectable for tests
}

function jsonError(res: Response, status: number, type: string, message: string, extra: object = {}) {
  res.status(status).json({ error: { type, message, ...extra } })
}

export function makeHandler(adapter: ProviderAdapter, providerName: string, deps: PipelineDeps) {
  const { config, store, engine, breakers, replayCache } = deps
  const fetchImpl = deps.fetchImpl ?? fetch
  const now = deps.now ?? Date.now

  return async function handle(req: Request, res: Response): Promise<void> {
    // ---- 1. auth -------------------------------------------------------
    const bearer = /^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1]
    const xApiKey = req.headers['x-api-key'] as string | undefined
    const vkey =
      (bearer ? findVirtualKey(bearer, config.virtual_keys) : undefined) ??
      (xApiKey ? findVirtualKey(xApiKey, config.virtual_keys) : undefined)
    if (!vkey) { jsonError(res, 401, 'authentication_error', 'invalid or missing API key'); return }

    if (vkey.hmac.enabled) {
      if (!vkey.hmac.secret_env || !process.env[vkey.hmac.secret_env]) {
        jsonError(res, 500, 'configuration_error', 'HMAC secret not configured for this key')
        return
      }
      const secret = process.env[vkey.hmac.secret_env]!
      const ts = Number(req.headers['x-warden-timestamp'])
      const sig = String(req.headers['x-warden-signature'] ?? '')
      const rawBody = (req as Request & { rawBody?: string }).rawBody ?? JSON.stringify(req.body)
      const v = verifyHmac(secret, ts, rawBody, sig, now(), replayCache)
      if (!v.ok) { jsonError(res, 401, 'authentication_error', `HMAC verification failed: ${v.reason}`); return }
    }

    // ---- 2. rate limit ---------------------------------------------------
    const { rpm, burst } = vkey.rate_limit
    const bucket = store.get(vkey.name) ?? newBucket(rpm, burst, now())
    const taken = take(bucket, now(), rpm, burst)
    store.set(vkey.name, taken.bucket)
    if (!taken.allowed) {
      res.setHeader('retry-after', String(Math.ceil(taken.retryAfterMs / 1000)))
      res.setHeader('ratelimit-limit', String(rpm))
      jsonError(res, 429, 'rate_limit_error', 'rate limit exceeded')
      return
    }

    // ---- 3. input guardrails --------------------------------------------
    const body = req.body as Record<string, unknown>
    const texts = adapter.extractText(body)
    let flagged = false
    const guardedTexts: string[] = []
    for (const t of texts) {
      const r = engine.run('input', t)
      if (r.verdict.decision === 'block') {
        jsonError(res, 403, 'guardrail_blocked', 'input blocked by guardrail policy', {
          checks: r.verdict.detections.map((d) => ({ detector: d.detector, entity_type: d.entity_type })),
        })
        return
      }
      if (r.verdict.decision === 'flag') flagged = true
      guardedTexts.push(r.text)
    }
    const guardedBody = adapter.rewriteText(body, guardedTexts)
    if (flagged) res.setHeader('x-warden-flagged', 'true')

    // ---- 4. provider call behind circuit breaker -------------------------
    const breaker = breakers.get(providerName)!
    if (!breaker.canRequest(now())) {
      res.setHeader('retry-after', '30')
      jsonError(res, 503, 'provider_unavailable', 'circuit breaker open')
      return
    }

    const providerCfg = config.providers[providerName as 'anthropic' | 'openai_compat']
    if (!providerCfg) { jsonError(res, 502, 'provider_error', `provider ${providerName} not configured`); return }
    const target: ProviderTarget = {
      baseUrl: 'base_url' in providerCfg ? providerCfg.base_url : (process.env.ANTHROPIC_BASE_URL ?? 'https://api.anthropic.com'),
      apiKey: process.env[providerCfg.api_key_env] ?? '',
    }
    const stream = Boolean((guardedBody as { stream?: boolean }).stream)
    const upstreamReq = adapter.buildRequest({ body: guardedBody, stream }, target)

    let upstream: globalThis.Response
    try {
      upstream = await fetchImpl(upstreamReq.url, { method: 'POST', headers: upstreamReq.headers, body: upstreamReq.body })
    } catch (err) {
      breaker.recordFailure(now())
      logger.warn({ provider: providerName, err: String(err) }, 'provider fetch failed')
      jsonError(res, 502, 'provider_error', 'upstream request failed')
      return
    }
    if (upstream.status >= 500) {
      breaker.recordFailure(now())
      jsonError(res, 502, 'provider_error', `upstream returned ${upstream.status}`)
      return
    }
    breaker.recordSuccess()
    if (!upstream.ok) {
      // 4xx from provider: pass through status + body as-is
      res.status(upstream.status).json(await upstream.json().catch(() => ({})))
      return
    }

    // ---- 5a. non-streaming: output guardrails on the whole body ---------
    if (!stream) {
      const json = (await upstream.json()) as Record<string, unknown>
      const outTexts = extractResponseText(adapter, json)
      const guarded = outTexts.map((t) => engine.run('output', t))
      if (guarded.some((g) => g.verdict.decision === 'block')) {
        jsonError(res, 403, 'guardrail_blocked', 'response blocked by guardrail policy')
        return
      }
      if (guarded.some((g) => g.verdict.decision === 'flag')) res.setHeader('x-warden-flagged', 'true')
      res.json(rewriteResponseText(adapter, json, guarded.map((g) => g.text)))
      return
    }

    // ---- 5b. streaming: stream-stage filter over normalized events -------
    res.setHeader('content-type', 'text/event-stream')
    res.setHeader('cache-control', 'no-cache')
    const filter = new StreamFilter(engine.checksFor('stream'))
    try {
      for await (const event of adapter.parseStream(upstream.body!)) {
        if (event.type === 'text_delta') {
          const r = filter.push(event.text)
          if (r.blocked) {
            res.write(adapter.serializeEvent({ type: 'provider_error', error: { message: 'stream blocked by guardrail policy', code: 'guardrail_blocked' } }))
            res.end()
            return
          }
          if (r.text) res.write(adapter.serializeEvent({ type: 'text_delta', text: r.text }))
        } else if (event.type === 'message_end') {
          const fin = filter.flush()
          if (fin.text && !fin.blocked) res.write(adapter.serializeEvent({ type: 'text_delta', text: fin.text }))
          if (fin.blocked) {
            res.write(adapter.serializeEvent({ type: 'provider_error', error: { message: 'stream blocked by guardrail policy', code: 'guardrail_blocked' } }))
            res.end()
            return
          }
          res.write(adapter.serializeEvent(event))
        } else {
          res.write(adapter.serializeEvent(event))
        }
      }
    } catch (err) {
      logger.warn({ provider: providerName, err: String(err) }, 'stream parse failed')
      res.write(adapter.serializeEvent({ type: 'provider_error', error: { message: 'stream interrupted', code: 'stream_error' } }))
    }
    logger.info({ key: vkey.name, provider: providerName, detections: filter.detections.length }, 'stream complete')
    res.end()
  }
}

/** Pull assistant text out of a non-streaming response body, per dialect. */
export function extractResponseText(adapter: ProviderAdapter, json: Record<string, unknown>): string[] {
  if (adapter.dialect === 'openai') {
    const choices = (json.choices ?? []) as Array<{ message?: { content?: string } }>
    return choices.map((c) => c.message?.content ?? '')
  }
  const content = (json.content ?? []) as Array<{ type?: string; text?: string }>
  return content.filter((b) => b.type === 'text').map((b) => b.text ?? '')
}

export function rewriteResponseText(adapter: ProviderAdapter, json: Record<string, unknown>, texts: string[]): Record<string, unknown> {
  if (adapter.dialect === 'openai') {
    const choices = (json.choices ?? []) as Array<{ message?: { content?: string } }>
    return { ...json, choices: choices.map((c, i) => (c.message ? { ...c, message: { ...c.message, content: texts[i] ?? c.message.content } } : c)) }
  }
  const content = (json.content ?? []) as Array<{ type?: string; text?: string }>
  let i = 0
  return { ...json, content: content.map((b) => (b.type === 'text' ? { ...b, text: texts[i++] ?? b.text } : b)) }
}
