import { liveQuery } from 'dexie';
import { useEffect, useState, type DependencyList } from 'react';

/**
 * Runs a Dexie query and re-runs it whenever the tables it read change.
 * undefined = still loading (so queries should return null for "not found").
 */
export function useLive<T>(query: () => Promise<T>, deps: DependencyList): T | undefined {
  const [state, setState] = useState<{ deps: DependencyList; value: T }>();

  useEffect(() => {
    const subscription = liveQuery(query).subscribe({
      next: (value) => setState({ deps, value }),
      error: (error: unknown) => console.error('Query failed', error),
    });
    return () => subscription.unsubscribe();
  }, deps); // the query closure changes every render; deps say when it really changed

  // Don't show the previous screen's data for a moment after deps change.
  const fresh = state && state.deps.length === deps.length && state.deps.every((d, i) => Object.is(d, deps[i]));
  return fresh ? state.value : undefined;
}
