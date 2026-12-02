// Stored entity shapes. See docs/spec.md ("Data model") for the rules behind them.
// Only fields listed in the Dexie schema (db.ts) are indexed; everything else is
// filtered in memory. Booleans can't be indexed by IndexedDB at all.

/** Primary key: a UUID string (see newId). */
export type Id = string;
/** A moment in time: milliseconds since the Unix epoch. */
export type EpochMs = number;
/** A calendar date, 'YYYY-MM-DD', in Asia/Jerusalem. */
export type IsoDate = string;

export type WorkoutKind = 'weights' | 'abs' | 'stretches';
/** 'cm' = a flexibility measurement (Phase 6 monthly check); bigger is better. */
export type Measure = 'reps' | 'seconds' | 'cm';
export type Side = 'L' | 'R';
/** Weight unit, per exercise (schema v2). 1 lb = 0.45359237 kg. */
export type WeightUnit = 'kg' | 'lb';

/** Groups the workouts of one kind. At most one active program per kind. */
export interface Program {
  id: Id;
  name: string;
  kind: WorkoutKind;
  active: boolean;
  createdAt: EpochMs;
  /** Set when the program is retired; it stays browsable. */
  archivedAt?: EpochMs;
}

/** A workout template, e.g. "A1". */
export interface Workout {
  id: Id;
  programId: Id;
  name: string;
  order: number;
  archived: boolean;
}

/** Global exercise library. History and progress are keyed by exercise id. */
export interface Exercise {
  id: Id;
  name: string;
  measure: Measure;
  /** Targets apply to each side, and set logs record the side. */
  perSide: boolean;
  /**
   * Bodyweight exercise (pull-up, dip, most abs): set weights are the added
   * load, e.g. +10 belt = 10, assisted by 20 = -20, plain bodyweight = null.
   * Added in Phase 2, not indexed; missing on older rows = false.
   */
  bodyweight?: boolean;
  /**
   * The unit new sets are logged in and everything is shown in (older sets in
   * the other unit are converted for display, never rewritten). Schema v2;
   * the upgrade set 'kg' on every older exercise.
   */
  weightUnit: WeightUnit;
  archived: boolean;
}

/** One exercise slot in a workout template. */
export interface WorkoutExercise {
  id: Id;
  workoutId: Id;
  exerciseId: Id;
  order: number;
  targetSets: number;
  repMin?: number;
  repMax?: number;
  targetSeconds?: number;
  restSec?: number;
  /** Persistent exercise note: carries over to later sessions until edited. */
  note: string;
  archived: boolean;
  /**
   * The slot this one was cloned from by "Start new program", so prefill can
   * follow a slot's history across programs. Added in Phase 2, not indexed.
   */
  clonedFromId?: Id;
}

export interface Session {
  id: Id;
  workoutId: Id;
  /** For a past session logged later: the chosen day (noon, Jerusalem). */
  startedAt: EpochMs;
  /**
   * Unset while the session is still in progress. A past session logged later
   * finishes at its startedAt (its real duration is unknown).
   */
  finishedAt?: EpochMs;
  /** Belongs to this session only. */
  note: string;
  /**
   * Set only on a past session logged after the fact ("Log past session"):
   * when it was entered. Added in Phase 3, not indexed; missing = live session.
   */
  loggedAt?: EpochMs;
}

/**
 * One exercise as done in one session: a snapshot of its template slot taken
 * when the session starts, so later template edits never change history.
 */
export interface SessionExercise {
  id: Id;
  sessionId: Id;
  exerciseId: Id;
  /** The template slot this came from; null = today-only exercise. */
  workoutExerciseId: Id | null;
  exerciseName: string;
  order: number;
  targetSets?: number;
  repMin?: number;
  repMax?: number;
  targetSeconds?: number;
  restSec?: number;
  note: string;
}

export interface SetLog {
  id: Id;
  sessionExerciseId: Id;
  sessionId: Id;
  exerciseId: Id;
  setIndex: number;
  /**
   * The weight exactly as entered, in `unit`. null = bodyweight. Schema v2
   * (v1 had weightKg; the upgrade copied it here with unit 'kg').
   */
  weight: number | null;
  /** The unit `weight` was entered in: the exercise's unit at the time. */
  unit: WeightUnit;
  reps?: number;
  seconds?: number;
  /**
   * For 'cm' exercises (flexibility check), can be negative (e.g. toe touch
   * short of the toes). Added in Phase 6, not indexed.
   */
  cm?: number;
  /**
   * null = not a per-side exercise. A per-side exercise has one row per side
   * per set, L then R, numbered on by setIndex (L1 = 0, R1 = 1, L2 = 2, ...).
   */
  side: Side | null;
  /**
   * When the set was ticked done. Only matters while a session is in progress:
   * unticked sets are deleted when it finishes, so every set of a finished
   * session counts as done (rows from before Phase 2 have no doneAt).
   * While unticked, empty inputs are stored as undefined (null for weight) and
   * the previous session's values are only shown as placeholders.
   * Added in Phase 2, not indexed.
   */
  doneAt?: EpochMs;
}

/** One body-weight entry per week (Sun–Sat): saving another in that week replaces it. */
export interface BodyWeight {
  id: Id;
  date: IsoDate;
  kg: number;
  /**
   * When this entry was last saved (added or edited), so a backfilled entry
   * still counts as new for the weekly backup reminder. Added in Phase 4, not
   * indexed; missing on older rows.
   */
  enteredAt?: EpochMs;
}

export interface Photo {
  id: Id;
  /** When the photo was taken: its own (EXIF) date by default, editable when adding. */
  takenAt: EpochMs;
  /** The workout it was added after, if any. */
  sessionId?: Id;
  /** Resized JPEG, ~1600px on the long edge. */
  blob: Blob;
  /** Small JPEG for grids. */
  thumb: Blob;
  /** When it was added to the app. Added in Phase 4, not indexed; missing on older rows. */
  enteredAt?: EpochMs;
}

export interface Run {
  id: Id;
  date: IsoDate;
  distanceKm: number;
  durationSec: number;
  note: string;
  /**
   * When this run was last saved (added or edited), so a backfilled run still
   * counts as new for the weekly backup reminder. Added with the Runs tab, not
   * indexed; missing on older rows.
   */
  enteredAt?: EpochMs;
}

/**
 * App settings and bookkeeping, e.g. lastBackupAt, sideSwitchSec.
 * A missing key means "use the default". The schema version is not stored
 * here; it's Dexie's own (db.verno).
 */
export interface MetaEntry {
  key: string;
  value: unknown;
}
