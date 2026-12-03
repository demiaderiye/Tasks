/**
 * Runs one async job at a time. A request while a run is in progress schedules exactly
 * one follow-up run (requests coalesce), so the latest state is always processed without
 * piling up runs. Used by the sync coordinator and the reminder reconciler.
 *
 * `dispose()` is for owners that can be unmounted while a run is in flight (Android
 * recreates the activity on some configuration changes and SQLiteProvider then closes
 * the database): no follow-up run starts, and the job checks `isDisposed` to stop early.
 */
export interface SerialRunner {
  /** Resolves when the run that covers this request (including a follow-up) finishes. */
  run(): Promise<void>;
  /** The current run, or an already settled promise when idle. */
  settled(): Promise<void>;
  dispose(): void;
  readonly isDisposed: boolean;
}

/** `job` must not reject: it owns its error handling (a rejection ends the run early). */
export function createSerialRunner(job: () => Promise<void>): SerialRunner {
  let current: Promise<void> | null = null;
  let rerunRequested = false;
  let disposed = false;

  return {
    run() {
      if (disposed) return Promise.resolve();
      if (current) {
        rerunRequested = true;
        return current;
      }
      current = (async () => {
        do {
          rerunRequested = false;
          await job();
        } while (rerunRequested && !disposed);
      })().finally(() => {
        current = null;
      });
      return current;
    },
    settled() {
      return current ?? Promise.resolve();
    },
    dispose() {
      disposed = true;
    },
    get isDisposed() {
      return disposed;
    },
  };
}
