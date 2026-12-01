import { useCallback, useEffect, useState } from 'react';
import { CheckIcon, ChevronLeftIcon } from '../components/Icons';
import { Timer } from '../components/Timer';
import { act, NumberField, navigate, Sheet } from '../components/ui';
import { db } from '../db/db';
import type { Id, SetLog, WorkoutKind } from '../db/types';
import { formatDay, formatDuration, formatNumber, formatTarget, formatTime, summarizeSets } from '../lib/format';
import { setPendingRest } from '../lib/restAlerts';
import { useLive } from '../lib/useLive';
import {
  addSet,
  addTodayOnly,
  DEFAULT_REST_SEC,
  discardSession,
  finishSession,
  loadSessionView,
  placeholderFor,
  removeFromSession,
  removeLastSet,
  setAmount,
  setSessionNote,
  setWeight,
  swapTodayOnly,
  tickSet,
  untickSet,
  updateSessionExercise,
  type SessionExerciseView,
  type SessionView,
} from './repo';
import { ExercisePicker, NoteSheet, RestSheet } from './sheets';
import { KIND_TITLES } from './WorkoutsScreen';
import { AddPhotosButton } from '../progress/AddPhotos';
import { PhotoThumb } from '../progress/PhotoGrid';
import { listSessionPhotos } from '../progress/repo';

/**
 * The rest countdown the user closed. Kept outside the component so leaving
 * the screen and coming back doesn't bring it back; a running one does come back.
 */
let dismissedRestKey: string | null = null;

type SessionSheet =
  | null
  | { type: 'rest'; ex: SessionExerciseView }
  | { type: 'note'; ex: SessionExerciseView }
  | { type: 'menu'; ex: SessionExerciseView }
  | { type: 'swap'; ex: SessionExerciseView }
  | { type: 'add' };

export function SessionScreen({ kind, sessionId }: { kind: WorkoutKind; sessionId: Id }) {
  const view = useLive(() => loadSessionView(db, sessionId), [sessionId]);

  if (view === undefined) return null;
  const back = (
    <header className="screen-header">
      <a className="back-link" href={`#/${kind}`}>
        <ChevronLeftIcon />
        {KIND_TITLES[kind]}
      </a>
    </header>
  );
  if (view === null) {
    return (
      <>
        {back}
        <div className="empty-state">
          <p>This session doesn't exist anymore.</p>
        </div>
      </>
    );
  }
  return (
    <>
      {back}
      {view.session.finishedAt === undefined ? (
        <OpenSession kind={kind} view={view} />
      ) : (
        <FinishedSession kind={kind} view={view} />
      )}
    </>
  );
}

function FinishedSession({ kind, view }: { kind: WorkoutKind; view: SessionView }) {
  const { session } = view;
  return (
    <>
      <h1 className="screen-title" dir="auto">
        {view.workout?.name ?? 'Workout'}
      </h1>
      <p className="screen-subtitle">
        {session.loggedAt !== undefined
          ? `${formatDay(session.startedAt)} · logged later`
          : `${formatDay(session.startedAt)}, ${formatTime(session.startedAt)}–${formatTime(session.finishedAt!)}`}
      </p>
      <ul className="list">
        {view.exercises.map(({ se, exercise, sets }) => (
          <li key={se.id} className="list-row history-row">
            <span className="slot-name" dir="auto">
              {se.exerciseName}
            </span>
            <span className="slot-prev" dir="ltr">
              {summarizeSets(sets, exercise?.measure ?? 'reps', exercise?.bodyweight ?? false)}
            </span>
            {se.note && (
              <span className="slot-note" dir="auto">
                {se.note}
              </span>
            )}
          </li>
        ))}
      </ul>
      {session.note && (
        <>
          <h2 className="section-title">Session note</h2>
          <p className="card note-card" dir="auto">
            {session.note}
          </p>
        </>
      )}
      {kind === 'weights' && <SessionPhotos sessionId={session.id} />}
    </>
  );
}

/** Progress photos taken after this workout; finishing a workout lands here. */
function SessionPhotos({ sessionId }: { sessionId: Id }) {
  const photos = useLive(() => listSessionPhotos(db, sessionId), [sessionId]);
  if (photos === undefined) return null;
  return (
    <>
      <h2 className="section-title">Progress photos</h2>
      {photos.length > 0 && (
        <div className="photo-grid session-photos">
          {photos.map((photo) => (
            <a key={photo.id} className="photo-cell" href={`#/progress/photo/${photo.id}`} aria-label="Photo">
              <PhotoThumb photo={photo} />
            </a>
          ))}
        </div>
      )}
      <AddPhotosButton
        sessionId={sessionId}
        className="button-plain button-block card add-photos"
        label={photos.length > 0 ? '+ Add another photo' : '+ Add progress photo'}
      />
    </>
  );
}

