import { useEffect, useMemo, useRef, useState } from 'react';
import { act, navigate, NumberField, Sheet } from '../components/ui';
import { db } from '../db/db';
import { getSideSwitchSec } from '../db/meta';
import type { Id } from '../db/types';
import { amountFieldOf, formatClock, formatNumber } from '../lib/format';
import { useLive } from '../lib/useLive';
import { useNow } from '../lib/useNow';
import { useWakeLock } from '../lib/wakeLock';
import { completeSet, discardSession, finishSession, loadSessionView, untickSet } from './repo';
import { SignedField } from './SessionScreen';
import { guidedSteps, type GuidedStep } from './stretches';

// Stretches guided mode (docs/spec.md, "Stretches"): hold → switch pause →
// next hold, on its own. Progress lives in the database (a finished hold is a
// ticked set); only the running phase is kept here, as timestamps, so the time
// left is always computed from them, never counted.

/** The last seconds of a countdown turn the whole screen orange (like the rest Timer). */
const FINAL_SECONDS = 3;
const PLUS_MS = 10_000;

interface GuidedState {
  /** The set the current step logs. */
  stepId: Id | null;
  /** 'switch' = the pause before a hold; 'active' = the hold (or a "done" step). */
  phase: 'switch' | 'active';
  /** When this phase started (epoch ms). */
  startedAt: number;
  pausedAt: number | null;
  /** Time spent paused in this phase. */
  pausedMs: number;
  /** +10s taps on this hold. */
  extraMs: number;
  /** Steps skipped this time: not logged, not revisited. */
  skipped: Id[];
}

// Kept per session in localStorage so a relaunch picks up where it was. It's
// only the running phase; everything logged is in IndexedDB.
const storageKey = (sessionId: Id) => `gym-progress:guided:${sessionId}`;

function loadState(sessionId: Id): GuidedState | null {
  try {
    const raw = localStorage.getItem(storageKey(sessionId));
    return raw ? (JSON.parse(raw) as GuidedState) : null;
  } catch {
    return null;
  }
}

function saveState(sessionId: Id, state: GuidedState | null): void {
  try {
    if (state) localStorage.setItem(storageKey(sessionId), JSON.stringify(state));
    else localStorage.removeItem(storageKey(sessionId));
  } catch {
    // Private mode or storage blocked: guided mode still works, it just won't survive a relaunch.
  }
}

function fresh(step: GuidedStep, at: number, skipped: Id[]): GuidedState {
  return {
    stepId: step.set.id,
    // Only timed holds get the get-ready / switch-sides pause.
    phase: step.holdSec !== undefined ? 'switch' : 'active',
    startedAt: at,
    pausedAt: null,
    pausedMs: 0,
    extraMs: 0,
    skipped,
  };
}

const SIDE_NAMES = { L: 'Left', R: 'Right' } as const;

function stepTitle(step: GuidedStep): string {
  return step.side ? `${step.exerciseName} · ${SIDE_NAMES[step.side]}` : step.exerciseName;
}

