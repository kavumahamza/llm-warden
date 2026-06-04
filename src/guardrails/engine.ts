import type { WardenConfig, StageName, ActionName } from '../config/schema.js'
import type { Check, Detection, Verdict } from './types.js'
import { applyRedactions } from './redact.js'
import { detectPii } from './detectors/pii.js'
import { detectSecrets } from './detectors/secrets.js'
import { detectInjection } from './detectors/injection.js'
import { detectBlocklist } from './blocklist.js'

const SEVERITY: Record<ActionName, number> = { allow: 0, flag: 1, redact: 2, block: 3 }

export interface EngineResult {
  verdict: Verdict
  /**
   * Guarded text. Only redacted when verdict.decision === 'redact'.
   * When decision === 'block', this is the ORIGINAL text — callers must not
   * log or forward it; use verdict.detections for diagnostics.
   */
  text: string
}

export class GuardrailEngine {
  private checks: Check[]

  constructor(g: WardenConfig['guardrails']) {
    this.checks = [
      { name: 'pii', stages: g.pii.stages, action: g.pii.action,
        run: (t) => detectPii(t, g.pii.entities) },
      { name: 'secrets', stages: g.secrets.stages, action: g.secrets.action,
        run: (t) => detectSecrets(t) },
      { name: 'injection', stages: g.injection.stages, action: g.injection.action,
        run: (t) => detectInjection(t) },
      { name: 'blocklist', stages: g.blocklist.stages, action: g.blocklist.action,
        run: (t) => detectBlocklist(t, g.blocklist.terms) },
    ]
  }

  /** Which checks apply to a stage (used by StreamFilter later). */
  checksFor(stage: StageName): Check[] {
    return this.checks.filter((c) => c.stages.includes(stage) && c.action !== 'allow')
  }

  run(stage: StageName, text: string): EngineResult {
    const detections: Detection[] = []
    const toRedact: Detection[] = []
    let decision: ActionName = 'allow'

    for (const check of this.checksFor(stage)) {
      const found = check.run(text)
      if (found.length === 0) continue
      detections.push(...found)
      if (SEVERITY[check.action] > SEVERITY[decision]) decision = check.action
      if (check.action === 'redact' || check.action === 'block') toRedact.push(...found)
    }

    // Redact for 'redact'; for 'block' the text never leaves, but redact anyway
    // so callers can safely include it in (masked) diagnostics.
    const text2 = toRedact.length > 0 ? applyRedactions(text, toRedact) : text
    return {
      verdict: { decision, detections, transformed: decision === 'redact' && text2 !== text },
      text: decision === 'redact' ? text2 : text,
    }
  }
}
