import { useCallback, useEffect, useState } from 'react';
import { CheckIcon, ChevronLeftIcon } from '../components/Icons';
import { Timer } from '../components/Timer';
import { act, NumberField, navigate, Sheet } from '../components/ui';
import { db } from '../db/db';
import type { Id, Measure, SetLog, WeightUnit, WorkoutKind } from '../db/types';
import {
  amountFieldOf,
  formatDay,
  formatDuration,
  formatNumber,
  formatTarget,
  formatTime,
  summarizeSets,
} from '../lib/format';
import { setPendingRest } from '../lib/restAlerts';
import { formatWeightNumber, roundForEntry, weightIn } from '../lib/units';
import { useLive } from '../lib/useLive';
import {
  addSet,
  addTodayOnly,
  DEFAULT_REST_SEC,
  deleteFinishedSession,
  discardSession,
  finishSession,
  getActiveProgram,
  getOpenSession,
  lastSetRows,
  listSlots,
  listWorkouts,
  loadSessionView,
  placeholderFor,
  removeFromSession,
  removeLastSet,
  setAmount,
  setSessionNote,
  setWeight,
  sideOrdinal,
  startSession,
  swapTodayOnly,
  tickSet,
  unitOf,
  untickSet,
  updateExercise,
  updateSessionExercise,
  type SessionExerciseView,
  type SessionView,
} from './repo';
import { ExercisePicker, NoteSheet, RestSheet, UnitToggle } from './sheets';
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
              {summarizeSets(sets, exercise?.measure ?? 'reps', exercise?.bodyweight ?? false, unitOf(exercise))}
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
      {kind === 'weights' && session.loggedAt === undefined && <StartStretches finishedAt={session.finishedAt!} />}
      <button
        type="button"
        className="button-destructive button-block delete-session"
        onClick={() => {
          const name = view.workout?.name ?? 'this workout';
          if (!window.confirm(`Delete ${name} from ${formatDay(session.startedAt)}? Its sets are removed from your history, weeks and stats. Photos stay. This can't be undone.`)) return;
          act(deleteFinishedSession(db, session.id).then(() => navigate(`#/${kind}`)));
        }}
      >
        Delete session
      </button>
    </>
  );
}

/** "Start stretches" shows on a weights session's summary for this long after it finished. */
const START_STRETCHES_WITHIN_MS = 3 * 60 * 60 * 1000;

