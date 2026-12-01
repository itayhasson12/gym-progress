import { useState } from 'react';
import { ChevronLeftIcon } from '../components/Icons';
import { navigate } from '../components/ui';
import { db } from '../db/db';
import type { Id, WorkoutKind } from '../db/types';
import { formatDay } from '../lib/format';
import { useLive } from '../lib/useLive';
import { canDeleteProgram, listPrograms, listWorkouts, loadWorkoutView } from './repo';
import { confirmDeleteProgram, KIND_TITLES, WorkoutCard } from './WorkoutsScreen';

/** All programs of a kind: the active one and the archived ones. */
export function ProgramsScreen({ kind }: { kind: WorkoutKind }) {
  const programs = useLive(() => listPrograms(db, kind), [kind]);
  if (programs === undefined) return null;
  return (
    <>
      <header className="screen-header">
        <a className="back-link" href={`#/${kind}`}>
          <ChevronLeftIcon />
          {KIND_TITLES[kind]}
        </a>
      </header>
      <h1 className="screen-title">Programs</h1>
      {programs.length === 0 ? (
        <div className="empty-state">
          <p>No programs yet.</p>
        </div>
      ) : (
        <ul className="list">
          {programs.map((program) => (
            <li key={program.id}>
              <a className="list-row list-link" href={program.active ? `#/${kind}` : `#/${kind}/program/${program.id}`}>
                <span dir="auto">{program.name}</span>
                <span className="list-value">
                  {program.active
                    ? 'Active'
                    : `${formatDay(program.createdAt)} – ${program.archivedAt ? formatDay(program.archivedAt) : ''}`}
                </span>
              </a>
            </li>
          ))}
        </ul>
      )}
      <p className="section-footer">To start a new program, tap Edit on the {KIND_TITLES[kind]} tab.</p>
    </>
  );
}

/** An archived program, read only. */
export function ArchivedProgramScreen({ kind, programId }: { kind: WorkoutKind; programId: Id }) {
  const data = useLive(async () => {
    const program = await db.programs.get(programId);
    if (!program) return null;
    const workouts = await Promise.all((await listWorkouts(db, programId)).map((w) => loadWorkoutView(db, w)));
    return { program, workouts, deletable: await canDeleteProgram(db, programId) };
  }, [programId]);
  const [expanded, setExpanded] = useState<Id | null>(null);

  if (data === undefined) return null;
  return (
    <>
      <header className="screen-header">
        <a className="back-link" href={`#/${kind}/programs`}>
          <ChevronLeftIcon />
          Programs
        </a>
      </header>
      {data === null ? (
        <div className="empty-state">
          <p>This program doesn't exist.</p>
        </div>
      ) : (
        <>
          <h1 className="screen-title" dir="auto">
            {data.program.name}
          </h1>
          <p className="screen-subtitle">{data.program.active ? 'Active' : 'Archived. Read only.'}</p>
          <div className="cards">
            {data.workouts.map((view) => (
              <WorkoutCard
                key={view.workout.id}
                kind={kind}
                view={view}
                expanded={expanded === view.workout.id}
                onToggle={() => setExpanded(expanded === view.workout.id ? null : view.workout.id)}
              />
            ))}
          </div>
          {data.deletable && (
            <button
              type="button"
              className="button-destructive button-block archive-workout"
              onClick={() => confirmDeleteProgram(data.program, () => navigate(`#/${kind}/programs`))}
            >
              Delete program
            </button>
          )}
        </>
      )}
    </>
  );
}
