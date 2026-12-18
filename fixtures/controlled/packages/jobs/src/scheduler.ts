import { processJob, type Job } from './queueWorker'

export interface Schedule {
  everyMs: number
  jobs: Job[]
}

/** A small in-process scheduler used by the export worker and by tests. */
export function createScheduler(schedule: Schedule) {
  let timer: Timer | null = null
  return {
    start(): void {
      timer = setInterval(() => {
        for (const job of schedule.jobs) void processJob(job)
      }, schedule.everyMs)
    },
    stop(): void {
      if (timer) clearInterval(timer)
      timer = null
    },
  }
}
