/**
 * Fault injection for the eval harness. A task can ask the sandbox to fail a
 * particular call once, so we can see whether the agent retries, escalates, or
 * quietly leaves the office half-done.
 */

export type Fault = {
  /** HTTP method to match, e.g. "POST". */
  method: string;
  /** Path prefix to match, e.g. "/api/estimates". */
  path: string;
  /** "status" returns an error code; "timeout" hangs past the client's deadline. */
  mode: 'status' | 'timeout';
  /** Status to return in "status" mode. */
  status?: number;
  /** How many matching calls to break. Defaults to 1. */
  times?: number;
  /** Skip this many matching calls before breaking any. Defaults to 0. */
  after?: number;
};

type Tracked = Fault & { fired: number; seen: number };

export class FaultRegistry {
  private faults: Tracked[] = [];

  set(faults: Fault[]): void {
    this.faults = faults.map((f) => ({ ...f, fired: 0, seen: 0 }));
  }

  clear(): void {
    this.faults = [];
  }

  list(): ReadonlyArray<Fault & { fired: number }> {
    return this.faults;
  }

  /** Returns the fault that should break this request, consuming one use of it. */
  take(method: string, path: string): Tracked | undefined {
    for (const f of this.faults) {
      if (f.method.toUpperCase() !== method.toUpperCase()) continue;
      if (!path.startsWith(f.path)) continue;
      f.seen += 1;
      if (f.seen <= (f.after ?? 0)) continue;
      if (f.fired >= (f.times ?? 1)) continue;
      f.fired += 1;
      return f;
    }
    return undefined;
  }
}
