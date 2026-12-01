import { useState } from 'react';
import { ChevronLeftIcon } from '../components/Icons';
import { act, navigate } from '../components/ui';
import { db } from '../db/db';
import type { Id, Photo } from '../db/types';
import { formatDate, formatNumber, formatTime } from '../lib/format';
import { useLive } from '../lib/useLive';
import { useObjectUrl } from '../lib/useObjectUrl';
import { daysBetween, isoDateOf } from '../lib/week';
import { PhotoGrid } from './PhotoGrid';
import { bodyWeightInWeek, deletePhoto, listPhotos } from './repo';

function BackToProgress() {
  return (
    <header className="screen-header">
      <a className="back-link" href="#/progress">
        <ChevronLeftIcon />
        Progress
      </a>
    </header>
  );
}

/** One photo, full size. */
export function PhotoScreen({ photoId }: { photoId: Id }) {
  const data = useLive(async () => {
    const photo = await db.photos.get(photoId);
    if (!photo) return null;
    const session = photo.sessionId ? await db.sessions.get(photo.sessionId) : undefined;
    const workout = session ? await db.workouts.get(session.workoutId) : undefined;
    const program = workout ? await db.programs.get(workout.programId) : undefined;
    const kg = (await bodyWeightInWeek(db, isoDateOf(photo.takenAt)))?.kg;
    return {
      photo,
      kg,
      from: session && workout && program ? { href: `#/${program.kind}/session/${session.id}`, name: workout.name } : null,
    };
  }, [photoId]);
  const url = useObjectUrl(data?.photo.blob);

  if (data === undefined) return null;
  if (data === null) {
    return (
      <>
        <BackToProgress />
        <div className="empty-state">
          <p>This photo doesn't exist anymore.</p>
        </div>
      </>
    );
  }
  const { photo } = data;

  const remove = () => {
    if (!window.confirm("Delete this photo? It can't be undone here (backups you saved earlier still have it).")) return;
    act(async () => {
      await deletePhoto(db, photo.id);
      navigate('#/progress');
    });
  };

  return (
    <>
      <BackToProgress />
      <div className="photo-full">{url && <img src={url} alt={`Progress photo, ${formatDate(photo.takenAt)}`} />}</div>
      <p className="photo-caption">
        <strong>{formatDate(photo.takenAt)}</strong>
        <span className="muted">
          {' '}
          · {formatTime(photo.takenAt)}
          {data.kg !== undefined && ` · ${formatNumber(data.kg)} kg that week`}
        </span>
        {data.from && (
          <>
            <br />
            <a href={data.from.href} dir="auto">
              After {data.from.name}
            </a>
          </>
        )}
      </p>
      <div className="session-actions">
        <button type="button" className="button-destructive" onClick={remove}>
          Delete
        </button>
        <a className="button-primary" href={`#/progress/compare/${encodeURIComponent(photo.id)}`}>
          Compare with…
        </a>
      </div>
    </>
  );
}

/** Two photos side by side, older on the left. */
export function CompareScreen({ firstId }: { firstId?: Id }) {
  const photos = useLive(() => listPhotos(db), []);
  // In the order picked; a third pick replaces the earlier one.
  const [picked, setPicked] = useState<Id[]>(firstId ? [firstId] : []);
  if (photos === undefined) return null;

  const chosen = picked
    .map((id) => photos.find((p) => p.id === id))
    .filter((p): p is Photo => p !== undefined)
    .sort((a, b) => a.takenAt - b.takenAt);

  const pick = (photo: Photo) =>
    setPicked((prev) => {
      if (prev.includes(photo.id)) return prev.filter((id) => id !== photo.id);
      return [...prev, photo.id].slice(-2);
    });

  let subtitle = 'Pick two photos below.';
  if (chosen.length === 1) subtitle = 'Pick one more.';
  const [older, newer] = chosen;
  if (older && newer) {
    const days = daysBetween(older.takenAt, newer.takenAt);
    subtitle =
      days === 0 ? 'Same day' : days % 7 === 0 ? `${days / 7} ${days === 7 ? 'week' : 'weeks'} apart` : `${days} ${days === 1 ? 'day' : 'days'} apart`;
  }

  return (
    <>
      <BackToProgress />
      <h1 className="screen-title">Compare</h1>
      <p className="screen-subtitle">{subtitle}</p>
      <div className="compare">
        {[0, 1].map((i) => (chosen[i] ? <CompareSide key={chosen[i].id} photo={chosen[i]} /> : <div key={i} className="compare-empty" />))}
      </div>
      <PhotoGrid photos={photos} onPick={pick} selected={picked} />
    </>
  );
}

function CompareSide({ photo }: { photo: Photo }) {
  const url = useObjectUrl(photo.blob);
  const kg = useLive(async () => (await bodyWeightInWeek(db, isoDateOf(photo.takenAt)))?.kg ?? null, [photo.takenAt]);
  return (
    <figure className="compare-side">
      <div className="compare-frame">{url && <img src={url} alt="" />}</div>
      <figcaption className="small">
        {formatDate(photo.takenAt)}
        {kg != null && <span className="muted"> · {formatNumber(kg)} kg</span>}
      </figcaption>
    </figure>
  );
}