function OpenSession({ kind, view }: { kind: WorkoutKind; view: SessionView }) {
  const { session } = view;
  const [sheet, setSheet] = useState<SessionSheet>(null);
  const [needsAmount, setNeedsAmount] = useState<Id | null>(null);
  const [dismissed, setDismissed] = useState(dismissedRestKey);
  const [note, setNote] = useState(session.note);
  const past = session.loggedAt !== undefined;

  // The rest countdown follows the most recently ticked set. It's derived from
  // the stored tick time, so it survives leaving the screen or a relaunch.
  let rest: { key: string; endsAt: number; durationMs: number; label: string; exercise: string } | null = null;
  // A past session logged later has no rest timer.
  for (const ex of past ? [] : view.exercises) {
    for (const set of ex.sets) {
      if (set.doneAt === undefined) continue;
      if (rest && set.doneAt <= rest.endsAt - rest.durationMs) continue;
      const durationMs = (ex.se.restSec ?? DEFAULT_REST_SEC) * 1000;
      rest = {
        key: `${set.id}@${set.doneAt}`,
        endsAt: set.doneAt + durationMs,
        durationMs,
        label: `Rest · ${ex.se.exerciseName}`,
        exercise: ex.se.exerciseName,
      };
    }
  }
  const showRest = rest && rest.key !== dismissed && Date.now() < rest.endsAt + 5000;
  const restKey = rest?.key ?? null;

  // A push notification at the end of the rest if the app is in the background
  // by then (lib/restAlerts.ts). Not cleared when leaving this screen: the
  // rest keeps going while you look at another tab.
  const restEndsAt = showRest ? rest!.endsAt : null;
  const restExercise = rest?.exercise;
  useEffect(() => {
    setPendingRest(
      restEndsAt === null ? null : { endsAt: restEndsAt, label: `${restExercise ?? 'Rest'} · next set` },
    );
  }, [restEndsAt, restExercise]);
  const dismissRest = useCallback(() => {
    dismissedRestKey = restKey;
    setDismissed(restKey);
  }, [restKey]);

  const allSets = view.exercises.flatMap((ex) => ex.sets);
  const doneCount = allSets.filter((s) => s.doneAt !== undefined).length;

  const finish = () => {
    const undone = allSets.length - doneCount;
    if (doneCount === 0) {
      if (!window.confirm("Nothing is ticked, so this workout won't be saved. Discard it?")) return;
    } else if (undone > 0) {
      const sets = undone === 1 ? '1 unticked set' : `${undone} unticked sets`;
      if (!window.confirm(`${sets} won't be saved. Finish the workout?`)) return;
    }
    act(async () => {
      const result = await finishSession(db, session.id);
      setPendingRest(null);
      // A live weights workout ends on its summary, which offers a progress photo.
      navigate(result === 'saved' && !past && kind === 'weights' ? `#/${kind}/session/${session.id}` : `#/${kind}`);
    });
  };

  const discard = () => {
    if (!window.confirm('Discard this workout? Nothing from it will be saved.')) return;
    act(async () => {
      await discardSession(db, session.id);
      setPendingRest(null);
      navigate(`#/${kind}`);
    });
  };

  return (
    <>
      <h1 className="screen-title" dir="auto">
        {view.workout?.name ?? 'Workout'}
      </h1>
      <p className="screen-subtitle">
        {past ? `Past session · ${formatDay(session.startedAt)}` : `Started ${formatTime(session.startedAt)}`} · {doneCount}{' '}
        {doneCount === 1 ? 'set' : 'sets'} done
      </p>

      <div className="cards">
        {view.exercises.map((ex) => (
          <ExerciseBlock
            key={ex.se.id}
            ex={ex}
            needsAmount={needsAmount}
            onTick={(set, placeholder) =>
              act(async () => {
                if (set.doneAt !== undefined) {
                  await untickSet(db, set.id);
                  return;
                }
                const ok = await tickSet(db, set.id, placeholder);
                setNeedsAmount(ok ? null : set.id);
              })
            }
            onEditRest={() => setSheet({ type: 'rest', ex })}
            onEditNote={() => setSheet({ type: 'note', ex })}
            onMenu={() => setSheet({ type: 'menu', ex })}
          />
        ))}
      </div>

      <button type="button" className="button-plain button-block add-today" onClick={() => setSheet({ type: 'add' })}>
        + Add exercise (today only)
      </button>

      <h2 className="section-title">Session note</h2>
      <textarea
        className="text-field session-note"
        dir="auto"
        rows={3}
        placeholder="Only for this session"
        value={note}
        onChange={(e) => {
          setNote(e.target.value);
          act(setSessionNote(db, session.id, e.target.value));
        }}
      />

      <div className="session-actions">
        <button type="button" className="button-destructive" onClick={discard}>
          Discard
        </button>
        <button type="button" className="button-primary" onClick={finish}>
          {past ? 'Save workout' : 'Finish workout'}
        </button>
      </div>

      {showRest && rest && (
        <Timer
          key={rest.key}
          endsAt={rest.endsAt}
          durationMs={rest.durationMs}
          label={rest.label}
          onDismiss={dismissRest}
        />
      )}

      {sheet?.type === 'rest' && (
        <RestSheet
          initialSec={sheet.ex.se.restSec ?? DEFAULT_REST_SEC}
          onClose={() => setSheet(null)}
          onSave={(restSec) => act(updateSessionExercise(db, sheet.ex.se.id, { restSec }).then(() => setSheet(null)))}
        />
      )}
      {sheet?.type === 'note' && (
        <NoteSheet
          title="Exercise note"
          initial={sheet.ex.se.note}
          hint={
            sheet.ex.se.workoutExerciseId
              ? 'Also updates the workout, so it carries over to next time.'
              : 'This exercise is for today only, so the note stays with this session.'
          }
          onClose={() => setSheet(null)}
          onSave={(n) => act(updateSessionExercise(db, sheet.ex.se.id, { note: n }).then(() => setSheet(null)))}
        />
      )}
      {sheet?.type === 'menu' && (
        <Sheet title={sheet.ex.se.exerciseName} onClose={() => setSheet(null)}>
          <ul className="list">
            <li className="list-row">
              <button type="button" className="button-plain list-action" onClick={() => setSheet({ type: 'swap', ex: sheet.ex })}>
                Swap for today…
              </button>
            </li>
            <li className="list-row">
              <button
                type="button"
                className="button-plain list-action destructive-text"
                onClick={() => act(removeFromSession(db, sheet.ex.se.id).then(() => setSheet(null)))}
              >
                Skip today
              </button>
            </li>
          </ul>
          <p className="sheet-text">Only this session changes. The workout stays as it is.</p>
        </Sheet>
      )}
      {sheet?.type === 'swap' && (
        <ExercisePicker
          kind={kind}
          title="Swap for today"
          onClose={() => setSheet(null)}
          onPick={(exercise) => act(swapTodayOnly(db, sheet.ex.se.id, exercise.id).then(() => setSheet(null)))}
        />
      )}
      {sheet?.type === 'add' && (
        <ExercisePicker
          kind={kind}
          title="Add for today"
          onClose={() => setSheet(null)}
          onPick={(exercise) => act(addTodayOnly(db, session.id, exercise.id).then(() => setSheet(null)))}
        />
      )}
    </>
  );
}

