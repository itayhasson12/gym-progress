import { useEffect, useState } from 'react';

/**
 * The current time, refreshed every `intervalMs` while `active`. The interval
 * only triggers re-renders; callers compute durations from timestamps, never
 * by counting ticks, so time stays right after the app was in the background.
 */
export function useNow(active: boolean, intervalMs = 250): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const id = window.setInterval(() => setNow(Date.now()), intervalMs);
    const onVisible = () => setNow(Date.now());
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [active, intervalMs]);
  return now;
}
