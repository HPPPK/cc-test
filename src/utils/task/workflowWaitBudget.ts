/** In-process observation only: never persists a failure or kills a quiet worker. */
export class WorkflowWaitBudget {
  private session = ''
  private observations = new Map<string, { attempt: number; progress: string; since: number; timeouts: number }>()

  constructor(private sessionId: () => string, private now = Date.now) {}

  observe(taskId: string, attempt: number, progress: string, timedOut = false): boolean {
    const session = this.sessionId()
    if (session !== this.session) { this.observations.clear(); this.session = session }
    let entry = this.observations.get(taskId)
    if (!entry || entry.attempt !== attempt || entry.progress !== progress) {
      entry = { attempt, progress, since: this.now(), timeouts: 0 }
      this.observations.delete(taskId)
      this.observations.set(taskId, entry)
      while (this.observations.size > 100) this.observations.delete(this.observations.keys().next().value!)
    }
    if (timedOut) entry.timeouts += 1
    return entry.timeouts >= 2 && this.now() - entry.since >= 120_000
  }

  forget(taskId: string): void { this.observations.delete(taskId) }
}
