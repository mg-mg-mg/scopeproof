export interface StageContext {
  requestId: string
  payload: unknown
  attempt: number
}

export interface PipelineStage {
  id: string
  status: 'ok' | 'failed' | 'skipped'
  detail?: string
}

export interface Clock {
  now(): number
}

export const systemClock: Clock = { now: () => Date.now() }
