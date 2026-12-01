import type { Id, Photo } from '../db/types';
import { formatDate } from '../lib/format';
import { useObjectUrl } from '../lib/useObjectUrl';
import { isoDateOf } from '../lib/week';

/** Photos grouped by day, newest first. Each opens a link or calls onPick. */
export function PhotoGrid(props: {
  photos: Photo[];
  hrefOf?: (photo: Photo) => string;
  onPick?: (photo: Photo) => void;
  selected?: readonly Id[];
}) {
  const groups: { date: string; label: string; photos: Photo[] }[] = [];
  for (const photo of props.photos) {
    const date = isoDateOf(photo.takenAt);
    const last = groups[groups.length - 1];
    if (last?.date === date) last.photos.push(photo);
    else groups.push({ date, label: formatDate(photo.takenAt), photos: [photo] });
  }
  return (
    <div className="photo-groups">
      {groups.map((group) => (
        <section key={group.date}>
          <h3 className="photo-day">{group.label}</h3>
          <div className="photo-grid">
            {group.photos.map((photo) => {
              const selected = props.selected?.includes(photo.id) ?? false;
              const thumb = <PhotoThumb photo={photo} />;
              return props.hrefOf ? (
                <a key={photo.id} className="photo-cell" href={props.hrefOf(photo)} aria-label={`Photo, ${group.label}`}>
                  {thumb}
                </a>
              ) : (
                <button
                  key={photo.id}
                  type="button"
                  className={`photo-cell${selected ? ' photo-cell-selected' : ''}`}
                  aria-pressed={selected}
                  aria-label={`Photo, ${group.label}`}
                  onClick={() => props.onPick?.(photo)}
                >
                  {thumb}
                </button>
              );
            })}
          </div>
        </section>
      ))}
    </div>
  );
}

export function PhotoThumb({ photo }: { photo: Photo }) {
  const url = useObjectUrl(photo.thumb);
  return url ? <img src={url} alt="" /> : null;
}
