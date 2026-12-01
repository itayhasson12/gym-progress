import { useState } from 'react';
import { db } from '../db/db';
import { useLive } from '../lib/useLive';
import { formatWeekRange, weekSummaryLine } from '../progress/WeekScreens';
import { lastClosedWeekStart, loadWeek } from '../progress/weeks';
import { isBackupDue } from './backup';
import { EXPORT_LABELS, useBackupExport } from './useBackupExport';

/** Closed with "Later": stays hidden until the app is next launched. */
let dismissed = false;

/**
 * Once a week has closed (Saturday 23:59) with data not in a backup yet:
 * the closed week's summary, and one tap saves the backup to Files / iCloud
 * Drive. iOS needs that tap; a web app can't save files on its own.
 */
export function BackupBanner() {
  const due = useLive(async () => {
    if (!(await isBackupDue(db))) return null;
    const start = lastClosedWeekStart();
    return { start, week: await loadWeek(db, start) };
  }, []);
  const [hidden, setHidden] = useState(dismissed);
  const { step, run } = useBackupExport();

  if (!due || hidden || step === 'done') return null;
  return (
    <div className="backup-banner" role="status">
      <a className="backup-banner-text" href={`#/progress/week/${due.start}`}>
        <span className="backup-banner-title">Week closed</span>
        <span className="backup-banner-sub">
          {due.week ? `${formatWeekRange(due.start)}: ${weekSummaryLine(due.week)}` : 'Save a backup to Files / iCloud Drive'}
        </span>
      </a>
      <button
        type="button"
        className="button-plain"
        onClick={() => {
          dismissed = true;
          setHidden(true);
        }}
      >
        Later
      </button>
      <button type="button" className="button-primary" disabled={step === 'working'} onClick={run}>
        {step === 'idle' ? 'Back up' : EXPORT_LABELS[step]}
      </button>
    </div>
  );
}