/** After lifting: start the active Stretches workout right away. */
function StartStretches({ finishedAt }: { finishedAt: number }) {
  const data = useLive(async () => {
    const program = await getActiveProgram(db, 'stretches');
    if (!program) return null;
    const workouts = [];
    for (const w of await listWorkouts(db, program.id)) {
      const slots = await listSlots(db, w.id);
      const exercises = await db.exercises.bulkGet(slots.map((s) => s.exerciseId));
      // The monthly check (measured in cm) isn't a post-lift stretch.
      if (exercises.some((e) => e?.measure === 'seconds')) workouts.push(w);
    }
    return { workouts, open: await getOpenSession(db, 'stretches') };
  }, []);
  if (!data || data.workouts.length === 0 || Date.now() - finishedAt > START_STRETCHES_WITHIN_MS) return null;
  if (data.open) {
    return (
      <a className="button-primary button-block start-stretches" href={`#/stretches/session/${data.open.id}`}>
        Resume stretches
      </a>
    );
  }
  return (
    <>
      {data.workouts.map((w) => (
        <button
          key={w.id}
          type="button"
          className="button-primary button-block start-stretches"
          onClick={() =>
            act(async () => {
              const session = await startSession(db, w.id);
              navigate(`#/stretches/guided/${session.id}`);
            })
          }
        >
          Start stretches
          {data.workouts.length > 1 && (
            <>
              {' · '}
              <bdi>{w.name}</bdi>
            </>
          )}
        </button>
      ))}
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
  // A past session logged later has no rest timer, and stretches have none.
  for (const ex of past || kind === 'stretches' ? [] : view.exercises) {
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
  // A rest of 0 (between the moves of a circuit) shows no timer, but still
  // replaces the previous one: the round rest is over once you move on.
  const showRest = rest && rest.durationMs > 0 && rest.key !== dismissed && Date.now() < rest.endsAt + 5000;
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
  const canGuide = kind === 'stretches' && !past && doneCount < allSets.length;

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

      {canGuide && (
        <a className="button-primary button-block start-guided" href={`#/stretches/guided/${session.id}`}>
          {doneCount > 0 ? 'Continue guided' : 'Start guided'}
        </a>
      )}

      <div className="cards">
        {view.exercises.map((ex) => (
          <ExerciseBlock
            key={ex.se.id}
            kind={kind}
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
          {(() => {
            // Live from the view, so the toggle follows a change right away.
            const exercise = view.exercises.find((e) => e.se.id === sheet.ex.se.id)?.exercise;
            if (!exercise || kind === 'stretches' || exercise.measure === 'cm') return null;
            return (
              <div className="field">
                <span className="field-label">Weight unit</span>
                <UnitToggle
                  value={unitOf(exercise)}
                  onChange={(weightUnit) => act(updateExercise(db, exercise.id, { weightUnit }))}
                />
                <span className="field-hint">
                  For this exercise from now on, in every workout. Sets already logged keep their unit.
                </span>
              </div>
            );
          })()}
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
  kind: WorkoutKind;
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
  const unit = unitOf(exercise);
  // Stretches and measurements have no weight column.
  const showWeight = props.kind !== 'stretches' && measure !== 'cm';
  const target = formatTarget(se, measure, sets.some((s) => s.side !== null));
  const lastRows = lastSetRows(sets);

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
        {target && <span>{target}</span>}
        {props.kind !== 'stretches' && (
          <button type="button" className="chip" onClick={props.onEditRest}>
            Rest {formatDuration(se.restSec ?? DEFAULT_REST_SEC)}
          </button>
        )}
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
          <span dir="ltr">{summarizeSets(previous.sets, measure, bodyweight, unit)}</span>
        </p>
      )}

      <div className="set-table" role="table" aria-label={`${se.exerciseName} sets`}>
        <div className={`set-row set-head${showWeight ? '' : ' no-weight'}`} role="row">
          <span role="columnheader">Set</span>
          {showWeight && <span role="columnheader">{bodyweight ? `+${unit}` : unit}</span>}
          <span role="columnheader">{AMOUNT_HEADERS[measure]}</span>
          <span role="columnheader" className="visually-hidden">
            Done
          </span>
        </div>
        {sets.map((set, i) => (
          <SetRow
            key={set.id}
            set={set}
            label={set.side === null ? String(i + 1) : `${sideOrdinal(sets, i) + 1}${set.side}`}
            placeholder={placeholderFor(previous, sideOrdinal(sets, i), set.side)}
            measure={measure}
            bodyweight={bodyweight}
            unit={unit}
            showWeight={showWeight}
            invalid={props.needsAmount === set.id}
            onTick={props.onTick}
          />
        ))}
      </div>
      <div className="exercise-actions">
        <button type="button" className="button-plain" onClick={() => act(addSet(db, se.id))}>
          + Set
        </button>
        {lastRows.length < sets.length && lastRows.every((s) => s.doneAt === undefined) && (
          <button type="button" className="button-plain" onClick={() => act(removeLastSet(db, se.id))}>
            − Set
          </button>
        )}
      </div>
    </section>
  );
}

const AMOUNT_HEADERS: Record<Measure, string> = { reps: 'Reps', seconds: 'Sec', cm: 'cm' };

function SetRow(props: {
  set: SetLog;
  /** "1", or "1L" / "1R" per side. */
  label: string;
  placeholder: SetLog | undefined;
  measure: Measure;
  bodyweight: boolean;
  /** The exercise's current unit: weights are shown and typed in it. */
  unit: WeightUnit;
  showWeight: boolean;
  invalid: boolean;
  onTick: (set: SetLog, placeholder: SetLog | undefined) => void;
}) {
  const { set, placeholder, measure, bodyweight, unit } = props;
  const done = set.doneAt !== undefined;
  const amountField = amountFieldOf(measure);
  const amountPlaceholder = placeholder?.[amountField];
  const name = `Set ${props.label}`;

  return (
    <div className={`set-row${done ? ' done' : ''}${props.showWeight ? '' : ' no-weight'}`} role="row">
      <span className="set-index" role="cell">
        {props.label}
      </span>
      {props.showWeight && (
        <span role="cell">
          {bodyweight ? (
            <LoadField set={set} placeholder={placeholder} unit={unit} />
          ) : (
            <NumberField
              label={`${name} weight in ${unit}`}
              decimals
              value={shownWeight(set, unit)}
              placeholder={placeholder?.weight != null ? formatWeightNumber(weightIn(placeholder, unit)!) : ''}
              onCommit={(n) => act(setWeight(db, set.id, n ?? null))}
            />
          )}
        </span>
      )}
      <span role="cell">
        {measure === 'cm' ? (
          <SignedField
            label={`${name} cm`}
            value={set.cm}
            placeholder={amountPlaceholder}
            invalid={props.invalid}
            onCommit={(n) => act(setAmount(db, set.id, 'cm', n))}
          />
        ) : (
          <NumberField
            label={`${name} ${amountField}`}
            value={set[amountField]}
            placeholder={amountPlaceholder !== undefined ? String(amountPlaceholder) : ''}
            invalid={props.invalid}
            onCommit={(n) => act(setAmount(db, set.id, amountField, n === undefined ? undefined : Math.round(n)))}
          />
        )}
      </span>
      <span role="cell">
        <button
          type="button"
          className="tick"
          aria-pressed={done}
          aria-label={done ? `Untick set ${props.label}` : `Tick set ${props.label} done`}
          onClick={() => props.onTick(set, placeholder)}
        >
          <CheckIcon />
        </button>
      </span>
    </div>
  );
}

/**
 * A set's weight as shown in its input: in the exercise's unit. A weight typed
 * before the unit was switched is shown converted (rounded); it's only saved
 * in the new unit if it's edited.
 */
function shownWeight(set: SetLog, unit: WeightUnit): number | null {
  if (set.weight === null || set.unit === unit) return set.weight;
  return roundForEntry(weightIn(set, unit)!);
}

/**
 * Added load for bodyweight exercises. The iOS number pad has no minus key,
 * so a +/− button sets the sign (− = assisted).
 */
function LoadField({ set, placeholder, unit }: { set: SetLog; placeholder: SetLog | undefined; unit: WeightUnit }) {
  const placeholderLoad = placeholder ? weightIn(placeholder, unit) : null;
  const load = shownWeight(set, unit);
  const [negative, setNegative] = useState(
    load !== null ? load < 0 : placeholderLoad !== null && placeholderLoad < 0,
  );
  useEffect(() => {
    if (load !== null && load !== 0) setNegative(load < 0);
  }, [load]);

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
          if (load !== null && load !== 0) act(setWeight(db, set.id, -load));
        }}
      >
        {negative ? '−' : '+'}
      </button>
      <NumberField
        label={`Added load in ${unit} (empty or 0 = bodyweight)`}
        decimals
        value={load === null ? null : Math.abs(load)}
        placeholder={placeholderLoad === null ? '0' : formatWeightNumber(Math.abs(placeholderLoad))}
        onCommit={commit}
      />
    </span>
  );
}

