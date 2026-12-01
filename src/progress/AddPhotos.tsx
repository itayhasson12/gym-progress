import { useEffect, useRef, useState } from 'react';
import { act, Sheet } from '../components/ui';
import { db } from '../db/db';
import type { EpochMs, Id, IsoDate } from '../db/types';
import { readPhotoDate } from '../lib/exif';
import { resizePhoto, type ResizedPhoto } from '../lib/image';
import { useObjectUrl } from '../lib/useObjectUrl';
import { isoDateOf, jerusalemTime } from '../lib/week';
import { addPhotos } from './repo';

/**
 * A button that picks photos (library or camera, via the iOS file picker),
 * then asks for their dates before saving them.
 */
export function AddPhotosButton(props: { sessionId?: Id; label: string; className?: string }) {
  const input = useRef<HTMLInputElement>(null);
  const [files, setFiles] = useState<File[] | null>(null);
  return (
    <>
      <button type="button" className={props.className ?? 'button-plain'} onClick={() => input.current?.click()}>
        {props.label}
      </button>
      <input
        ref={input}
        type="file"
        accept="image/*"
        multiple
        hidden
        onChange={(e) => {
          const picked = [...(e.target.files ?? [])];
          e.target.value = ''; // picking the same photo again still triggers
          if (picked.length > 0) setFiles(picked);
        }}
      />
      {files && <AddPhotosSheet files={files} sessionId={props.sessionId} onClose={() => setFiles(null)} />}
    </>
  );
}

interface Item {
  key: number;
  state: 'working' | 'ready' | 'failed';
  error?: string;
  /** From the photo's EXIF date (or the file's date). */
  takenAt?: EpochMs;
  /** What the user picked; defaults to takenAt's date. */
  date: IsoDate;
  photo?: ResizedPhoto;
}

function AddPhotosSheet(props: { files: File[]; sessionId?: Id; onClose: () => void }) {
  const today = isoDateOf(Date.now());
  const [items, setItems] = useState<Item[]>(() => props.files.map((_, key) => ({ key, state: 'working', date: today })));
  const [saving, setSaving] = useState(false);

  // One photo at a time: decoding several full-size photos at once can run
  // an iPhone out of memory.
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      for (const [key, file] of props.files.entries()) {
        if (cancelled) return;
        let update: Partial<Item>;
        try {
          const photo = await resizePhoto(file);
          const now = Date.now();
          const fileDate = file.lastModified > 0 && file.lastModified <= now ? file.lastModified : now;
          const takenAt = (await readPhotoDate(file)) ?? fileDate;
          update = { state: 'ready', takenAt, date: isoDateOf(Math.min(takenAt, now)), photo };
        } catch (error) {
          update = { state: 'failed', error: error instanceof Error ? error.message : String(error) };
        }
        if (!cancelled) setItems((prev) => prev.map((it) => (it.key === key ? { ...it, ...update } : it)));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [props.files]);

  const ready = items.filter((it) => it.state === 'ready');
  const working = items.some((it) => it.state === 'working');
  const datesOk = ready.every((it) => /^\d{4}-\d{2}-\d{2}$/.test(it.date) && it.date <= today);

  const save = () =>
    act(async () => {
      setSaving(true);
      try {
        await addPhotos(
          db,
          ready.map((it) => ({
            // Keep the exact moment unless the user picked another day.
            takenAt: it.takenAt !== undefined && isoDateOf(it.takenAt) === it.date ? it.takenAt : jerusalemTime(it.date, 12),
            blob: it.photo!.blob,
            thumb: it.photo!.thumb,
          })),
          props.sessionId,
        );
        props.onClose();
      } finally {
        setSaving(false);
      }
    });

  return (
    <Sheet
      title={props.files.length === 1 ? 'Add photo' : `Add ${props.files.length} photos`}
      onClose={props.onClose}
      onSubmit={save}
      submitDisabled={working || saving || ready.length === 0 || !datesOk}
    >
      <ul className="list">
        {items.map((it) => (
          <li key={it.key} className="list-row photo-add-row">
            <AddThumb photo={it.photo} />
            {it.state === 'failed' ? (
              <span className="photo-add-main destructive-text small">{it.error}</span>
            ) : (
              <input
                className="text-field photo-add-main"
                type="date"
                aria-label="Date taken"
                max={today}
                value={it.date}
                disabled={it.state !== 'ready'}
                onChange={(e) =>
                  setItems((prev) => prev.map((x) => (x.key === it.key ? { ...x, date: e.target.value } : x)))
                }
              />
            )}
            <button
              type="button"
              className="button-plain"
              aria-label="Remove"
              onClick={() => setItems((prev) => prev.filter((x) => x.key !== it.key))}
            >
              Remove
            </button>
          </li>
        ))}
      </ul>
      <p className="sheet-text">
        {working
          ? 'Preparing photos…'
          : 'The date comes from the photo; change it if it’s wrong. Photos are kept in the app and its backups, not in your photo library.'}
        {props.sessionId && ' They’re linked to this workout.'}
      </p>
    </Sheet>
  );
}

function AddThumb({ photo }: { photo?: ResizedPhoto }) {
  const url = useObjectUrl(photo?.thumb);
  return <span className="photo-add-thumb">{url && <img src={url} alt="" />}</span>;
}
