import { useEffect } from 'react';
import { formatClock } from '../lib/format';
import { useNow } from '../lib/useNow';
import { useWakeLock } from '../lib/wakeLock';

/** The last seconds of a countdown take over the whole screen, readable from the floor. */
const FINAL_SECONDS = 3;
/** How long "Go" stays up after the countdown ends. */
const END_HOLD_MS = 4000;

export interface TimerProps {
  /** When the countdown ends (epoch ms). */
  endsAt: number;
  /** Full length, for the progress bar. */
  durationMs: number;
  /** Shown above the time, e.g. "Rest · Bench press". */
  label: string;
  /** Called when tapped, and on its own a few seconds after the end. */
  onDismiss: () => void;
}

/**
 * Shared visual countdown (rest timer now, Stretches guided mode later).
 * No sound and no vibration. Remaining time comes from `endsAt`, so it stays
 * right after backgrounding or a relaunch. Keeps the screen on while running.
 */
export function Timer({ endsAt, durationMs, label, onDismiss }: TimerProps) {
  const now = useNow(true);
  const remainingMs = endsAt - now;
  const over = remainingMs <= -END_HOLD_MS;
  const wakeLock = useWakeLock(!over);

  useEffect(() => {
    if (over) onDismiss();
  }, [over, onDismiss]);

  if (over) return null;

  if (remainingMs <= 0) {
    return (
      <button type="button" className="timer-full timer-go" onClick={onDismiss} aria-live="assertive">
        <span className="timer-full-label">{label}</span>
        <span className="timer-full-value">Go</span>
        <span className="timer-full-hint">Tap to close</span>
      </button>
    );
  }

  if (remainingMs <= FINAL_SECONDS * 1000) {
    return (
      <button type="button" className="timer-full timer-final" onClick={onDismiss}>
        <span className="timer-full-label">{label}</span>
        <span className="timer-full-value">{Math.ceil(remainingMs / 1000)}</span>
      </button>
    );
  }

  const progress = durationMs > 0 ? Math.min(1, Math.max(0, 1 - remainingMs / durationMs)) : 0;
  return (
    <button type="button" className="timer-pill" onClick={onDismiss} aria-label={`${label}, tap to close`}>
      <span className="timer-pill-text">
        <span className="timer-pill-label" dir="auto">
          {label}
        </span>
        {wakeLock === 'unavailable' && <span className="timer-pill-hint">Keep the screen on</span>}
      </span>
      <span className="timer-pill-value">{formatClock(remainingMs / 1000)}</span>
      <span className="timer-pill-bar" style={{ transform: `scaleX(${progress})` }} />
    </button>
  );
}
