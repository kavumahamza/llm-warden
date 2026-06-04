import { pino } from 'pino'

/**
 * Content-safety rule: log verdicts, entity types, counts, and key names —
 * NEVER message content, redacted or otherwise. Enforced by convention here
 * and by the integration test asserting log output contains no fixture text.
 */
export const logger = pino({
  level: process.env.LOG_LEVEL ?? 'info',
  redact: { paths: ['req.headers.authorization', 'req.headers["x-api-key"]'], censor: '[redacted]' },
})
