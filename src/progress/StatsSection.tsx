// The Stats view of the Progress tab (docs/spec.md, "Stats"). Loaded lazily
// (its own chunk with Chart.js), so the Weeks view doesn't parse the chart code.

import { useState } from 'react';
import { axis, ChartView, type ChartTheme } from '../components/Chart';
import { db } from '../db/db';
import type { EpochMs, WorkoutKind } from '../db/types';
import { formatCm, formatDate, formatDelta, formatDuration, formatNumber, formatWeight, summarizeSets } from '../lib/format';
import { useLive } from '../lib/useLive';
import { formatKm, formatPace, formatRunTime } from '../runs/runs';
import { jerusalemTime, weekStartDate } from '../lib/week';
import {
  consistencyOf,
  exercisePoints,
  KINDS,
  loadStats,
  personalRecords,
  RANGES,
  rangeStart,
  rangeStartDate,
  type ExerciseOption,
  type PersonalRecord,
  type Range,
  type StatsData,
  type StatsWeek,
} from './stats';

const KIND_LABEL: Record<WorkoutKind, string> = { weights: 'Weights', abs: 'Abs', stretches: 'Stretches' };

/** What the consistency chart stacks: each workout kind, then runs. */
type Activity = WorkoutKind | 'runs';
const ACTIVITIES: readonly Activity[] = [...KINDS, 'runs'];
const ACTIVITY_LABEL: Record<Activity, string> = { ...KIND_LABEL, runs: 'Runs' };

const shortDate = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'Asia/Jerusalem' });
const shortMonth = new Intl.DateTimeFormat('en-GB', { month: 'short', year: '2-digit', timeZone: 'Asia/Jerusalem' });
/** "29 Nov" */
const dayLabel = (ms: EpochMs) => shortDate.format(new Date(ms));

const RANGE_KEY = 'stats.range';
function savedRange(): Range {
  try {
    const value = localStorage.getItem(RANGE_KEY);
    return RANGES.some((r) => r.range === value) ? (value as Range) : '6m';
  } catch {
    return '6m';
  }
}

export default function StatsSection() {
  const data = useLive(() => loadStats(db), []);
  const [range, setRangeState] = useState<Range>(savedRange);
  const setRange = (r: Range) => {
    setRangeState(r);
    try {
      localStorage.setItem(RANGE_KEY, r);
    } catch {
      // A per-device convenience only.
    }
  };

  if (data === undefined) return null;
  if (data.weeks.length === 0 && data.bodyWeights.length === 0) {
    return <p className="section-footer">Stats show up here once you finish a workout, log a run or a body weight.</p>;
  }

  const now = data.input.now;
  const fromDate = rangeStartDate(range, now);
  const fromWeek = fromDate === null ? null : weekStartDate(jerusalemTime(fromDate, 12));
  const weeks = fromWeek === null ? data.weeks : data.weeks.filter((w) => w.start >= fromWeek);

  return (
    <>
      <div className="chips stats-range" role="group" aria-label="Time range">
        {RANGES.map((r) => (
          <button key={r.range} type="button" className="chip" aria-pressed={range === r.range} onClick={() => setRange(r.range)}>
            {r.label}
          </button>
        ))}
      </div>
      {data.weeks.length > 0 && (
        <>
          <ConsistencySection data={data} weeks={weeks} range={range} />
          {data.input.sessions.length > 0 && <VolumeSection weeks={weeks} range={range} />}
          <ExerciseSection data={data} range={range} />
          {data.runs.length > 0 && <RunsSection data={data} weeks={weeks} range={range} />}
        </>
      )}
      <BodyWeightChart data={data} range={range} />
    </>
  );
}

// ---------------------------------------------------------------- Shared

function Tile(props: { value: string; label: string }) {
  return (
    <div className="stat-tile">
      <div className="stat-tile-value">{props.value}</div>
      <div className="stat-tile-label">{props.label}</div>
    </div>
  );
}

function Legend(props: { kinds: readonly Activity[] }) {
  return (
    <div className="chart-legend">
      {props.kinds.map((k) => (
        <span key={k} className="chart-legend-item">
          <span className={`chart-swatch chart-swatch-${k}`} />
          {ACTIVITY_LABEL[k]}
        </span>
      ))}
    </div>
  );
}

