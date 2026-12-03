import { useState } from 'react';
import { ChevronLeftIcon } from '../components/Icons';
import { db } from '../db/db';
import type { IsoDate, WorkoutKind } from '../db/types';
import { formatDate, formatDay, formatDelta, formatDuration, formatNumber, summarizeSets } from '../lib/format';
import { formatKm, formatPace, formatRunTime, paceOf } from '../runs/runs';
import { flexibilityCheckStatus } from '../workouts/stretches';
import { useLive } from '../lib/useLive';
import { addDays, jerusalemTime, weekStartDate } from '../lib/week';
import { PhotoGrid, PhotoThumb } from './PhotoGrid';
import { loadWeek, loadWeeks, type ExerciseChange, type WeekExercise, type WeekSummary } from './weeks';

const FIRST_WEEKS = 3;
const MORE_WEEKS = 8;
const CARD_THUMBS = 4;

const KIND_NAMES: Record<WorkoutKind, string> = { weights: 'Weights', abs: 'Abs', stretches: 'Stretches' };

const dayMonth = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'Asia/Jerusalem' });
const dayMonthYear = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  timeZone: 'Asia/Jerusalem',
});
const noon = (date: IsoDate) => new Date(jerusalemTime(date, 12));

/** "29 Nov – 5 Dec", with the year when it's not this year's. */
export function formatWeekRange(start: IsoDate, now = Date.now()): string {
  const end = addDays(start, 6);
  const thisYear = new Date(now).getFullYear();
  const withYear = Number(start.slice(0, 4)) !== thisYear || Number(end.slice(0, 4)) !== thisYear;
  return `${dayMonth.format(noon(start))} – ${(withYear ? dayMonthYear : dayMonth).format(noon(end))}`;
}

