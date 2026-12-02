import { useState } from 'react';
import { act, Field, Sheet } from '../components/ui';
import { db } from '../db/db';
import type { Exercise, Measure, WeightUnit, WorkoutKind } from '../db/types';
import { formatDuration, formatNumber, parseDuration, parseNumber } from '../lib/format';
import { useLive } from '../lib/useLive';
import { countSetsNotIn, createExercise, listExercises, relabelSetUnits, type SlotTarget } from './repo';

/** Pick an exercise from the global library, or create a new one. */
export function ExercisePicker(props: {
  kind: WorkoutKind;
  title: string;
  /** `created`: the exercise was just made here, not picked from the library. */
  onPick: (exercise: Exercise, created: boolean) => void;
  onClose: () => void;
}) {
  const exercises = useLive(() => listExercises(db), []);
  const [query, setQuery] = useState('');
  const stretches = props.kind === 'stretches';
  const [measure, setMeasure] = useState<Measure>(stretches ? 'seconds' : 'reps');
  const [bodyweight, setBodyweight] = useState(props.kind === 'abs');
  const [perSide, setPerSide] = useState(stretches);

  const q = query.trim().toLocaleLowerCase();
  const matches = (exercises ?? []).filter((e) => e.name.toLocaleLowerCase().includes(q));
  const exact = matches.some((e) => e.name.toLocaleLowerCase() === q);

  const create = () =>
    act(async () => {
      props.onPick(
        await createExercise(db, { name: query, measure, bodyweight: stretches ? false : bodyweight, perSide }),
        true,
      );
    });

  return (
    <Sheet title={props.title} onClose={props.onClose}>
      <input
        className="text-field"
        type="search"
        dir="auto"
        autoFocus
        placeholder="Search or type a new name"
        aria-label="Exercise name"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />

      {q !== '' && !exact && (
        <div className="create-box">
          <p className="create-box-title">
            New exercise: <bdi>{query.trim()}</bdi>
          </p>
          <div className="segmented" role="radiogroup" aria-label="Measured in">
            {(stretches ? (['seconds', 'reps', 'cm'] as const) : (['reps', 'seconds'] as const)).map((m) => (
              <button
                key={m}
                type="button"
                role="radio"
                aria-checked={measure === m}
                className="segment"
                onClick={() => setMeasure(m)}
              >
                {MEASURE_NAMES[m]}
              </button>
            ))}
          </div>
          {stretches && measure === 'cm' && (
            <p className="sheet-text">A flexibility measurement, e.g. toe touch. Bigger = better.</p>
          )}
          {!stretches && (
            <label className="check-row">
              <input type="checkbox" checked={bodyweight} onChange={(e) => setBodyweight(e.target.checked)} />
              Bodyweight exercise (weight = added load)
            </label>
          )}
          <label className="check-row">
            <input type="checkbox" checked={perSide} onChange={(e) => setPerSide(e.target.checked)} />
            Per side (left and right logged separately)
          </label>
          <button type="button" className="button-primary button-block" onClick={create}>
            Create
          </button>
        </div>
      )}

      <ul className="list picker-list">
        {matches.map((exercise) => (
          <li key={exercise.id}>
            <button type="button" className="list-row list-button" onClick={() => props.onPick(exercise, false)}>
              <span dir="auto">{exercise.name}</span>
              <span className="list-value">
                {MEASURE_NAMES[exercise.measure]}
                {exercise.perSide ? ' · per side' : ''}
                {exercise.bodyweight ? ' · BW' : ''}
              </span>
            </button>
          </li>
        ))}
        {exercises && matches.length === 0 && q === '' && (
          <li className="list-row list-empty">No exercises yet. Type a name to create one.</li>
        )}
      </ul>
    </Sheet>
  );
}

const MEASURE_NAMES: Record<Measure, string> = { reps: 'Reps', seconds: 'Seconds', cm: 'cm' };

export function defaultTarget(kind: WorkoutKind, measure: Measure): SlotTarget {
  if (measure === 'cm') return { targetSets: 1, note: '' };
  // Stretches (docs/spec.md): 2 × 50s per side, no rest timer.
  if (kind === 'stretches' && measure === 'seconds') return { targetSets: 2, targetSeconds: 50, note: '' };
  if (kind === 'stretches') return { targetSets: 2, repMin: 10, repMax: 10, note: '' };
  if (measure === 'seconds') return { targetSets: 3, targetSeconds: 30, restSec: 60, note: '' };
  if (kind === 'abs') return { targetSets: 3, repMin: 12, repMax: 15, restSec: 60, note: '' };
  return { targetSets: 3, repMin: 8, repMax: 12, restSec: 90, note: '' };
}

