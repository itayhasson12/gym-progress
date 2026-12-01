import { lazy, Suspense, useState } from 'react';
import { GearIcon } from '../components/Icons';
import { act, Field, Sheet } from '../components/ui';
import { db } from '../db/db';
import type { BodyWeight, IsoDate } from '../db/types';
import { formatDate, formatDelta, formatNumber, parseNumber } from '../lib/format';
import { useLive } from '../lib/useLive';
import { isoDateOf, jerusalemTime } from '../lib/week';
import { AddPhotosButton } from './AddPhotos';
import { PhotoGrid } from './PhotoGrid';
import { WeeksSection } from './WeekScreens';
import { bodyWeightInWeek, checkBodyWeight, deleteBodyWeight, listBodyWeights, listPhotos, saveBodyWeight } from './repo';

const RECENT_WEIGHTS = 5;

const StatsSection = lazy(() => import('./StatsSection'));

export type ProgressView = 'weeks' | 'stats';

/** A calendar date shown like a moment: noon that day. */
const dayOf = (date: IsoDate) => formatDate(jerusalemTime(date, 12));

export function ProgressScreen(props: { view: ProgressView }) {
  return (
    <>
      <header className="screen-header screen-header-end">
        <a className="icon-button" href="#/settings" aria-label="Settings">
          <GearIcon />
        </a>
      </header>
      <h1 className="screen-title">Progress</h1>
      <div className="segmented progress-switch" role="radiogroup" aria-label="View">
        {(['weeks', 'stats'] as const).map((view) => (
          <a
            key={view}
            className="segment"
            role="radio"
            aria-checked={props.view === view}
            href={view === 'weeks' ? '#/progress' : '#/progress/stats'}
          >
            {view === 'weeks' ? 'Weeks' : 'Stats'}
          </a>
        ))}
      </div>
      {props.view === 'stats' ? (
        <Suspense fallback={null}>
          <StatsSection />
        </Suspense>
      ) : (
        <>
          <WeeksSection />
          <BodyWeightSection />
          <PhotosSection />
        </>
      )}
    </>
  );
}

// ---------------------------------------------------------------- Body weight

function BodyWeightSection() {
  const weights = useLive(() => listBodyWeights(db), []);
  const [sheet, setSheet] = useState<null | { entry?: BodyWeight }>(null);
  const [showAll, setShowAll] = useState(false);
  if (weights === undefined) return null;

  const latest = weights[0];
  const shown = showAll ? weights : weights.slice(0, RECENT_WEIGHTS);

  return (
    <>
      <h2 className="section-title">Body weight</h2>
      <div className="card bw-card">
        {latest ? (
          <div>
            <div className="bw-value">
              {formatNumber(latest.kg)} <span className="bw-unit">kg</span>
            </div>
            <div className="muted small">
              {dayOf(latest.date)}
              {weights[1] && ` · ${formatDelta(latest.kg - weights[1].kg)} kg vs ${dayOf(weights[1].date)}`}
            </div>
          </div>
        ) : (
          <div className="muted">No entries yet. Log one a week.</div>
        )}
        <button type="button" className="button-primary" onClick={() => setSheet({})}>
          Log weight
        </button>
      </div>

      {weights.length > 0 && (
        <ul className="list bw-list">
          {shown.map((entry, i) => {
            const previous = weights[i + 1];
            return (
              <li key={entry.id} className="list-row">
                <button type="button" className="list-button list-action bw-row" onClick={() => setSheet({ entry })}>
                  <span className="bw-row-date">{dayOf(entry.date)}</span>
                  <span className="bw-row-delta muted small">{previous ? formatDelta(entry.kg - previous.kg) : ''}</span>
                  <span className="bw-row-kg">{formatNumber(entry.kg)} kg</span>
                </button>
              </li>
            );
          })}
          {weights.length > RECENT_WEIGHTS && (
            <li className="list-row">
              <button type="button" className="button-plain list-action" onClick={() => setShowAll(!showAll)}>
                {showAll ? 'Show fewer' : `Show all ${weights.length}`}
              </button>
            </li>
          )}
        </ul>
      )}

      {sheet && <BodyWeightSheet entry={sheet.entry} lastKg={latest?.kg} onClose={() => setSheet(null)} />}
    </>
  );
}

function BodyWeightSheet(props: { entry?: BodyWeight; lastKg?: number; onClose: () => void }) {
  const { entry } = props;
  const today = isoDateOf(Date.now());
  const [date, setDate] = useState(entry?.date ?? today);
  const [kgText, setKgText] = useState(entry ? formatNumber(entry.kg) : '');
  const replaces = useLive(async () => (await bodyWeightInWeek(db, date, entry?.id)) ?? null, [date, entry?.id]);

  const kg = parseNumber(kgText);
  const problem = kg === undefined ? 'Enter a weight.' : checkBodyWeight(date, kg);

  const save = () =>
    act(async () => {
      await saveBodyWeight(db, { id: entry?.id, date, kg: kg! });
      props.onClose();
    });

  const remove = () => {
    if (!entry || !window.confirm(`Delete ${formatNumber(entry.kg)} kg from ${dayOf(entry.date)}? This can't be undone.`)) return;
    act(async () => {
      await deleteBodyWeight(db, entry.id);
      props.onClose();
    });
  };

  return (
    <Sheet
      title={entry ? 'Edit body weight' : 'Body weight'}
      onClose={props.onClose}
      onSubmit={save}
      submitDisabled={problem !== null}
    >
      <Field label="Weight (kg)" hint={kgText.trim() !== '' && problem ? problem : undefined}>
        <input
          className="text-field"
          type="text"
          inputMode="decimal"
          enterKeyHint="done"
          autoComplete="off"
          autoFocus={!entry}
          placeholder={props.lastKg !== undefined ? formatNumber(props.lastKg) : 'e.g. 80.5'}
          value={kgText}
          onChange={(e) => setKgText(e.target.value)}
        />
      </Field>
      <Field label="Date">
        <input className="text-field" type="date" max={today} value={date} onChange={(e) => setDate(e.target.value)} />
      </Field>
      {replaces && (
        <p className="sheet-text">
          Replaces {formatNumber(replaces.kg)} kg from {dayOf(replaces.date)}: one entry per week.
        </p>
      )}
      {entry && (
        <button type="button" className="button-destructive button-block" onClick={remove}>
          Delete entry
        </button>
      )}
    </Sheet>
  );
}

// ---------------------------------------------------------------- Photos

function PhotosSection() {
  const photos = useLive(() => listPhotos(db), []);
  if (photos === undefined) return null;
  return (
    <>
      <div className="section-head">
        <h2 className="section-title">Photos</h2>
        {photos.length >= 2 && (
          <a className="button-plain section-head-action" href="#/progress/compare">
            Compare
          </a>
        )}
      </div>
      <AddPhotosButton className="button-plain button-block card add-photos" label="+ Add photos" />
      {photos.length > 0 ? (
        <PhotoGrid photos={photos} hrefOf={(p) => `#/progress/photo/${p.id}`} />
      ) : (
        <p className="section-footer">
          From your library or the camera. They stay in the app and its backups, not in your photo library.
        </p>
      )}
    </>
  );
}