/** "This week", "Last week", else the date range. */
export function weekLabel(start: IsoDate, now = Date.now()): string {
  const current = weekStartDate(now);
  if (start === current) return 'This week';
  if (start === addDays(current, -7)) return 'Last week';
  return formatWeekRange(start, now);
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** "3 workouts · 2 runs, 12.5 km · 80.2 kg (−0.4) · 5 up, 1 down · 2 photos" */
export function weekSummaryLine(week: WeekSummary): string {
  const parts: string[] = [];
  if (week.sessions.length > 0 || week.runs.length === 0) {
    parts.push(week.sessions.length === 0 ? 'No workouts' : plural(week.sessions.length, 'workout'));
  }
  if (week.runs.length > 0) parts.push(`${plural(week.runs.length, 'run')}, ${formatKm(week.runKm)} km`);
  if (week.bodyWeight) {
    const { kg, deltaKg } = week.bodyWeight;
    parts.push(`${formatNumber(kg)} kg${deltaKg !== undefined ? ` (${formatDelta(deltaKg)})` : ''}`);
  }
  const moves = [week.up > 0 && `${week.up} up`, week.down > 0 && `${week.down} down`].filter(Boolean);
  if (moves.length > 0) parts.push(moves.join(', '));
  if (week.photos.length > 0) parts.push(plural(week.photos.length, 'photo'));
  return parts.join(' · ');
}

/** "+2.5 kg", "+3 reps", "−10s", "=", "new", "today only" */
export function formatChange(change: ExerciseChange, measure: WeekExercise['measure']): string {
  switch (change.type) {
    case 'new':
      return 'new';
    case 'todayOnly':
      return 'today only';
    case 'same':
      return '=';
    case 'weight':
      return `${formatDelta(change.deltaWeight)} ${change.unit}`;
    case 'amount': {
      if (measure === 'cm') return `${formatDelta(change.delta)} cm`;
      if (measure === 'seconds') {
        const sign = change.delta > 0 ? '+' : '−';
        return `${sign}${formatDuration(Math.abs(change.delta))}`;
      }
      return `${formatDelta(change.delta)} ${Math.abs(change.delta) === 1 ? 'rep' : 'reps'}`;
    }
  }
}

function changeTone(change: ExerciseChange): 'up' | 'down' | 'flat' {
  const delta = change.type === 'weight' ? change.deltaWeight : change.type === 'amount' ? change.delta : 0;
  return delta > 0 ? 'up' : delta < 0 ? 'down' : 'flat';
}

// ---------------------------------------------------------------- Progress tab section

export function WeeksSection() {
  const weeks = useLive(() => loadWeeks(db), []);
  const [shown, setShown] = useState(FIRST_WEEKS);
  if (weeks === undefined) return null;

  return (
    <>
      <h2 className="section-title">Weeks</h2>
      <CheckReminder />
      {weeks.length === 0 ? (
        <p className="section-footer">Each week (Sunday to Saturday) gets a summary here once you log a workout, a run, a body weight or a photo.</p>
      ) : (
        <div className="cards">
          {weeks.slice(0, shown).map((week) => (
            <WeekCard key={week.start} week={week} />
          ))}
          {weeks.length > shown && (
            <button type="button" className="button-plain button-block card" onClick={() => setShown(shown + MORE_WEEKS)}>
              Show older weeks
            </button>
          )}
        </div>
      )}
    </>
  );
}

/** The monthly flexibility check, when the last one is 4 weeks old or more. */
function CheckReminder() {
  const status = useLive(() => flexibilityCheckStatus(db), []);
  if (!status?.due) return null;
  return (
    <a className="resume-banner check-banner" href="#/stretches">
      <span>
        <span className="resume-banner-title">Flexibility check due</span>
        <span className="resume-banner-name">
          {status.last === null ? 'Not done yet' : `Last one ${formatDate(status.last)}`}
        </span>
      </span>
      <span className="resume-banner-action">Stretches</span>
    </a>
  );
}

function WeekCard({ week }: { week: WeekSummary }) {
  const label = weekLabel(week.start);
  const names = week.sessions.map((s) => s.workoutName);
  return (
    <a className="card week-card" href={`#/progress/week/${week.start}`}>
      <div className="week-card-head">
        <span className="week-card-title">{label}</span>
        {label !== formatWeekRange(week.start) && <span className="muted small">{formatWeekRange(week.start)}</span>}
      </div>
      {names.length > 0 && (
        <div className="week-card-workouts" dir="auto">
          {names.join(', ')}
        </div>
      )}
      <div className="muted small">{weekSummaryLine(week)}</div>
      {week.photos.length > 0 && (
        <div className="week-card-thumbs">
          {week.photos.slice(0, CARD_THUMBS).map((photo) => (
            <span key={photo.id} className="week-card-thumb">
              <PhotoThumb photo={photo} />
            </span>
          ))}
        </div>
      )}
    </a>
  );
}

// ---------------------------------------------------------------- One week

export function WeekScreen({ start }: { start: IsoDate }) {
  const week = useLive(async () => (await loadWeek(db, start)) ?? null, [start]);
  if (week === undefined) return null;

  const back = (
    <header className="screen-header">
      <a className="back-link" href="#/progress">
        <ChevronLeftIcon />
        Progress
      </a>
    </header>
  );
  if (week === null) {
    return (
      <>
        {back}
        <h1 className="screen-title">{weekLabel(start)}</h1>
        <div className="empty-state">
          <p>Nothing logged this week.</p>
        </div>
      </>
    );
  }

  const label = weekLabel(week.start);
  const kinds = [...new Set(week.exercises.map((e) => e.kind))];

  return (
    <>
      {back}
      <h1 className="screen-title">{label}</h1>
      <p className="screen-subtitle">{label === formatWeekRange(week.start) ? 'Sunday to Saturday' : formatWeekRange(week.start)}</p>

      <h2 className="section-title">Workouts</h2>
      {week.sessions.length === 0 ? (
        <p className="section-footer">No workouts this week.</p>
      ) : (
        <ul className="list">
          {week.sessions.map((s) => (
            <li key={s.id} className="list-row">
              <a className="list-link list-action week-session" href={`#/${s.kind}/session/${s.id}`}>
                <span dir="auto">{s.workoutName}</span>
                <span className="muted">
                  {kinds.length > 1 || s.kind !== 'weights' ? `${KIND_NAMES[s.kind]} · ` : ''}
                  {formatDay(s.startedAt)}
                </span>
              </a>
            </li>
          ))}
        </ul>
      )}

      {kinds.map((kind) => (
        <ExerciseList
          key={kind}
          title={kinds.length > 1 ? KIND_NAMES[kind] : 'Exercises'}
          weekStart={week.start}
          exercises={week.exercises.filter((e) => e.kind === kind)}
        />
      ))}
      {week.exercises.length > 0 && (
        <p className="section-footer">Each exercise's best session this week, compared with the last week it was done in the same workout. Today-only exercises aren't compared.</p>
      )}

      {week.runs.length > 0 && (
        <>
          <h2 className="section-title">Runs · {formatKm(week.runKm)} km</h2>
          <ul className="list">
            {week.runs.map((run) => (
              <li key={run.id} className="list-row">
                <a className="list-link list-action week-session" href="#/runs">
                  <span>
                    {formatKm(run.distanceKm)} km · {formatRunTime(run.durationSec)}
                    {run.note && (
                      <span className="run-note muted small" dir="auto">
                        {run.note}
                      </span>
                    )}
                  </span>
                  <span className="muted">
                    {formatPace(paceOf(run))} /km · {formatDay(jerusalemTime(run.date, 12))}
                  </span>
                </a>
              </li>
            ))}
          </ul>
        </>
      )}

      <h2 className="section-title">Body weight</h2>
      <ul className="list">
        <li className="list-row">
          {week.bodyWeight ? (
            <>
              <span>{formatDay(jerusalemTime(week.bodyWeight.date, 12))}</span>
              <span className="list-value">
                {week.bodyWeight.deltaKg !== undefined && (
                  <span className="muted small">{formatDelta(week.bodyWeight.deltaKg)} · </span>
                )}
                <span className="week-kg">{formatNumber(week.bodyWeight.kg)} kg</span>
              </span>
            </>
          ) : (
            <span className="muted">Not logged this week</span>
          )}
        </li>
      </ul>

      {week.photos.length > 0 && (
        <>
          <h2 className="section-title">Photos</h2>
          <PhotoGrid photos={week.photos} hrefOf={(p) => `#/progress/photo/${p.id}`} />
        </>
      )}
    </>
  );
}

function ExerciseList(props: { title: string; weekStart: IsoDate; exercises: WeekExercise[] }) {
  const previousWeek = addDays(props.weekStart, -7);
  return (
    <>
      <h2 className="section-title">{props.title}</h2>
      <ul className="list">
        {props.exercises.map((e) => {
          const since = 'since' in e.change && e.change.since !== previousWeek ? e.change.since : null;
          return (
            <li key={e.key} className="list-row week-exercise">
              <div className="week-exercise-main">
                <span className="slot-name" dir="auto">
                  {e.name}
                </span>
                <span className="slot-prev muted small">
                  <bdi>{e.workoutName}</bdi> · <span dir="ltr">{summarizeSets(e.sets, e.measure, e.bodyweight, e.unit)}</span>
                </span>
              </div>
              <div className="week-exercise-change">
                <span className={`week-change week-change-${changeTone(e.change)}`}>{formatChange(e.change, e.measure)}</span>
                {since && <span className="muted small">vs week of {dayMonth.format(noon(since))}</span>}
              </div>
            </li>
          );
        })}
      </ul>
    </>
  );
}