export function GuidedScreen({ sessionId }: { sessionId: Id }) {
  const view = useLive(() => loadSessionView(db, sessionId), [sessionId]);
  const switchSec = useLive(() => getSideSwitchSec(db), []);
  const steps = useMemo(() => (view ? guidedSteps(view) : []), [view]);
  const [state, setStateRaw] = useState<GuidedState | null>(() => loadState(sessionId));
  /** The Stop sheet is open; 'paused-it' = opening it paused the countdown. */
  const [exiting, setExiting] = useState<false | 'open' | 'paused-it'>(false);
  const busy = useRef(false);
  const now = useNow(true, 200);

  const setState = (next: GuidedState | null) => {
    saveState(sessionId, next);
    setStateRaw(next);
  };

  const skipped = state?.skipped ?? [];
  const isPending = (s: GuidedStep) => s.set.doneAt === undefined && !skipped.includes(s.set.id);
  // The stored step stays current even while the database catches up (Back
  // unticks it a moment later; a finished hold is ticked before moving on).
  let index = state?.stepId ? steps.findIndex((s) => s.set.id === state.stepId) : -1;
  if (index < 0) index = steps.findIndex(isPending);
  const step = index >= 0 ? steps[index]! : null;
  const open = view?.session.finishedAt === undefined;
  const allDone = view !== undefined && view !== null && open && step === null;
  const wakeLock = useWakeLock(!!step && state?.pausedAt === null);

  /** The next step still to do after `from`, else an earlier one that was never done. */
  const nextAfter = (from: number, skip: Id[]): GuidedStep | null => {
    const pending = (s: GuidedStep, i: number) => i !== from && s.set.doneAt === undefined && !skip.includes(s.set.id);
    return steps.find((s, i) => i > from && pending(s, i)) ?? steps.find((s, i) => i < from && pending(s, i)) ?? null;
  };

  // On opening: a stored step that's been ticked in the list meanwhile is done; move on.
  const checked = useRef(false);
  useEffect(() => {
    if (checked.current || !view) return;
    checked.current = true;
    const stored = state?.stepId ? steps.find((s) => s.set.id === state.stepId) : undefined;
    if (state?.stepId && stored?.set.doneAt !== undefined) setState({ ...state, stepId: null });
  });

  // No step yet, or the stored one is gone: start the current one fresh.
  useEffect(() => {
    if (busy.current || !open || !checked.current) return;
    if (step && state?.stepId !== step.set.id) setState(fresh(step, Date.now(), skipped));
  });

  const finishStep = (value: number, at: number) => {
    if (!step || !state) return;
    busy.current = true;
    act(async () => {
      try {
        await completeSet(db, step.set.id, amountFieldOf(step.measure), value, at);
        const next = nextAfter(index, state.skipped);
        setState(next ? fresh(next, at, state.skipped) : { ...state, stepId: null });
      } finally {
        busy.current = false;
      }
    });
  };

  // Advance on time. The next phase starts when the previous one ended (not
  // now), so coming back from the background catches up correctly.
  const elapsed = state ? (state.pausedAt ?? now) - state.startedAt - state.pausedMs : 0;
  const switchMs = (switchSec ?? 5) * 1000;
  const holdMs = step?.holdSec !== undefined ? step.holdSec * 1000 + (state?.extraMs ?? 0) : 0;
  useEffect(() => {
    if (!state || !step || state.stepId !== step.set.id || state.pausedAt !== null || busy.current) return;
    if (switchSec === undefined) return;
    if (state.phase === 'switch' && elapsed >= switchMs) {
      setState({ ...state, phase: 'active', startedAt: state.startedAt + state.pausedMs + switchMs, pausedMs: 0, extraMs: 0 });
    } else if (state.phase === 'active' && step.holdSec !== undefined && elapsed >= holdMs) {
      finishStep(Math.round(holdMs / 1000), state.startedAt + state.pausedMs + holdMs);
    }
  });

  if (view === undefined || switchSec === undefined) return null;
  if (view === null || !open) {
    return (
      <div className="guided">
        <div className="guided-body">
          <p className="guided-title">{view === null ? "This session doesn't exist anymore." : 'This session is finished.'}</p>
          <a className="button-primary button-block" href={view ? `#/stretches/session/${sessionId}` : '#/stretches'}>
            {view ? 'See the session' : 'Back to Stretches'}
          </a>
        </div>
      </div>
    );
  }

  const doneCount = steps.filter((s) => s.set.doneAt !== undefined).length;

  const finish = () =>
    act(async () => {
      const result = await finishSession(db, sessionId);
      saveState(sessionId, null);
      navigate(result === 'saved' ? `#/stretches/session/${sessionId}` : '#/stretches');
    });

  const exitSheet = exiting && (
    <Sheet
      title="Stop stretching?"
      onClose={() => {
        // Resume if opening this sheet is what paused it.
        if (exiting === 'paused-it' && state?.pausedAt != null) {
          setState({ ...state, pausedAt: null, pausedMs: state.pausedMs + (Date.now() - state.pausedAt) });
        }
        setExiting(false);
      }}
    >
      <ul className="list">
        {doneCount > 0 && (
          <li className="list-row">
            <button type="button" className="button-plain list-action" onClick={finish}>
              Save what's done ({doneCount} of {steps.length})
            </button>
          </li>
        )}
        <li className="list-row">
          <button
            type="button"
            className="button-plain list-action"
            onClick={() => {
              if (state?.pausedAt === null) setState({ ...state, pausedAt: Date.now() });
              navigate(`#/stretches/session/${sessionId}`);
            }}
          >
            Keep it open for later
          </button>
        </li>
        <li className="list-row">
          <button
            type="button"
            className="button-plain list-action destructive-text"
            onClick={() => {
              if (!window.confirm('Discard this session? Nothing from it will be saved.')) return;
              act(async () => {
                await discardSession(db, sessionId);
                saveState(sessionId, null);
                navigate('#/stretches');
              });
            }}
          >
            Discard
          </button>
        </li>
      </ul>
    </Sheet>
  );

  if (allDone || !step || !state) {
    const skippedCount = steps.length - doneCount;
    return (
      <div className="guided">
        <div className="guided-body">
          <p className="guided-kicker">{view.workout?.name ?? 'Stretches'}</p>
          <p className="guided-title">All done</p>
          <p className="guided-sub">
            {doneCount} of {steps.length} done{skippedCount > 0 ? ` · ${skippedCount} skipped (not saved)` : ''}
          </p>
          <button type="button" className="button-primary button-block" onClick={finish}>
            Finish
          </button>
          <a className="button-plain button-block" href={`#/stretches/session/${sessionId}`}>
            Review sets
          </a>
          {skippedCount > 0 && (
            <button
              type="button"
              className="button-plain button-block"
              onClick={() => {
                const first = steps.find((s) => s.set.doneAt === undefined);
                if (first) setState(fresh(first, Date.now(), []));
              }}
            >
              Do the skipped ones
            </button>
          )}
        </div>
      </div>
    );
  }

  const paused = state.pausedAt !== null;
  const inSwitch = state.phase === 'switch';
  const timed = step.holdSec !== undefined;
  const remainingMs = inSwitch ? switchMs - elapsed : holdMs - elapsed;
  const final = timed && !paused && remainingMs <= FINAL_SECONDS * 1000;
  const previous = index > 0 ? steps[index - 1] : undefined;
  const next = nextAfter(index, state.skipped);
  const switchLabel =
    previous && previous.sessionExerciseId === step.sessionExerciseId && previous.side && previous.side !== step.side
      ? 'Switch sides'
      : doneCount === 0 && index === steps.findIndex((s) => s.set.doneAt === undefined)
        ? 'Get ready'
        : 'Next stretch';

  const back = () =>
    act(async () => {
      if (!previous) return;
      if (previous.set.doneAt !== undefined) await untickSet(db, previous.set.id);
      setState(fresh(previous, Date.now(), state.skipped.filter((id) => id !== previous.set.id)));
    });
  const skip = () => {
    const skippedNow = [...state.skipped, step.set.id];
    const following = nextAfter(index, skippedNow);
    setState(following ? fresh(following, Date.now(), skippedNow) : { ...state, stepId: null, skipped: skippedNow });
  };
  const togglePause = () => {
    const t = Date.now();
    setState(
      paused
        ? { ...state, pausedAt: null, pausedMs: state.pausedMs + (t - state.pausedAt!) }
        : { ...state, pausedAt: t },
    );
  };

  return (
    <div className={`guided${final ? ' guided-final' : ''}`}>
      <div className="guided-top">
        <button
          type="button"
          className="button-plain guided-close"
          onClick={() => {
            if (paused) setExiting('open');
            else {
              setState({ ...state, pausedAt: Date.now() });
              setExiting('paused-it');
            }
          }}
        >
          Stop
        </button>
        <span className="guided-count">
          {Math.min(doneCount + 1, steps.length)} / {steps.length}
        </span>
      </div>

      <div className="guided-body">
        {inSwitch ? (
          <>
            <p className="guided-kicker">{switchLabel}</p>
            <p className="guided-title" dir="auto">
              {stepTitle(step)}
            </p>
            <p className="guided-sub">
              Set {step.setNumber} of {step.totalSets} · {formatClock(step.holdSec ?? 0)}
            </p>
            <button
              type="button"
              className="guided-clock guided-clock-small"
              aria-label="Start now"
              onClick={() => setState({ ...state, phase: 'active', startedAt: Date.now(), pausedAt: null, pausedMs: 0, extraMs: 0 })}
            >
              {Math.max(0, Math.ceil(remainingMs / 1000))}
              <span className="guided-clock-hint">Tap to start now</span>
            </button>
          </>
        ) : (
          <>
            <p className="guided-title" dir="auto">
              {step.exerciseName}
            </p>
            <p className="guided-sub">
              {step.side && <span className="guided-side">{SIDE_NAMES[step.side]}</span>}
              Set {step.setNumber} of {step.totalSets}
            </p>
            {timed ? (
              <div className="guided-clock" aria-live="off">
                {formatClock(remainingMs / 1000)}
                <span
                  className="guided-bar"
                  style={{ transform: `scaleX(${Math.min(1, Math.max(0, elapsed / holdMs))})` }}
                />
              </div>
            ) : (
              <DoneStep key={step.set.id} step={step} onDone={(value) => finishStep(value, Date.now())} />
            )}
          </>
        )}
        {paused && <p className="guided-paused">Paused</p>}
        {step.note && (
          <p className="guided-note" dir="auto">
            {step.note}
          </p>
        )}
        {wakeLock === 'unavailable' && <p className="guided-hint">Keep the screen on</p>}
      </div>

      <div className="guided-bottom">
        {next && (
          <p className="guided-next" dir="auto">
            Next: {stepTitle(next)}
          </p>
        )}
        <div className="guided-controls">
          <button type="button" className="guided-button" onClick={back} disabled={!previous}>
            Back
          </button>
          <button type="button" className="guided-button guided-button-main" onClick={togglePause}>
            {paused ? 'Resume' : 'Pause'}
          </button>
          <button
            type="button"
            className="guided-button"
            disabled={!timed || inSwitch}
            onClick={() => setState({ ...state, extraMs: state.extraMs + PLUS_MS })}
          >
            +10s
          </button>
          <button type="button" className="guided-button" onClick={skip}>
            Skip
          </button>
        </div>
      </div>
      {exitSheet}
    </div>
  );
}

/** A reps drill or a cm measurement: no countdown, enter it and tap Done. */
function DoneStep({ step, onDone }: { step: GuidedStep; onDone: (value: number) => void }) {
  const [value, setValue] = useState<number | undefined>(undefined);
  const [invalid, setInvalid] = useState(false);
  const amount = value ?? step.suggested;
  const label = step.measure === 'cm' ? 'cm' : 'Reps';
  return (
    <div className="guided-done">
      <label className="guided-done-field">
        <span>{label}</span>
        {step.measure === 'cm' ? (
          <SignedField label={label} value={value} placeholder={step.suggested} invalid={invalid} onCommit={setValue} />
        ) : (
          <NumberField
            label={label}
            value={value}
            placeholder={step.suggested === undefined ? '' : formatNumber(step.suggested)}
            invalid={invalid}
            onCommit={(n) => setValue(n === undefined ? undefined : Math.round(n))}
          />
        )}
      </label>
      <button
        type="button"
        className="button-primary button-block"
        onClick={() => {
          if (amount === undefined) setInvalid(true);
          else onDone(amount);
        }}
      >
        Done
      </button>
    </div>
  );
}
