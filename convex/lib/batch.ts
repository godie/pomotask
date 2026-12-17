/**
 * Maximum number of task documents read/processed in a single Convex mutation
 * transaction to keep per-transaction reads and writes safely within Convex limits.
 */
export const MUTATION_BATCH_SIZE = 100;