function ExerciseBlock(props: {
  ex: SessionExerciseView;
  needsAmount: Id | null;
  onTick: (set: SetLog, placeholder: SetLog | undefined) => void;
  onEditRest: () => void;
  onEditNote: () => void;
  onMenu: () => void;
}) {
  const { se, exercise, sets, previous } = props.ex;
  const measure = exercise?.measure ?? 'reps';
  const bodyweight = exercise?.bodyweight ?? false;

  return (
    <section className="card exercise-block">
      <div className="exercise-head">
        <h3 className="exercise-name" dir="auto">
          {se.exerciseName}
        </h3>
        <button type="button" className="icon-text-button more-button" aria-label="Exercise options" onClick={props.onMenu}>
          •••
        </button>
      </div>
      <div className="exercise-meta">
        {formatTarget(se, measure) && <span>{formatTarget(se, measure)}</span>}
        <button type="button" className="chip" onClick={props.onEditRest}>
          Rest {formatDuration(se.restSec ?? DEFAULT_REST_SEC)}
        </button>
        {se.workoutExerciseId === null && <span className="badge">Today only</span>}
      </div>
      {se.note ? (
        <button type="button" className="exercise-note" dir="auto" onClick={props.onEditNote}>
          {se.note}
        </button>
      ) : (
        <button type="button" className="button-plain add-note" onClick={props.onEditNote}>
          + Note
        </button>
      )}
      {previous && (
        <p className="exercise-prev">
          Last time ({formatDay(previous.startedAt)}):{' '}
          <span dir="ltr">{summarizeSets(previous.sets, measure, bodyweight)}</span>
        </p>
      )}

      <div className="set-table" role="table" aria-label={`${se.exerciseName} sets`}>
        <div className="set-row set-head" role="row">
          <span role="columnheader">Set</span>
          <span role="columnheader">{bodyweight ? '+kg' : 'kg'}</span>
          <span role="columnheader">{measure === 'seconds' ? 'Sec' : 'Reps'}</span>
          <span role="columnheader" className="visually-hidden">
            Done
          </span>
        </div>
        {sets.map((set, i) => (
          <SetRow
            key={set.id}
            set={set}
            index={i}
            placeholder={placeholderFor(previous, i)}
            measure={measure}
            bodyweight={bodyweight}
            invalid={props.needsAmount === set.id}
            onTick={props.onTick}
          />
        ))}
      </div>
      <div className="exercise-actions">
        <button type="button" className="button-plain" onClick={() => act(addSet(db, se.id))}>
          + Set
        </button>
        {sets.length > 1 && sets.at(-1)?.doneAt === undefined && (
          <button type="button" className="button-plain" onClick={() => act(removeLastSet(db, se.id))}>
            − Set
          </button>
        )}
      </div>
    </section>
  );
}

