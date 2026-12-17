/**
 * Maximum number of task documents read/processed in a single Convex mutation
 * transaction to keep per-transaction reads and writes safely within Convex limits.
 */
export const MUTATION_BATCH_SIZE = 100;

/**
 * Delay in milliseconds between self-scheduled watchdog continuation batches
 * to smooth background load and avoid competing with interactive user traffic.
 */
export const WATCHDOG_CONTINUATION_DELAY_MS = 1000;