export interface ExerciseChanges {
  name: string;
  bodyweight: boolean;
  perSide: boolean;
  weightUnit: WeightUnit;
}

/**
 * kg / lb for one exercise (e.g. a cable stack in lb). Switching never changes
 * logged sets: they keep the unit they were entered in.
 */
export function UnitToggle(props: { value: WeightUnit; onChange: (unit: WeightUnit) => void }) {
  return (
    <div className="segmented" role="radiogroup" aria-label="Weight unit">
      {(['kg', 'lb'] as const).map((u) => (
        <button
          key={u}
          type="button"
          role="radio"
          aria-checked={props.value === u}
          className="segment"
          onClick={() => props.onChange(u)}
        >
          {u}
        </button>
      ))}
    </div>
  );
}

const numText = (n: number | undefined) => (n === undefined ? '' : formatNumber(n));

/** Edit one exercise slot of a template: target, rest, note, and the exercise itself. */
export function SlotEditor(props: {
  kind: WorkoutKind;
  exercise: Exercise;
  initial: SlotTarget;
  isNew: boolean;
  onSave: (target: SlotTarget, exercise: ExerciseChanges) => void;
  onRemove?: () => void;
  /** Label of the remove button; default "Remove from workout". */
  removeLabel?: string;
  onClose: () => void;
}) {
  const { exercise, initial } = props;
  const [name, setName] = useState(exercise.name);
  const [bodyweight, setBodyweight] = useState(exercise.bodyweight ?? false);
  const [perSide, setPerSide] = useState(exercise.perSide);
  const [weightUnit, setWeightUnit] = useState<WeightUnit>(exercise.weightUnit ?? 'kg');
  const stretches = props.kind === 'stretches';
  const showUnit = !stretches && exercise.measure !== 'cm';
  // Logged sets labelled with the other unit (e.g. kg from before units existed).
  const mislabelled = useLive(
    () => (showUnit && !props.isNew ? countSetsNotIn(db, exercise.id, weightUnit) : Promise.resolve(0)),
    [exercise.id, weightUnit, showUnit, props.isNew],
  );
  const otherUnit: WeightUnit = weightUnit === 'kg' ? 'lb' : 'kg';
  const relabel = () => {
    const n = mislabelled ?? 0;
    const sets = n === 1 ? '1 logged set' : `${n} logged sets`;
    const text =
      `Relabel ${sets} of ${exercise.name} from ${otherUnit} to ${weightUnit}? ` +
      `The numbers stay as they are (50 ${otherUnit} becomes 50 ${weightUnit}), for when the machine ` +
      `was really in ${weightUnit}. This changes past workouts, weeks and stats.`;
    if (window.confirm(text)) act(relabelSetUnits(db, exercise.id, weightUnit));
  };
  const [sets, setSets] = useState(numText(initial.targetSets));
  const [repMin, setRepMin] = useState(numText(initial.repMin));
  const [repMax, setRepMax] = useState(numText(initial.repMax));
  const [seconds, setSeconds] = useState(numText(initial.targetSeconds));
  const [rest, setRest] = useState(initial.restSec === undefined ? '' : formatDuration(initial.restSec));
  const [note, setNote] = useState(initial.note);

  const restSec = parseDuration(rest);
  const targetSets = parseNumber(sets);
  const invalid =
    name.trim() === '' ||
    targetSets === undefined ||
    targetSets < 1 ||
    !Number.isInteger(targetSets) ||
    (!stretches && Number.isNaN(restSec));

  const save = () => {
    const whole = (t: string) => {
      const n = parseNumber(t);
      return n === undefined ? undefined : Math.max(0, Math.round(n));
    };
    let min = whole(repMin);
    let max = whole(repMax);
    if (min !== undefined && max !== undefined && max < min) [min, max] = [max, min];
    props.onSave(
      {
        targetSets: targetSets!,
        ...(exercise.measure === 'seconds'
          ? { targetSeconds: whole(seconds) }
          : exercise.measure === 'cm'
            ? {}
            : { repMin: min ?? max, repMax: max ?? min }),
        restSec: stretches ? undefined : restSec,
        note: note.trim(),
      },
      { name: name.trim(), bodyweight, perSide, weightUnit },
    );
  };

  return (
    <Sheet
      title={props.isNew ? 'Add exercise' : 'Edit exercise'}
      submitLabel={props.isNew ? 'Add' : 'Save'}
      submitDisabled={invalid}
      onSubmit={save}
      onClose={props.onClose}
    >
      <Field label="Exercise" hint="Renaming changes it everywhere from now on. Past sessions keep the old name.">
        <input className="text-field" dir="auto" value={name} onChange={(e) => setName(e.target.value)} />
      </Field>
      {!stretches && (
        <label className="check-row">
          <input type="checkbox" checked={bodyweight} onChange={(e) => setBodyweight(e.target.checked)} />
          Bodyweight exercise (weight = added load)
        </label>
      )}
      <label className="check-row">
        <input type="checkbox" checked={perSide} onChange={(e) => setPerSide(e.target.checked)} />
        Per side (left and right logged separately)
      </label>
      {showUnit && (
        <div className="field">
          <span className="field-label">Weight unit</span>
          <UnitToggle value={weightUnit} onChange={setWeightUnit} />
          <span className="field-hint">
            For machines in lb. Past sets keep the unit they were logged in and are shown converted.
          </span>
          {mislabelled !== undefined && mislabelled > 0 && (
            <div className="relabel-box">
              <span className="field-hint">
                {mislabelled === 1 ? '1 logged set is' : `${mislabelled} logged sets are`} labelled {otherUnit}.
                If they were really {weightUnit}, relabel them: the numbers stay as they are.
              </span>
              <button type="button" className="button-plain relabel-button" onClick={relabel}>
                Past sets were in {weightUnit}…
              </button>
            </div>
          )}
        </div>
      )}

      <div className="field-grid">
        <Field label="Sets">
          <input className="text-field" inputMode="numeric" value={sets} onChange={(e) => setSets(e.target.value)} />
        </Field>
        {exercise.measure === 'cm' ? null : exercise.measure === 'seconds' ? (
          <Field label={perSide ? 'Seconds per side' : 'Seconds per set'}>
            <input
              className="text-field"
              inputMode="numeric"
              value={seconds}
              onChange={(e) => setSeconds(e.target.value)}
            />
          </Field>
        ) : (
          <>
            <Field label="Reps min">
              <input
                className="text-field"
                inputMode="numeric"
                value={repMin}
                onChange={(e) => setRepMin(e.target.value)}
              />
            </Field>
            <Field label="Reps max">
              <input
                className="text-field"
                inputMode="numeric"
                value={repMax}
                onChange={(e) => setRepMax(e.target.value)}
              />
            </Field>
          </>
        )}
      </div>

      {!stretches && (
        <Field label="Rest" hint="e.g. 90, 1:30 or 3:00. Empty = 1:30.">
          <input
            className={`text-field${Number.isNaN(restSec) ? ' field-invalid' : ''}`}
            inputMode="text"
            placeholder="1:30"
            value={rest}
            onChange={(e) => setRest(e.target.value)}
          />
        </Field>
      )}

      <Field label="Exercise note" hint="Stays with this exercise until you change it.">
        <textarea className="text-field" dir="auto" rows={3} value={note} onChange={(e) => setNote(e.target.value)} />
      </Field>

      {props.onRemove && (
        <button type="button" className="button-destructive button-block" onClick={props.onRemove}>
          {props.removeLabel ?? 'Remove from workout'}
        </button>
      )}
    </Sheet>
  );
}

