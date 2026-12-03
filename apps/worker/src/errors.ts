/** Thrown by `ctx.progress()` when the job row was canceled; the runner stops quietly. */
export class JobCanceledError extends Error {
  constructor(readonly jobId: string) {
    super(`job ${jobId} was canceled`);
    this.name = 'JobCanceledError';
  }
}