/** Week bars: one label per week ("29 Nov"), stacked by kind or a single series. */
function weekBars(
  theme: ChartTheme,
  weeks: StatsWeek[],
  series: { label: string; color: string; values: number[] }[],
  format: (n: number) => string,
) {
  const stacked = series.length > 1;
  return {
    type: 'bar' as const,
    data: {
      labels: weeks.map((w) => dayLabel(jerusalemTime(w.start, 12))),
      datasets: series.map((s) => ({
        label: s.label,
        data: s.values,
        backgroundColor: s.color,
        borderColor: theme.surface,
        borderWidth: stacked ? { top: 2 } : 0,
        borderSkipped: 'bottom' as const,
        borderRadius: 4,
        maxBarThickness: 28,
      })),
    },
    options: {
      interaction: { mode: 'index' as const, intersect: false },
      scales: {
        x: axis(theme, { stacked, grid: { display: false }, ticks: { maxRotation: 0, autoSkipPadding: 12 } }),
        y: axis(theme, { stacked, beginAtZero: true, ticks: { precision: 0, callback: (v: number | string) => format(Number(v)) } }),
      },
      plugins: {
        tooltip: {
          filter: (item: { raw: unknown }) => !stacked || Number(item.raw) > 0,
          callbacks: {
            title: (items: { label: string }[]) => `Week of ${items[0]?.label ?? ''}`,
            label: (item: { dataset: { label?: string }; raw: unknown }) =>
              stacked ? `${item.dataset.label}: ${format(Number(item.raw))}` : format(Number(item.raw)),
          },
        },
      },
    },
  };
}

const DAY_MS = 864e5;

/** An x axis of moments, ending exactly at the first and last point (a single point gets a week each side). */
function timeAxis(theme: ChartTheme, from: EpochMs, to: EpochMs) {
  const min = from === to ? from - 7 * DAY_MS : from;
  const max = from === to ? to + 7 * DAY_MS : to;
  const byMonth = max - min > 300 * DAY_MS;
  return axis(theme, {
    type: 'linear',
    min,
    max,
    grid: { display: false },
    afterBuildTicks: (scale: { ticks: { value: number }[] }) => {
      // Evenly spaced dates from the first point to the last, both ends labelled.
      const n = 4;
      scale.ticks = Array.from({ length: n + 1 }, (_, i) => ({ value: min + ((max - min) * i) / n }));
    },
    ticks: {
      maxRotation: 0,
      includeBounds: true,
      callback: (v: number | string) => (byMonth ? shortMonth.format(new Date(Number(v))) : dayLabel(Number(v))),
    },
  });
}

/** A y axis with some room around the values, never below 0 when nothing is negative. */
function valueAxis(theme: ChartTheme, values: number[]) {
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  const pad = (hi - lo) * 0.15 || Math.max(1, Math.abs(hi) * 0.05);
  return axis(theme, {
    suggestedMin: lo >= 0 ? Math.max(0, lo - pad) : lo - pad,
    suggestedMax: hi + pad,
    ticks: { callback: (v: number | string) => formatNumber(Number(v)) },
  });
}

// ---------------------------------------------------------------- Consistency

function ConsistencySection(props: { data: StatsData; weeks: StatsWeek[]; range: Range }) {
  const { weeks } = props;
  const c = consistencyOf(props.data.weeks, weeks);
  const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
  // Only what has ever been logged, so the legend doesn't list empty series.
  const shownKinds = ACTIVITIES.filter((a) =>
    props.data.weeks.some((w) => (a === 'runs' ? w.runs : w.sessions[a]) > 0),
  );
  return (
    <>
      <h2 className="section-title">Consistency</h2>
      <div className="card stats-card">
        <div className="stat-tiles">
          <Tile value={String(c.streak)} label={c.streak === 1 ? 'week streak' : 'weeks streak'} />
          <Tile value={String(c.thisWeek)} label="this week" />
          <Tile value={formatNumber(Math.round(c.average * 10) / 10)} label="avg / week" />
        </div>
        <ChartView
          label="Sessions and runs per week by kind"
          deps={[weeks, props.range]}
          build={(theme) =>
            weekBars(
              theme,
              weeks,
              shownKinds.map((k) => ({
                label: ACTIVITY_LABEL[k],
                color: theme.series[k],
                values: weeks.map((w) => (k === 'runs' ? w.runs : w.sessions[k])),
              })),
              (n) => String(n),
            )
          }
        />
        {shownKinds.length > 1 && <Legend kinds={shownKinds} />}
        <p className="stats-note">Best streak: {plural(c.bestStreak, 'week')} in a row.</p>
      </div>
    </>
  );
}

