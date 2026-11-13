/**
 * Exhaustiveness guard for `switch` statements over union types: the call only type-checks
 * when every member has been handled, and it throws if an unexpected value arrives at
 * runtime (for example from stored or server data written by a newer app version).
 */
export function assertNever(value: never, context: string): never {
  throw new Error(`Unhandled ${context}: ${String(value)}`);
}
