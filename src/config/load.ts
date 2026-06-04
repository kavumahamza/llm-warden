import { readFileSync } from 'node:fs'
import { parse as parseYaml } from 'yaml'
import { ConfigSchema, type WardenConfig } from './schema.js'

/** Parse + validate YAML config text. Throws with dotted-path messages on failure. */
export function parseConfig(text: string): WardenConfig {
  const raw: unknown = parseYaml(text)
  const result = ConfigSchema.safeParse(raw)
  if (!result.success) {
    const issues = result.error.issues
      .map((i) => `${i.path.join('.')}: ${i.message}`)
      .join('; ')
    throw new Error(`Invalid warden.yaml — ${issues}`)
  }
  return result.data
}

/** Fail-closed loader used at startup. */
export function loadConfig(path: string): WardenConfig {
  return parseConfig(readFileSync(path, 'utf8'))
}