function SetRow(props: {
  set: SetLog;
  index: number;
  placeholder: SetLog | undefined;
  measure: 'reps' | 'seconds';
  bodyweight: boolean;
  invalid: boolean;
  onTick: (set: SetLog, placeholder: SetLog | undefined) => void;
}) {
  const { set, placeholder, measure, bodyweight } = props;
  const done = set.doneAt !== undefined;
  const amountField = measure === 'seconds' ? 'seconds' : 'reps';
  const amountPlaceholder = placeholder?.[amountField];

  return (
    <div className={`set-row${done ? ' done' : ''}`} role="row">
      <span className="set-index" role="cell">
        {props.index + 1}
      </span>
      <span role="cell">
        {bodyweight ? (
          <LoadField set={set} placeholder={placeholder} />
        ) : (
          <NumberField
            label={`Set ${props.index + 1} weight in kg`}
            decimals
            value={set.weightKg}
            placeholder={placeholder?.weightKg != null ? formatNumber(placeholder.weightKg) : ''}
            onCommit={(n) => act(setWeight(db, set.id, n ?? null))}
          />
        )}
      </span>
      <span role="cell">
        <NumberField
          label={`Set ${props.index + 1} ${amountField}`}
          value={set[amountField]}
          placeholder={amountPlaceholder !== undefined ? String(amountPlaceholder) : ''}
          invalid={props.invalid}
          onCommit={(n) => act(setAmount(db, set.id, amountField, n === undefined ? undefined : Math.round(n)))}
        />
      </span>
      <span role="cell">
        <button
          type="button"
          className="tick"
          aria-pressed={done}
          aria-label={done ? `Untick set ${props.index + 1}` : `Tick set ${props.index + 1} done`}
          onClick={() => props.onTick(set, placeholder)}
        >
          <CheckIcon />
        </button>
      </span>
    </div>
  );
}

/**
 * Added load for bodyweight exercises. The iOS number pad has no minus key,
 * so a +/− button sets the sign (− = assisted).
 */
function LoadField({ set, placeholder }: { set: SetLog; placeholder: SetLog | undefined }) {
  const placeholderKg = placeholder?.weightKg ?? null;
  const [negative, setNegative] = useState(
    set.weightKg !== null ? set.weightKg < 0 : placeholderKg !== null && placeholderKg < 0,
  );
  useEffect(() => {
    if (set.weightKg !== null && set.weightKg !== 0) setNegative(set.weightKg < 0);
  }, [set.weightKg]);

  const commit = (abs: number | undefined) =>
    act(setWeight(db, set.id, abs === undefined ? null : negative ? -Math.abs(abs) : Math.abs(abs)));

  return (
    <span className="load-field">
      <button
        type="button"
        className="load-sign"
        aria-label={negative ? 'Assisted (minus). Tap for added weight' : 'Added weight (plus). Tap for assisted'}
        onClick={() => {
          setNegative(!negative);
          if (set.weightKg !== null && set.weightKg !== 0) act(setWeight(db, set.id, -set.weightKg));
        }}
      >
        {negative ? '−' : '+'}
      </button>
      <NumberField
        label="Added load in kg (empty or 0 = bodyweight)"
        decimals
        value={set.weightKg === null ? null : Math.abs(set.weightKg)}
        placeholder={placeholderKg === null ? '0' : formatNumber(Math.abs(placeholderKg))}
        onCommit={commit}
      />
    </span>
  );
}