/** Edit the rest time of an exercise during a session. */
export function RestSheet(props: { initialSec: number; onSave: (sec: number) => void; onClose: () => void }) {
  const [text, setText] = useState(formatDuration(props.initialSec));
  const sec = parseDuration(text);
  // 0 = no rest (a circuit: go straight to the next move).
  const valid = sec !== undefined && !Number.isNaN(sec) && sec >= 0;
  return (
    <Sheet title="Rest time" onClose={props.onClose} submitDisabled={!valid} onSubmit={() => props.onSave(sec!)}>
      <div className="chips">
        {[0, 60, 90, 120, 180, 240].map((s) => (
          <button key={s} type="button" className="chip" aria-pressed={sec === s} onClick={() => setText(formatDuration(s))}>
            {formatDuration(s)}
          </button>
        ))}
      </div>
      <Field label="Rest" hint="Also updates the workout, so it carries over to next time.">
        <input
          className={`text-field${valid ? '' : ' field-invalid'}`}
          autoFocus
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
      </Field>
    </Sheet>
  );
}

/** Edit a note (exercise note or session note). */
export function NoteSheet(props: {
  title: string;
  initial: string;
  hint: string;
  onSave: (note: string) => void;
  onClose: () => void;
}) {
  const [note, setNote] = useState(props.initial);
  return (
    <Sheet title={props.title} onClose={props.onClose} onSubmit={() => props.onSave(note.trim())}>
      <Field label="Note" hint={props.hint}>
        <textarea
          className="text-field"
          dir="auto"
          rows={4}
          autoFocus
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
      </Field>
    </Sheet>
  );
}