// ---------------------------------------------------------------- Volume

type VolumeView = 'sets' | 'tonnage' | 'stretch';
const VOLUME_VIEWS: { view: VolumeView; label: string }[] = [
  { view: 'sets', label: 'Sets' },
  { view: 'tonnage', label: 'Weights kg' },
  { view: 'stretch', label: 'Stretch min' },
];

/** 12500 → "12.5k" */
const compactKg = (n: number) => (n >= 1000 ? `${formatNumber(Math.round(n / 100) / 10)}k` : formatNumber(Math.round(n)));

function VolumeSection(props: { weeks: StatsWeek[]; range: Range }) {
  const { weeks } = props;
  const [view, setView] = useState<VolumeView>('sets');
  const totalOf = (w: StatsWeek) =>
    view === 'sets' ? w.sets.weights + w.sets.abs + w.sets.stretches : view === 'tonnage' ? w.tonnageKg : w.stretchSec / 60;
  const shown = weeks.filter((w) => totalOf(w) > 0);
  const average = shown.length > 0 ? shown.reduce((n, w) => n + totalOf(w), 0) / shown.length : 0;
  const averageText =
    view === 'sets' ? `${Math.round(average)} sets` : view === 'tonnage' ? `${compactKg(average)} kg` : `${Math.round(average)} min`;

  return (
    <>
      <h2 className="section-title">Weekly volume</h2>
      <div className="card stats-card">
        <div className="segmented segmented-3" role="radiogroup" aria-label="Volume measure">
          {VOLUME_VIEWS.map((v) => (
            <button key={v.view} type="button" role="radio" className="segment" aria-checked={view === v.view} onClick={() => setView(v.view)}>
              {v.label}
            </button>
          ))}
        </div>
        <ChartView
          label={`Weekly volume: ${VOLUME_VIEWS.find((v) => v.view === view)!.label}`}
          deps={[weeks, view, props.range]}
          build={(theme) =>
            view === 'sets'
              ? weekBars(
                  theme,
                  weeks,
                  KINDS.map((k) => ({ label: KIND_LABEL[k], color: theme.series[k], values: weeks.map((w) => w.sets[k]) })),
                  (n) => String(n),
                )
              : view === 'tonnage'
                ? weekBars(theme, weeks, [{ label: 'kg', color: theme.series.weights, values: weeks.map((w) => Math.round(w.tonnageKg)) }], (n) => `${compactKg(n)} kg`)
                : weekBars(
                    theme,
                    weeks,
                    [{ label: 'min', color: theme.series.stretches, values: weeks.map((w) => Math.round(w.stretchSec / 6) / 10) }],
                    (n) => `${formatNumber(n)} min`,
                  )
          }
        />
        {view === 'sets' && <Legend kinds={KINDS} />}
        <p className="stats-note">
          {shown.length > 0 ? `Average ${averageText} in the weeks you trained.` : 'Nothing in this range.'}
          {view === 'tonnage' && ' Weight × reps of Weights sets; bodyweight lifts left out.'}
        </p>
      </div>
    </>
  );
}

// ---------------------------------------------------------------- Exercise

function valueText(option: ExerciseOption, value: number, reps?: number): string {
  switch (option.metric) {
    case 'weight': {
      const weight = formatWeight(value, option.bodyweight, option.unit);
      return reps !== undefined ? `${weight} × ${reps}` : weight;
    }
    case 'reps':
      return `${value} reps`;
    case 'seconds':
      return formatDuration(value);
    case 'cm':
      return formatCm(value);
  }
}

