import { useEffect, useState } from 'react';
import { ChevronDownIcon } from '../components/Icons';
import { act, Field, NameSheet, navigate, Sheet } from '../components/ui';
import { db } from '../db/db';
import type { Id, Program, Session, Workout, WorkoutKind } from '../db/types';
import { formatDay, formatDuration, formatTarget, summarizeSets } from '../lib/format';
import { useLive } from '../lib/useLive';
import { addDays, isoDateOf, jerusalemTime } from '../lib/week';
import {
  addWorkout,
  archiveWorkout,
  canDeleteProgram,
  canDeleteWorkout,
  closeStaleSessions,
  createProgram,
  deleteProgram,
  deleteWorkout,
  DEFAULT_REST_SEC,
  getActiveProgram,
  getOpenSession,
  listPrograms,
  listWorkouts,
  loadWorkoutView,
  moveWorkout,
  renameProgram,
  restoreWorkout,
  startNewProgram,
  startSession,
  type WorkoutView,
} from './repo';
import { addStarterRoutine, STARTER_CHECK, STARTER_STRETCHES } from './stretches';

export const KIND_TITLES: Record<WorkoutKind, string> = {
  weights: 'Weights',
  abs: 'Abs',
  stretches: 'Stretches',
};

/** The Weights / Abs / Stretches tab: the active program's workouts. */
export function WorkoutsScreen({ kind }: { kind: WorkoutKind }) {
  useEffect(() => act(closeStaleSessions(db)), []);
  const program = useLive(() => getActiveProgram(db, kind), [kind]);

  if (program === undefined) return null;
  if (program === null) return <CreateProgram kind={kind} />;
  return <ProgramView kind={kind} program={program} />;
}

function CreateProgram({ kind }: { kind: WorkoutKind }) {
  const [sheet, setSheet] = useState(false);
  return (
    <>
      <header className="screen-header screen-header-end">
        <a className="button-plain header-button" href={`#/${kind}/programs`}>
          Programs
        </a>
      </header>
      <h1 className="screen-title">{KIND_TITLES[kind]}</h1>
      {kind === 'stretches' ? (
        <div className="empty-state">
          <p>No stretches yet.</p>
          <p className="empty-state-note">
            The starter routine is a post-lift program: {STARTER_STRETCHES.length} stretches, 2 × 50s each (per side
            where it applies), about 17 minutes, plus a monthly flexibility check of {STARTER_CHECK.length}{' '}
            measurements. Everything in it can be edited.
          </p>
          <button
            type="button"
            className="button-primary empty-state-button"
            onClick={() => act(addStarterRoutine(db))}
          >
            Add starter routine
          </button>
          <button type="button" className="button-plain empty-state-button" onClick={() => setSheet(true)}>
            Create an empty program
          </button>
        </div>
      ) : (
        <div className="empty-state">
          <p>No program yet.</p>
          <p className="empty-state-note">A program groups your {kind === 'abs' ? 'abs ' : ''}workouts.</p>
          <button type="button" className="button-primary empty-state-button" onClick={() => setSheet(true)}>
            Create program
          </button>
        </div>
      )}
      {sheet && (
        <NameSheet
          title="New program"
          initial=""
          submitLabel="Create"
          onClose={() => setSheet(false)}
          onSave={(name) => act(createProgram(db, kind, name))}
        />
      )}
    </>
  );
}

type SheetState = null | 'rename' | 'new-program' | 'add-workout';