/**
 * A measurement that can be negative (toe touch short of the toes). The iOS
 * number pad has no minus key, so a +/− button sets the sign.
 */
export function SignedField(props: {
  label: string;
  value: number | undefined;
  placeholder: number | undefined;
  invalid?: boolean;
  onCommit: (value: number | undefined) => void;
}) {
  const { value, placeholder } = props;
  const [negative, setNegative] = useState(
    value !== undefined ? value < 0 : placeholder !== undefined && placeholder < 0,
  );
  useEffect(() => {
    if (value !== undefined && value !== 0) setNegative(value < 0);
  }, [value]);

  return (
    <span className="load-field">
      <button
        type="button"
        className="load-sign"
        aria-label={negative ? 'Minus. Tap for plus' : 'Plus. Tap for minus'}
        onClick={() => {
          setNegative(!negative);
          if (value !== undefined && value !== 0) props.onCommit(-value);
        }}
      >
        {negative ? '−' : '+'}
      </button>
      <NumberField
        label={props.label}
        decimals
        invalid={props.invalid}
        value={value === undefined ? undefined : Math.abs(value)}
        placeholder={placeholder === undefined ? '' : formatNumber(Math.abs(placeholder))}
        onCommit={(abs) => props.onCommit(abs === undefined ? undefined : negative ? -Math.abs(abs) : Math.abs(abs))}
      />
    </span>
  );
}
