import { z } from 'zod'

export const Stage = z.enum(['input', 'stream', 'output'])
export const Action = z.enum(['allow', 'redact', 'block', 'flag'])

export const PiiEntity = z.enum([
  'EMAIL', 'PHONE', 'CREDIT_CARD', 'US_SSN', 'IBAN',
  'IP_ADDRESS', 'MAC', 'URL', 'CRYPTO',
])

const guardrailBase = { stages: z.array(Stage), action: Action }

export const ConfigSchema = z.object({
  providers: z.object({
    anthropic: z.object({ api_key_env: z.string() }).optional(),
    openai_compat: z
      .object({ base_url: z.string().url(), api_key_env: z.string() })
      .optional(),
  }),
  virtual_keys: z
    .array(
      z.object({
        name: z.string(),
        key_hash: z.string().regex(/^sha256:[0-9a-f]{64}$/, 'key_hash must be "sha256:<hex>"'),
        rate_limit: z.object({
          rpm: z.number().int().positive(),
          burst: z.number().int().positive(),
        }),
        hmac: z
          .object({
            enabled: z.boolean().default(false),
            secret_env: z.string().optional(),
          })
          .default({ enabled: false }),
      }),
    )
    .min(1),
  guardrails: z.object({
    pii: z.object({ ...guardrailBase, entities: z.array(PiiEntity) }),
    secrets: z.object(guardrailBase),
    injection: z.object(guardrailBase),
    blocklist: z.object({ ...guardrailBase, terms: z.array(z.string().min(1)) }),
  }),
})

export type WardenConfig = z.infer<typeof ConfigSchema>
export type StageName = z.infer<typeof Stage>
export type ActionName = z.infer<typeof Action>
export type PiiEntityName = z.infer<typeof PiiEntity>