function ProgramView({ kind, program }: { kind: WorkoutKind; program: Program }) {
  const workouts = useLive(
    async () => Promise.all((await listWorkouts(db, program.id)).map((w) => loadWorkoutView(db, w))),
    [program.id],
  );
  const archived = useLive(() => listWorkouts(db, program.id, 'archived'), [program.id]);
  // What was never started, and so can be deleted instead of archived.
  const deletable = useLive(async () => {
    const all = await db.workouts.where('programId').equals(program.id).toArray();
    const ids = new Set<Id>();
    for (const w of all) if (await canDeleteWorkout(db, w.id)) ids.add(w.id);
    return { workouts: ids, program: await canDeleteProgram(db, program.id) };
  }, [program.id]);
  const open = useLive(() => getOpenSession(db, kind), [kind]);
  const [editing, setEditing] = useState(false);
  const [expanded, setExpanded] = useState<Id | null>(null);
  const [sheet, setSheet] = useState<SheetState>(null);
  const [logPast, setLogPast] = useState(false);

  if (workouts === undefined || open === undefined) return null;
  const openWorkout = open ? workouts.find((w) => w.workout.id === open.workoutId) : undefined;

  const start = (view: WorkoutView) =>
    act(async () => {
      const session = await startSession(db, view.workout.id);
      // Stretches with timed holds start in guided mode.
      const guided = kind === 'stretches' && view.slots.some((s) => s.exercise?.measure === 'seconds');
      navigate(guided ? `#/stretches/guided/${session.id}` : `#/${kind}/session/${session.id}`);
    });

  return (
    <>
      <header className="screen-header screen-header-between">
        <a className="button-plain header-button" href={`#/${kind}/programs`}>
          Programs
        </a>
        <button type="button" className="button-plain header-button" onClick={() => setEditing(!editing)}>
          {editing ? 'Done' : 'Edit'}
        </button>
      </header>
      <h1 className="screen-title">{KIND_TITLES[kind]}</h1>
      <p className="screen-subtitle" dir="auto">
        {program.name}
      </p>

      {open && !editing && (
        <a className="resume-banner" href={`#/${kind}/session/${open.id}`}>
          <span>
            <span className="resume-banner-title">In progress</span>
            <span className="resume-banner-name" dir="auto">
              {openWorkout?.workout.name ?? 'Workout'}
            </span>
          </span>
          <span className="resume-banner-action">Resume</span>
        </a>
      )}

      {workouts.length === 0 && !editing && (
        <div className="empty-state">
          <p>No workouts in this program yet.</p>
          <button type="button" className="button-primary empty-state-button" onClick={() => setSheet('add-workout')}>
            Add workout
          </button>
        </div>
      )}

      {editing ? (
        <EditList
          kind={kind}
          workouts={workouts}
          archived={archived ?? []}
          deletable={deletable?.workouts ?? new Set()}
          onAdd={() => setSheet('add-workout')}
          onRename={() => setSheet('rename')}
          onNewProgram={() => setSheet('new-program')}
          onDeleteProgram={deletable?.program ? () => confirmDeleteProgram(program) : undefined}
        />
      ) : (
        <div className="cards">
          {workouts.map((view) => (
            <WorkoutCard
              key={view.workout.id}
              kind={kind}
              view={view}
              expanded={expanded === view.workout.id}
              onToggle={() => setExpanded(expanded === view.workout.id ? null : view.workout.id)}
              open={open}
              onStart={() => start(view)}
            />
          ))}
        </div>
      )}

      {!editing && !open && workouts.some((w) => w.slots.length > 0) && (
        <button type="button" className="button-plain subtle-link" onClick={() => setLogPast(true)}>
          Log a past session…
        </button>
      )}

      {logPast && (
        <PastSessionSheet
          workouts={workouts.filter((w) => w.slots.length > 0).map((w) => w.workout)}
          onClose={() => setLogPast(false)}
          onSave={(workoutId, date) =>
            act(async () => {
              const now = Date.now();
              const session = await startSession(db, workoutId, now, Math.min(jerusalemTime(date, 12), now));
              setLogPast(false);
              navigate(`#/${kind}/session/${session.id}`);
            })
          }
        />
      )}
      {sheet === 'add-workout' && (
        <NameSheet
          title="New workout"
          initial=""
          submitLabel="Add"
          hint="e.g. A1, B1, Legs 1"
          onClose={() => setSheet(null)}
          onSave={(name) =>
            act(async () => {
              const workout = await addWorkout(db, program.id, name);
              setSheet(null);
              navigate(`#/${kind}/workout/${workout.id}`);
            })
          }
        />
      )}
      {sheet === 'rename' && (
        <NameSheet
          title="Rename program"
          initial={program.name}
          onClose={() => setSheet(null)}
          onSave={(name) => act(renameProgram(db, program.id, name).then(() => setSheet(null)))}
        />
      )}
      {sheet === 'new-program' && (
        <NameSheet
          title="Start new program"
          initial=""
          submitLabel="Start"
          hint={
            <>
              Copies the workouts, targets, rest times and notes of <bdi>{program.name}</bdi> so you can edit them.{' '}
              <bdi>{program.name}</bdi> is archived and stays browsable under Programs. History is kept.
            </>
          }
          onClose={() => setSheet(null)}
          onSave={(name) =>
            act(async () => {
              if (open) throw new Error('Finish or discard the workout in progress first.');
              await startNewProgram(db, program.id, name);
              setSheet(null);
              setEditing(false);
            })
          }
        />
      )}
    </>
  );
}

