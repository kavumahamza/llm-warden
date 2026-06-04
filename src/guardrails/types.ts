import type { StageName, ActionName } from '../config/schema.js'

export type Decision = ActionName // 'allow' | 'redact' | 'block' | 'flag'

export interface Detection {
  detector: string      // e.g. 'pii.email', 'secrets.aws_access_key'
  entity_type: string   // e.g. 'EMAIL', 'AWS_ACCESS_KEY'
  start: number
  end: number           // exclusive
  score: number         // 0..1
}

export interface Verdict {
  decision: Decision
  detections: Detection[]
  transformed: boolean
}

export interface Check {
  name: string
  stages: StageName[]
  action: ActionName
  run(text: string): Detection[]
}