function recordText(option: ExerciseOption, r: PersonalRecord): string {
  switch (r.unit) {
    case 'weight':
      return r.label.startsWith('Most volume')
        ? `${compactKg(r.value)} ${option.unit}`
        : r.label === 'Best est. 1RM'
          ? `${formatNumber(Math.round(r.value * 2) / 2)} ${option.unit}`
          : valueText(option, r.value, r.reps);
    case 'reps':
      return `${r.value} reps`;
    case 'seconds':
      return formatDuration(r.value);
    case 'cm':
      return formatCm(r.value);
  }
}

const METRIC_TITLE: Record<ExerciseOption['metric'], string> = {
  weight: 'Top set',
  reps: 'Best set (reps)',
  seconds: 'Longest hold',
  cm: 'Best measurement',
};

function ExerciseSection(props: { data: StatsData; range: Range }) {
  const { options, input } = props.data;
  const [chosen, setChosen] = useState<string | null>(null);
  const [e1rm, setE1rm] = useState(false);
  const option = options.find((o) => o.id === chosen) ?? options.find((o) => o.kind === 'weights') ?? options[0];
  if (!option) return null;

  const showE1rm = e1rm && option.hasE1rm;
  const from = rangeStart(props.range, input.now);
  const all = exercisePoints(input, option.id);
  const points = all.filter((p) => p.at >= from);
  const records = personalRecords(input, option.id);
  const valueOf = (p: (typeof all)[number]) => (showE1rm ? Math.round((p.e1rm ?? 0) * 10) / 10 : p.value);
  const first = points[0];
  const last = points[points.length - 1];

  let change = '';
  if (first && last && first !== last) {
    const d = valueOf(last) - valueOf(first);
    const unit = option.metric === 'weight' ? ` ${option.unit}` : option.metric === 'cm' ? ' cm' : option.metric === 'reps' ? ' reps' : 's';
    change = `${formatDelta(d)}${unit} since ${formatDate(first.at, input.now)}`;
  }

  return (
    <>
      <h2 className="section-title">Exercise</h2>
      <div className="card stats-card">
        <select className="text-field stats-select" value={option.id} onChange={(e) => setChosen(e.target.value)} aria-label="Exercise">
          {KINDS.map((kind) => {
            const ofKind = options.filter((o) => o.kind === kind);
            if (ofKind.length === 0) return null;
            return (
              <optgroup key={kind} label={KIND_LABEL[kind]}>
                {ofKind.map((o) => (
                  <option key={o.id} value={o.id} dir="auto">
                    {o.name}
                  </option>
                ))}
              </optgroup>
            );
          })}
        </select>
        {option.hasE1rm && (
          <div className="segmented" role="radiogroup" aria-label="Lift metric">
            <button type="button" role="radio" className="segment" aria-checked={!showE1rm} onClick={() => setE1rm(false)}>
              Top set
            </button>
            <button type="button" role="radio" className="segment" aria-checked={showE1rm} onClick={() => setE1rm(true)}>
              Est. 1RM
            </button>
          </div>
        )}
        <div className="stats-headline">
          <span className="stats-headline-title">{showE1rm ? 'Est. 1RM' : METRIC_TITLE[option.metric]}</span>
          {last && (
            <span className="stats-headline-value" dir="auto">
              {showE1rm ? `${formatNumber(Math.round(valueOf(last) * 2) / 2)} ${option.unit}` : valueText(option, last.value, last.topReps)}
            </span>
          )}
          {change && <span className="muted small">{change}</span>}
        </div>
        {points.length === 0 ? (
          <p className="stats-note">Not done in this range. Last time: {formatDate(all[all.length - 1]!.at, input.now)}.</p>
        ) : (
          <ChartView
            label={`${option.name}: ${showE1rm ? 'estimated one-rep max' : METRIC_TITLE[option.metric]} per session`}
            deps={[option.id, showE1rm, props.range, all]}
            build={(theme) => ({
              type: 'line',
              data: {
                datasets: [
                  {
                    data: points.map((p) => ({ x: p.at, y: valueOf(p) })),
                    borderColor: theme.accent,
                    backgroundColor: theme.accent,
                    borderWidth: 2,
                    pointRadius: points.length > 40 ? 0 : 4,
                    pointHoverRadius: 6,
                    pointBorderColor: theme.surface,
                    pointBorderWidth: 2,
                    pointHitRadius: 16,
                    tension: 0,
                  },
                ],
              },
              options: {
                interaction: { mode: 'nearest', axis: 'x', intersect: false },
                scales: {
                  x: timeAxis(theme, points[0]!.at, points[points.length - 1]!.at),
                  y: valueAxis(theme, points.map(valueOf)),
                },
                plugins: {
                  tooltip: {
                    callbacks: {
                      title: (items) => formatDate(points[items[0]!.dataIndex]!.at, input.now),
                      label: (item) => {
                        const p = points[item.dataIndex]!;
                        return showE1rm ? `Est. 1RM ${formatNumber(Math.round(valueOf(p) * 2) / 2)} ${option.unit}` : valueText(option, p.value, p.topReps);
                      },
                      footer: (items) => {
                        const p = points[items[0]!.dataIndex]!;
                        return summarizeSets(p.sets, option.measure, option.bodyweight, option.unit);
                      },
                    },
                  },
                },
              },
            })}
          />
        )}
        {showE1rm && <p className="stats-note">Estimated from your best set each session: weight × (1 + reps / 30).</p>}
      </div>
      {records.length > 0 && (
        <>
          <h2 className="section-title">Personal records · all time</h2>
          <ul className="list">
            {records.map((r) => (
              <li key={r.label} className="list-row">
                <a className="list-link list-action pr-row" href={`#/${input.sessionInfo.get(r.sessionId)?.kind ?? option.kind}/session/${r.sessionId}`}>
                  <span className="pr-row-label">{r.label}</span>
                  <span className="pr-row-value">{recordText(option, r)}</span>
                  <span className="pr-row-date muted small">{formatDate(r.at, input.now)}</span>
                </a>
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}

// ---------------------------------------------------------------- Runs

type RunView = 'km' | 'pace';

function RunsSection(props: { data: StatsData; weeks: StatsWeek[]; range: Range }) {
  const { weeks } = props;
  const { input } = props.data;
  const [view, setView] = useState<RunView>('km');
  const from = rangeStartDate(props.range, input.now);
  const runs = props.data.runs.filter((r) => from === null || r.date >= from);
  const km = runs.reduce((n, r) => n + r.distanceKm, 0);
  const sec = runs.reduce((n, r) => n + r.durationSec, 0);
  const activeWeeks = weeks.filter((w) => w.runs > 0).length;

  return (
    <>
      <h2 className="section-title">Runs</h2>
      <div className="card stats-card">
        <div className="stat-tiles">
          <Tile value={formatKm(Math.round(km * 10) / 10)} label="km" />
          <Tile value={String(runs.length)} label={runs.length === 1 ? 'run' : 'runs'} />
          <Tile value={runs.length > 0 ? formatPace(sec / km) : '–'} label="avg /km" />
        </div>
        <div className="segmented" role="radiogroup" aria-label="Runs chart">
          <button type="button" role="radio" className="segment" aria-checked={view === 'km'} onClick={() => setView('km')}>
            Weekly km
          </button>
          <button type="button" role="radio" className="segment" aria-checked={view === 'pace'} onClick={() => setView('pace')}>
            Pace
          </button>
        </div>
        {view === 'km' ? (
          <ChartView
            label="Kilometres run per week"
            deps={[weeks, props.range]}
            build={(theme) =>
              weekBars(
                theme,
                weeks,
                [{ label: 'km', color: theme.series.runs, values: weeks.map((w) => Math.round(w.runKm * 10) / 10) }],
                (n) => `${formatKm(n)} km`,
              )
            }
          />
        ) : runs.length === 0 ? null : (
          <ChartView
            label="Pace per run, faster is higher"
            deps={[runs, props.range]}
            build={(theme) => {
              const paces = runs.map((r) => r.pace);
              const lo = Math.min(...paces);
              const hi = Math.max(...paces);
              const pad = (hi - lo) * 0.15 || 15;
              return {
                type: 'line',
                data: {
                  datasets: [
                    {
                      data: runs.map((r) => ({ x: r.at, y: Math.round(r.pace) })),
                      borderColor: theme.accent,
                      backgroundColor: theme.accent,
                      borderWidth: 2,
                      pointRadius: runs.length > 40 ? 0 : 4,
                      pointHoverRadius: 6,
                      pointBorderColor: theme.surface,
                      pointBorderWidth: 2,
                      pointHitRadius: 16,
                      tension: 0,
                    },
                  ],
                },
                options: {
                  interaction: { mode: 'nearest', axis: 'x', intersect: false },
                  scales: {
                    x: timeAxis(theme, runs[0]!.at, runs[runs.length - 1]!.at),
                    // Faster (fewer seconds per km) is higher.
                    y: axis(theme, {
                      reverse: true,
                      suggestedMin: Math.max(0, lo - pad),
                      suggestedMax: hi + pad,
                      ticks: { callback: (v: number | string) => formatPace(Number(v)) },
                    }),
                  },
                  plugins: {
                    tooltip: {
                      callbacks: {
                        title: (items) => formatDate(runs[items[0]!.dataIndex]!.at, input.now),
                        label: (item) => `${formatPace(runs[item.dataIndex]!.pace)} /km`,
                        footer: (items) => {
                          const r = runs[items[0]!.dataIndex]!;
                          return `${formatKm(r.distanceKm)} km in ${formatRunTime(r.durationSec)}`;
                        },
                      },
                    },
                  },
                },
              };
            }}
          />
        )}
        <p className="stats-note">
          {runs.length === 0
            ? 'No runs in this range.'
            : view === 'km'
              ? `Average ${formatKm(Math.round((km / activeWeeks) * 10) / 10)} km in the weeks you ran.`
              : 'Minutes per km, one point per run. Faster is higher.'}
        </p>
      </div>
    </>
  );
}

// ---------------------------------------------------------------- Body weight

function BodyWeightChart(props: { data: StatsData; range: Range }) {
  const { input } = props.data;
  const from = rangeStartDate(props.range, input.now);
  const entries = props.data.bodyWeights.filter((b) => from === null || b.date >= from);
  if (props.data.bodyWeights.length === 0) return null;
  const points = entries.map((b) => ({ x: jerusalemTime(b.date, 12), y: b.kg }));
  const first = entries[0];
  const last = entries[entries.length - 1];

  return (
    <>
      <h2 className="section-title">Body weight</h2>
      <div className="card stats-card">
        <div className="stats-headline">
          <span className="stats-headline-title">Latest</span>
          {last ? (
            <>
              <span className="stats-headline-value">{formatNumber(last.kg)} kg</span>
              {first && first !== last && (
                <span className="muted small">
                  {formatDelta(last.kg - first.kg)} kg since {formatDate(jerusalemTime(first.date, 12), input.now)}
                </span>
              )}
            </>
          ) : (
            <span className="muted small">No entries in this range.</span>
          )}
        </div>
        {entries.length >= 2 ? (
          <ChartView
            label="Body weight over time"
            deps={[entries]}
            build={(theme) => ({
              type: 'line',
              data: {
                datasets: [
                  {
                    data: points,
                    borderColor: theme.accent,
                    backgroundColor: theme.accent,
                    borderWidth: 2,
                    pointRadius: points.length > 40 ? 0 : 4,
                    pointHoverRadius: 6,
                    pointBorderColor: theme.surface,
                    pointBorderWidth: 2,
                    pointHitRadius: 16,
                  },
                ],
              },
              options: {
                interaction: { mode: 'nearest', axis: 'x', intersect: false },
                scales: {
                  x: timeAxis(theme, points[0]!.x, points[points.length - 1]!.x),
                  y: valueAxis(theme, points.map((p) => p.y)),
                },
                plugins: {
                  tooltip: {
                    callbacks: {
                      title: (items) => formatDate(points[items[0]!.dataIndex]!.x, input.now),
                      label: (item) => `${formatNumber(points[item.dataIndex]!.y)} kg`,
                    },
                  },
                },
              },
            })}
          />
        ) : (
          entries.length === 1 && <p className="stats-note">The chart starts with a second entry.</p>
        )}
      </div>
    </>
  );
}