/** A workout with its exercises, targets and last session's sets. */
export function WorkoutCard(props: {
  kind: WorkoutKind;
  view: WorkoutView;
  expanded: boolean;
  onToggle: () => void;
  /** Omitted for read-only (archived) programs. */
  open?: Session | null;
  onStart?: () => void;
}) {
  const { kind, view, open } = props;
  const isOpenHere = open?.workoutId === view.workout.id;

  return (
    <section className={`card workout-card${props.expanded ? ' expanded' : ''}`}>
      <button type="button" className="workout-card-head" aria-expanded={props.expanded} onClick={props.onToggle}>
        <span className="workout-card-name" dir="auto">
          {view.workout.name}
        </span>
        <span className="workout-card-meta">
          {isOpenHere ? 'In progress' : view.last ? formatDay(view.last.startedAt) : 'Not done yet'}
        </span>
        <ChevronDownIcon className="chevron" />
      </button>

      {props.expanded && (
        <div className="workout-card-body">
          {view.slots.length === 0 && <p className="muted">No exercises yet.</p>}
          <ul className="slot-list">
            {view.slots.map(({ slot, exercise, previous }) => {
              const measure = exercise?.measure ?? 'reps';
              return (
                <li key={slot.id} className="slot-row">
                  <div className="slot-row-top">
                    <span className="slot-name" dir="auto">
                      {exercise?.name ?? '?'}
                    </span>
                    <span className="slot-target">
                      {formatTarget(slot, measure, exercise?.perSide)}
                      {kind !== 'stretches' && ` · ${formatDuration(slot.restSec ?? DEFAULT_REST_SEC)}`}
                    </span>
                  </div>
                  {previous && (
                    <div className="slot-prev" dir="ltr">
                      {summarizeSets(previous.sets, measure, exercise?.bodyweight ?? false, exercise?.weightUnit ?? 'kg')}
                    </div>
                  )}
                  {slot.note && (
                    <div className="slot-note" dir="auto">
                      {slot.note}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>

          {!props.onStart && view.last && (
            <div className="workout-card-actions">
              <a className="button-plain" href={`#/${kind}/session/${view.last.id}`}>
                Last session
              </a>
            </div>
          )}
          {props.onStart && (
            <div className="workout-card-actions">
              <a className="button-plain" href={`#/${kind}/workout/${view.workout.id}`}>
                Edit
              </a>
              {isOpenHere ? (
                <a className="button-primary" href={`#/${kind}/session/${open!.id}`}>
                  Resume
                </a>
              ) : (
                <button
                  type="button"
                  className="button-primary"
                  disabled={!!open || view.slots.length === 0}
                  onClick={props.onStart}
                >
                  Start
                </button>
              )}
            </div>
          )}
          {open && !isOpenHere && props.onStart && (
            <p className="muted small">Finish the workout in progress before starting another.</p>
          )}
        </div>
      )}
    </section>
  );
}

function EditList(props: {
  kind: WorkoutKind;
  workouts: WorkoutView[];
  archived: { id: Id; name: string }[];
  /** Workouts never started: these get Delete instead of Archive. */
  deletable: Set<Id>;
  onAdd: () => void;
  onRename: () => void;
  onNewProgram: () => void;
  /** Only when no workout of the program was ever started. */
  onDeleteProgram?: () => void;
}) {
  const { workouts, archived, deletable } = props;
  return (
    <>
      <h2 className="section-title">Workouts</h2>
      <ul className="list">
        {workouts.map(({ workout }, i) => (
          <li key={workout.id} className="list-row edit-row">
            <a className="edit-row-name" href={`#/${props.kind}/workout/${workout.id}`} dir="auto">
              {workout.name}
            </a>
            <span className="edit-row-buttons">
              <button
                type="button"
                className="icon-text-button"
                aria-label={`Move ${workout.name} up`}
                disabled={i === 0}
                onClick={() => act(moveWorkout(db, workout.id, -1))}
              >
                ↑
              </button>
              <button
                type="button"
                className="icon-text-button"
                aria-label={`Move ${workout.name} down`}
                disabled={i === workouts.length - 1}
                onClick={() => act(moveWorkout(db, workout.id, 1))}
              >
                ↓
              </button>
              {deletable.has(workout.id) ? (
                <button
                  type="button"
                  className="button-plain destructive-text"
                  onClick={() => confirmDeleteWorkout(workout)}
                >
                  Delete
                </button>
              ) : (
                <button
                  type="button"
                  className="button-plain destructive-text"
                  onClick={() => {
                    if (window.confirm(`Archive ${workout.name}? Its history is kept and you can restore it.`)) {
                      act(archiveWorkout(db, workout.id));
                    }
                  }}
                >
                  Archive
                </button>
              )}
            </span>
          </li>
        ))}
        <li className="list-row">
          <button type="button" className="button-plain list-action" onClick={props.onAdd}>
            + Add workout
          </button>
        </li>
      </ul>

      {archived.length > 0 && (
        <>
          <h2 className="section-title">Archived workouts</h2>
          <ul className="list">
            {archived.map((w) => (
              <li key={w.id} className="list-row">
                <span dir="auto">{w.name}</span>
                <span className="edit-row-buttons">
                  {deletable.has(w.id) && (
                    <button
                      type="button"
                      className="button-plain row-button destructive-text"
                      onClick={() => confirmDeleteWorkout(w)}
                    >
                      Delete
                    </button>
                  )}
                  <button type="button" className="button-plain row-button" onClick={() => act(restoreWorkout(db, w.id))}>
                    Restore
                  </button>
                </span>
              </li>
            ))}
          </ul>
        </>
      )}

      <h2 className="section-title">Program</h2>
      <ul className="list">
        <li className="list-row">
          <button type="button" className="button-plain list-action" onClick={props.onRename}>
            Rename program
          </button>
        </li>
        <li className="list-row">
          <button type="button" className="button-plain list-action" onClick={props.onNewProgram}>
            Start new program…
          </button>
        </li>
        {props.onDeleteProgram && (
          <li className="list-row">
            <button type="button" className="button-plain list-action destructive-text" onClick={props.onDeleteProgram}>
              Delete program…
            </button>
          </li>
        )}
      </ul>
      <p className="section-footer">
        A new program starts as a copy of this one. This one is archived, and its history stays. Delete appears
        only for things that were never logged, e.g. added by mistake.
      </p>
    </>
  );
}

function confirmDeleteWorkout(workout: { id: Id; name: string }) {
  if (window.confirm(`Delete ${workout.name}? It was never started, so no history is lost. This can't be undone.`)) {
    act(deleteWorkout(db, workout.id));
  }
}

/**
 * Asks, then deletes a program none of whose workouts was ever started. For
 * the active one, the previous program (if any) becomes active again.
 */
export function confirmDeleteProgram(program: Program, after?: () => void) {
  act(async () => {
    const previous = program.active
      ? (await listPrograms(db, program.kind))
          .filter((p) => !p.active && p.archivedAt !== undefined)
          .sort((a, b) => b.archivedAt! - a.archivedAt!)[0]
      : undefined;
    const text =
      `Delete the program ${program.name}? None of its workouts was ever started, so no history is lost.` +
      (previous ? ` ${previous.name} becomes the active program again.` : '') +
      " This can't be undone.";
    if (!window.confirm(text)) return;
    await deleteProgram(db, program.id);
    after?.();
  });
}

/** Pick the workout and day of a session done earlier, e.g. in the weeks before the app. */
function PastSessionSheet(props: {
  workouts: Workout[];
  onSave: (workoutId: Id, date: string) => void;
  onClose: () => void;
}) {
  const today = isoDateOf(Date.now());
  const [workoutId, setWorkoutId] = useState(props.workouts[0]?.id ?? '');
  const [date, setDate] = useState(addDays(today, -7));
  const valid = workoutId !== '' && /^\d{4}-\d{2}-\d{2}$/.test(date) && date <= today;
  return (
    <Sheet
      title="Log past session"
      submitLabel="Next"
      submitDisabled={!valid}
      onClose={props.onClose}
      onSubmit={() => props.onSave(workoutId, date)}
    >
      <p className="sheet-text">
        For a workout you did on an earlier day. Tick the sets you did, then Save. No rest timer.
      </p>
      <Field label="Workout">
        <select className="text-field" dir="auto" value={workoutId} onChange={(e) => setWorkoutId(e.target.value)}>
          {props.workouts.map((w) => (
            <option key={w.id} value={w.id}>
              {w.name}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Day">
        <input className="text-field" type="date" max={today} value={date} onChange={(e) => setDate(e.target.value)} />
      </Field>
    </Sheet>
  );
}
