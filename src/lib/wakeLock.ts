import { useEffect, useState } from 'react';

export type WakeLockState = 'off' | 'on' | 'unavailable';

/**
 * Keeps the screen on while `active`. iOS drops the lock when the app goes to
 * the background, so it's requested again when the app becomes visible.
 * Installed iOS web apps support this from iOS 18.4.
 */
export function useWakeLock(active: boolean): WakeLockState {
  const [state, setState] = useState<WakeLockState>('off');

  useEffect(() => {
    if (!active) {
      setState('off');
      return;
    }
    if (!('wakeLock' in navigator)) {
      setState('unavailable');
      return;
    }

    let lock: WakeLockSentinel | null = null;
    let cancelled = false;

    const acquire = async () => {
      if (document.visibilityState !== 'visible' || (lock && !lock.released)) return;
      try {
        const next = await navigator.wakeLock.request('screen');
        if (cancelled) {
          void next.release();
          return;
        }
        lock = next;
        setState('on');
      } catch {
        if (!cancelled) setState('unavailable');
      }
    };

    const onVisibility = () => void acquire();
    document.addEventListener('visibilitychange', onVisibility);
    void acquire();

    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVisibility);
      if (lock && !lock.released) void lock.release().catch(() => {});
    };
  }, [active]);

  return state;
}
