// The Runs tab (docs/spec.md, "Runs"): log a run by hand, see this week and the history.

import { useState } from 'react';
import { act, Field, Sheet } from '../components/ui';
import { db } from '../db/db';
import type { IsoDate, Run } from '../db/types';
import { formatDate } from '../lib/format';
import { useLive } from '../lib/useLive';
import { isoDateOf, jerusalemTime, weekStartDate } from '../lib/week';
import { checkRun, deleteRun, formatKm, formatPace, formatRunTime, listRuns, paceOf, parseRunTime, saveRun } from './runs';

const RECENT_RUNS = 20;

/** A calendar date shown like a moment: noon that day. */
const dayOf = (date: IsoDate) => formatDate(jerusalemTime(date, 12));
const weekOfDate = (date: IsoDate) => weekStartDate(jerusalemTime(date, 12));

export function RunsScreen() {
  const runs = useLive(() => listRuns(db), []);
  const [sheet, setSheet] = useState<null | { run?: Run }>(null);
  const [showAll, setShowAll] = useState(false);
  if (runs === undefined) return null;

  const thisWeek = weekStartDate(Date.now());
  const weekRuns = runs.filter((r) => weekOfDate(r.date) === thisWeek);
  const weekKm = weekRuns.reduce((n, r) => n + r.distanceKm, 0);
  const shown = showAll ? runs : runs.slice(0, RECENT_RUNS);

  return (
    <>
      <header className="screen-header" />
      <h1 className="screen-title">Runs</h1>

      <div className="card bw-card">
        <div>
          <div className="bw-value">
            {formatKm(Math.round(weekKm * 10) / 10)} <span className="bw-unit">km</span>
          </div>
          <div className="muted small">
            This week · {weekRuns.length} {weekRuns.length === 1 ? 'run' : 'runs'}
          </div>
        </div>
        <button type="button" className="button-primary" onClick={() => setSheet({})}>
          Log run
        </button>
      </div>

      {runs.length === 0 ? (
        <p className="section-footer">Log a run after you finish it: distance, time and date. Pace is worked out for you.</p>
      ) : (
        <>
          <h2 className="section-title">History</h2>
          <ul className="list">
            {shown.map((run) => (
              <li key={run.id} className="list-row">
                <button type="button" className="list-button list-action run-row" onClick={() => setSheet({ run })}>
                  <span className="run-row-main">
                    <span className="run-row-date">{dayOf(run.date)}</span>
                    {run.note && (
                      <span className="run-note muted small" dir="auto">
                        {run.note}
                      </span>
                    )}
                  </span>
                  <span className="run-row-figures">
                    <span className="run-row-km">{formatKm(run.distanceKm)} km</span>
                    <span className="muted small">
                      {formatRunTime(run.durationSec)} · {formatPace(paceOf(run))} /km
                    </span>
                  </span>
                </button>
              </li>
            ))}
            {runs.length > RECENT_RUNS && (
              <li className="list-row">
                <button type="button" className="button-plain list-action" onClick={() => setShowAll(!showAll)}>
                  {showAll ? 'Show fewer' : `Show all ${runs.length}`}
                </button>
              </li>
            )}
          </ul>
        </>
      )}

      {sheet && <RunSheet run={sheet.run} onClose={() => setSheet(null)} />}
    </>
  );
}

function RunSheet(props: { run?: Run; onClose: () => void }) {
  const { run } = props;
  const today = isoDateOf(Date.now());
  const [kmText, setKmText] = useState(run ? formatKm(run.distanceKm) : '');
  const [timeText, setTimeText] = useState(run ? formatRunTime(run.durationSec) : '');
  const [date, setDate] = useState(run?.date ?? today);
  const [note, setNote] = useState(run?.note ?? '');

  const km = kmText.trim() === '' ? undefined : Number(kmText.trim().replace(',', '.'));
  const sec = parseRunTime(timeText);
  const problem =
    km === undefined ? 'Enter a distance.' : sec === undefined ? 'Enter a time.' : checkRun({ date, distanceKm: km, durationSec: sec });
  const kmProblem = km !== undefined && problem?.includes('distance');
  const timeProblem = sec !== undefined && problem?.includes('time');
  const dateProblem = problem?.includes('date');

  const save = () =>
    act(async () => {
      await saveRun(db, { id: run?.id, date, distanceKm: km!, durationSec: sec!, note });
      props.onClose();
    });

  const remove = () => {
    if (!run || !window.confirm(`Delete the ${formatKm(run.distanceKm)} km run from ${dayOf(run.date)}? This can't be undone.`)) return;
    act(async () => {
      await deleteRun(db, run.id);
      props.onClose();
    });
  };

  return (
    <Sheet title={run ? 'Edit run' : 'Log run'} onClose={props.onClose} onSubmit={save} submitDisabled={problem !== null}>
      <Field label="Distance (km)" hint={kmProblem ? problem! : undefined}>
        <input
          className="text-field"
          type="text"
          inputMode="decimal"
          autoComplete="off"
          autoFocus={!run}
          placeholder="e.g. 5.2"
          value={kmText}
          onChange={(e) => setKmText(e.target.value)}
        />
      </Field>
      <Field label="Time" hint={timeProblem ? problem! : 'e.g. 27:45, or type 2745'}>
        <input
          className="text-field"
          type="text"
          inputMode="numeric"
          autoComplete="off"
          placeholder="e.g. 27:45"
          value={timeText}
          onChange={(e) => setTimeText(e.target.value)}
        />
      </Field>
      <Field label="Date" hint={dateProblem ? problem! : undefined}>
        <input className="text-field" type="date" max={today} value={date} onChange={(e) => setDate(e.target.value)} />
      </Field>
      <Field label="Note">
        <textarea className="text-field" dir="auto" rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
      </Field>
      {problem === null && (
        <p className="sheet-text">
          Pace {formatPace(sec! / km!)} /km
        </p>
      )}
      {run && (
        <button type="button" className="button-destructive button-block" onClick={remove}>
          Delete run
        </button>
      )}
    </Sheet>
  );
}
