import type { Detection } from '../types.js'

const PATTERNS: Array<{ entity: string; detector: string; regex: RegExp; score: number }> = [
  { entity: 'AWS_ACCESS_KEY', detector: 'secrets.aws_access_key', score: 0.99,
    regex: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g },
  { entity: 'GITHUB_TOKEN', detector: 'secrets.github_token', score: 0.99,
    regex: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{36,}\b|\bgithub_pat_[A-Za-z0-9_]{60,}\b/g },
  { entity: 'PROVIDER_API_KEY', detector: 'secrets.provider_key', score: 0.95,
    regex: /\bsk-[A-Za-z0-9_-]{20,}\b/g },
  { entity: 'PRIVATE_KEY', detector: 'secrets.private_key', score: 1,
    regex: /-----BEGIN [A-Z ]*PRIVATE KEY-----/g },
  { entity: 'AWS_SECRET_KEY', detector: 'secrets.aws_secret_key', score: 0.6,
    regex: /\baws_secret_access_key\s*[=:]\s*[A-Za-z0-9/+=]{40}\b/gi },
]

export function detectSecrets(text: string): Detection[] {
  const out: Detection[] = []
  for (const p of PATTERNS) {
    for (const m of text.matchAll(p.regex)) {
      out.push({
        detector: p.detector, entity_type: p.entity,
        start: m.index, end: m.index + m[0].length, score: p.score,
      })
    }
  }
  return out.sort((a, b) => a.start - b.start)
}
