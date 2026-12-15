import { useQuery as useConvexQuery, type OptionalRestArgsOrSkip } from "convex/react";
import type { DefaultFunctionArgs, FunctionReference } from "convex/server";
import { useDataSource } from "@/hooks/useDataSource";

/**
 * Wraps Convex's `useQuery` and automatically passes the `"skip"` sentinel
 * whenever the active data source is not `"convex"` (i.e., while auth is
 * loading, unauthenticated, or offline in Dexie mode).
 *
 * Preserves React Rules of Hooks (always calls `useDataSource` and `useQuery`
 * unconditionally) and full TypeScript argument/return-type inference.
 */
export function useConvexQueryWhenActive<
  Query extends FunctionReference<"query", "public", DefaultFunctionArgs, unknown>,
>(
  query: Query,
  ...args: OptionalRestArgsOrSkip<Query>
): Query["_returnType"] | undefined {
  const source = useDataSource();
  const effectiveArgs: OptionalRestArgsOrSkip<Query> =
    source === "convex" ? args : ["skip"];

  return useConvexQuery(query, ...effectiveArgs);
}
