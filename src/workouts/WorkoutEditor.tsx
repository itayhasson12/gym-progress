import { useEffect, useState } from 'react';
import { ChevronLeftIcon } from '../components/Icons';
import { act, navigate } from '../components/ui';
import { db } from '../db/db';
import type { Exercise, Id, WorkoutExercise, WorkoutKind } from '../db/types';
import { formatDuration, formatTarget } from '../lib/format';
import { useLive } from '../lib/useLive';
import {
  addSlot,
  archiveSlot,
  archiveWorkout,
  canDeleteWorkout,
  DEFAULT_REST_SEC,
  deleteExerciseIfUnused,
  deleteSlot,
  deleteWorkout,
  listSlots,
  moveSlot,
  renameWorkout,
  slotHasHistory,
  updateExercise,
  updateSlot,
  type SlotTarget,
} from './repo';
import { defaultTarget, ExercisePicker, SlotEditor, type ExerciseChanges } from './sheets';
import { KIND_TITLES } from './WorkoutsScreen';

type EditorSheet =
  | null
  | { type: 'pick' }
  | { type: 'new-slot'; exercise: Exercise; created: boolean }
  | { type: 'edit-slot'; slot: WorkoutExercise; exercise: Exercise; deletable: boolean };

/** Edit a workout template: name, exercises, targets, rest, notes, order. */
export function WorkoutEditor({ kind, workoutId }: { kind: WorkoutKind; workoutId: Id }) {
  const data = useLive(async () => {
    const workout = await db.workouts.get(workoutId);
    if (!workout) return null;
    const program = await db.programs.get(workout.programId);
    const slots = await listSlots(db, workoutId);
    const exercises = await db.exercises.bulkGet(slots.map((s) => s.exerciseId));
    return {
      workout,
      program,
      slots: slots.map((slot, i) => ({ slot, exercise: exercises[i] })),
      // Never started: added by mistake, so it can be deleted rather than archived.
      deletable: await canDeleteWorkout(db, workoutId),
    };
  }, [workoutId]);
  const [name, setName] = useState('');
  const [sheet, setSheet] = useState<EditorSheet>(null);

  const savedName = data?.workout.name;
  useEffect(() => {
    if (savedName !== undefined) setName(savedName);
  }, [savedName]);

  if (data === undefined) return null;

  const back = (
    <header className="screen-header">
      <a className="back-link" href={`#/${kind}`}>
        <ChevronLeftIcon />
        {KIND_TITLES[kind]}
      </a>
    </header>
  );
  if (data === null) {
    return (
      <>
        {back}
        <div className="empty-state">
          <p>This workout doesn't exist.</p>
        </div>
      </>
    );
  }

  const { workout, program, slots } = data;
  const readOnly = !program?.active || workout.archived;

  const commitName = () => {
    if (name.trim() && name.trim() !== workout.name) act(renameWorkout(db, workout.id, name));
    else setName(workout.name);
  };

  const saveSlot = (
    target: SlotTarget,
    exercise: Exercise,
    changes: ExerciseChanges,
    slotId?: Id,
  ) =>
    act(async () => {
      if (
        changes.name !== exercise.name ||
        changes.bodyweight !== (exercise.bodyweight ?? false) ||
        changes.perSide !== exercise.perSide ||
        changes.weightUnit !== (exercise.weightUnit ?? 'kg')
      ) {
        await updateExercise(db, exercise.id, changes);
      }
      if (slotId) await updateSlot(db, slotId, target);
      else await addSlot(db, workout.id, exercise.id, target);
      setSheet(null);
    });

  return (
    <>
      {back}
      {readOnly ? (
        <h1 className="screen-title" dir="auto">
          {workout.name}
        </h1>
      ) : (
        <input
          className="title-input"
          dir="auto"
          aria-label="Workout name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          onBlur={commitName}
          onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
        />
      )}
      {readOnly && <p className="screen-subtitle">Archived. Read only.</p>}

      <h2 className="section-title">Exercises</h2>
      <ul className="list">
        {slots.map(({ slot, exercise }, i) => (
          <li key={slot.id} className="list-row edit-row">
            <button
              type="button"
              className="edit-row-main"
              disabled={readOnly || !exercise}
              onClick={() =>
                exercise &&
                act(async () =>
                  setSheet({ type: 'edit-slot', slot, exercise, deletable: !(await slotHasHistory(db, slot.id)) }),
                )
              }
            >
              <span className="slot-name" dir="auto">
                {exercise?.name ?? '?'}
              </span>
              <span className="slot-target">
                {formatTarget(slot, exercise?.measure ?? 'reps', exercise?.perSide)}
                {kind !== 'stretches' && ` · rest ${formatDuration(slot.restSec ?? DEFAULT_REST_SEC)}`}
              </span>
              {slot.note && (
                <span className="slot-note" dir="auto">
                  {slot.note}
                </span>
              )}
            </button>
            {!readOnly && (
              <span className="edit-row-buttons">
                <button
                  type="button"
                  className="icon-text-button"
                  aria-label="Move up"
                  disabled={i === 0}
                  onClick={() => act(moveSlot(db, slot.id, -1))}
                >
                  ↑
                </button>
                <button
                  type="button"
                  className="icon-text-button"
                  aria-label="Move down"
                  disabled={i === slots.length - 1}
                  onClick={() => act(moveSlot(db, slot.id, 1))}
                >
                  ↓
                </button>
              </span>
            )}
          </li>
        ))}
        {!readOnly && (
          <li className="list-row">
            <button type="button" className="button-plain list-action" onClick={() => setSheet({ type: 'pick' })}>
              + Add exercise
            </button>
          </li>
        )}
      </ul>
      {!readOnly && (
        <p className="section-footer">
          Changes apply to future sessions. Past sessions keep what you actually did. To swap an exercise for good,
          remove it and add the new one; both histories stay.
        </p>
      )}

      {!readOnly && data.deletable && (
        <button
          type="button"
          className="button-destructive button-block archive-workout"
          onClick={() => {
            if (window.confirm(`Delete ${workout.name}? It was never started, so no history is lost. This can't be undone.`)) {
              act(deleteWorkout(db, workout.id).then(() => navigate(`#/${kind}`)));
            }
          }}
        >
          Delete workout
        </button>
      )}
      {!readOnly && !data.deletable && (
        <button
          type="button"
          className="button-destructive button-block archive-workout"
          onClick={() => {
            if (window.confirm(`Archive ${workout.name}? Its history is kept and you can restore it from Edit.`)) {
              act(archiveWorkout(db, workout.id).then(() => navigate(`#/${kind}`)));
            }
          }}
        >
          Archive workout
        </button>
      )}

      {sheet?.type === 'pick' && (
        <ExercisePicker
          kind={kind}
          title="Add exercise"
          onClose={() => setSheet(null)}
          onPick={(exercise, created) => setSheet({ type: 'new-slot', exercise, created })}
        />
      )}
      {sheet?.type === 'new-slot' && (
        <SlotEditor
          kind={kind}
          exercise={sheet.exercise}
          initial={defaultTarget(kind, sheet.exercise.measure)}
          isNew
          onClose={() => {
            // An exercise just created for this slot and then cancelled was a mistake.
            if (sheet.created) act(deleteExerciseIfUnused(db, sheet.exercise.id));
            setSheet(null);
          }}
          onSave={(target, changes) => saveSlot(target, sheet.exercise, changes)}
        />
      )}
      {sheet?.type === 'edit-slot' && (
        <SlotEditor
          kind={kind}
          exercise={sheet.exercise}
          initial={sheet.slot}
          isNew={false}
          onClose={() => setSheet(null)}
          onSave={(target, changes) => saveSlot(target, sheet.exercise, changes, sheet.slot.id)}
          removeLabel={sheet.deletable ? 'Delete from workout' : 'Remove from workout'}
          onRemove={() => {
            if (sheet.deletable) {
              const text = `Delete ${sheet.exercise.name} from ${workout.name}? It was never logged, so no history is lost. This can't be undone.`;
              if (window.confirm(text)) act(deleteSlot(db, sheet.slot.id).then(() => setSheet(null)));
            } else if (window.confirm(`Remove ${sheet.exercise.name} from ${workout.name}? Its history is kept.`)) {
              act(archiveSlot(db, sheet.slot.id).then(() => setSheet(null)));
            }
          }}
        />
      )}
    </>
  );
}
