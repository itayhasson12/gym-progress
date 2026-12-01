import { useEffect, useRef, useState, type ReactNode } from 'react';
import { getLastBackupAt, readBackup, restoreBackup } from '../backup/backup';
import { EXPORT_LABELS, useBackupExport } from '../backup/useBackupExport';
import { ChevronLeftIcon } from '../components/Icons';
import { DB_NAME, db } from '../db/db';
import {
  disableRestAlerts,
  enableRestAlerts,
  getRestAlertStatus,
  testRestAlert,
  type RestAlertStatus,
} from '../lib/restAlerts';
import { formatDay } from '../lib/format';
import { getStorageStatus, type StorageStatus } from '../lib/storage';
import { useLive } from '../lib/useLive';
import { daysBetween } from '../lib/week';
import { act, NumberField } from '../components/ui';
import { DEFAULT_SIDE_SWITCH_SEC, getSideSwitchSec, setMeta } from '../db/meta';

const buildTime = new Intl.DateTimeFormat('en-GB', {
  dateStyle: 'medium',
  timeStyle: 'short',
  timeZone: 'Asia/Jerusalem',
}).format(new Date(__BUILD_TIME__));

function isStandalone(): boolean {
  const iosStandalone = (navigator as Navigator & { standalone?: boolean }).standalone === true;
  return iosStandalone || window.matchMedia('(display-mode: standalone)').matches;
}

/**
 * Acquires and immediately releases a screen wake lock, which the Phase 2
 * Timer needs. Runs from a tap, like the Timer will, since a browser may
 * refuse a wake lock that wasn't requested from a user gesture.
 */
async function testWakeLock(): Promise<string> {
  try {
    const lock = await navigator.wakeLock.request('screen');
    await lock.release();
    return 'Works';
  } catch (error) {
    return `Unavailable (${error instanceof Error ? error.name : 'error'})`;
  }
}

function formatBytes(bytes: number): string {
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  const rounded = unit > 0 && value < 10 ? value.toFixed(1) : String(Math.round(value));
  return `${rounded} ${units[unit]}`;
}

function describePersisted(storage: StorageStatus | null): string {
  if (!storage) return '…';
  if (storage.persisted === null) return 'Unknown';
  return storage.persisted ? 'Yes' : 'No';
}

function describeUsage(storage: StorageStatus | null): string {
  if (!storage) return '…';
  if (storage.usageBytes === null) return 'Unknown';
  const used = formatBytes(storage.usageBytes);
  return storage.quotaBytes ? `${used} of ${formatBytes(storage.quotaBytes)}` : used;
}

export function Settings() {
  const [storage, setStorage] = useState<StorageStatus | null>(null);
  const [wakeLockResult, setWakeLockResult] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void getStorageStatus().then((status) => {
      if (!cancelled) setStorage(status);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const standalone = isStandalone();
  const offlineReady = 'serviceWorker' in navigator && navigator.serviceWorker.controller !== null;
  const wakeLock: ReactNode = !('wakeLock' in navigator)
    ? 'Not supported'
    : (wakeLockResult ?? (
        <button
          type="button"
          className="button-plain row-button"
          onClick={() => void testWakeLock().then(setWakeLockResult)}
        >
          Test
        </button>
      ));

  return (
    <>
      <header className="screen-header">
        <a className="back-link" href="#/progress">
          <ChevronLeftIcon />
          Progress
        </a>
      </header>
      <h1 className="screen-title">Settings</h1>

      <BackupSection />

      <h2 className="section-title">This install</h2>
      <ul className="list">
        <Row label="Running as" value={standalone ? 'Home Screen app' : 'Browser tab'} />
        <Row label="Works offline" value={offlineReady ? 'Yes' : 'Not yet'} />
        <Row label="Storage persisted" value={describePersisted(storage)} />
        <Row label="Storage used" value={describeUsage(storage)} />
        <Row label="Screen Wake Lock" value={wakeLock} />
      </ul>
      {!standalone && (
        <p className="section-footer">
          To install: open this page in Safari, then Share → Add to Home Screen. The Home Screen
          app keeps its own data, separate from Safari.
        </p>
      )}
      {!offlineReady && (
        <p className="section-footer">
          Offline mode turns on after the app has loaded once. Reopen this screen to check.
        </p>
      )}

      <RestAlertsSection />
      <StretchesSection />

      <h2 className="section-title">About</h2>
      <ul className="list">
        <Row label="Build" value={buildTime} />
        <Row label="Database" value={`${DB_NAME}, schema v${db.verno}`} />
      </ul>
    </>
  );
}

function describeLastBackup(at: number | undefined): string {
  if (at === undefined) return 'Never';
  const days = daysBetween(at, Date.now());
  if (days <= 0) return 'Today';
  if (days === 1) return 'Yesterday';
  return `${days} days ago`;
}

/** Save everything to one .zip via the share sheet, or replace everything from one. */
function BackupSection() {
  const lastBackupAt = useLive(async () => (await getLastBackupAt(db)) ?? null, []);
  const { step, run } = useBackupExport();
  const fileInput = useRef<HTMLInputElement>(null);
  const [restoring, setRestoring] = useState(false);

  const restore = (file: File) =>
    act(async () => {
      setRestoring(true);
      try {
        const backup = await readBackup(db, file);
        const sessions = backup.counts.sessions ?? 0;
        const photos = backup.counts.photos ?? 0;
        const ok = window.confirm(
          `Replace ALL data on this phone with the backup from ${formatDay(backup.exportedAt)}?

` +
            `It has ${sessions} ${sessions === 1 ? 'workout' : 'workouts'} and ${photos} ${photos === 1 ? 'photo' : 'photos'}. ` +
            'Anything on this phone that is not in that backup will be lost.',
        );
        if (!ok) return;
        await restoreBackup(db, backup);
        window.alert('Backup restored.');
        window.location.reload(); // start clean with the restored data
      } finally {
        setRestoring(false);
      }
    });

  return (
    <>
      <h2 className="section-title">Backup</h2>
      <ul className="list">
        <Row
          label="Last backup"
          value={lastBackupAt === undefined ? '…' : describeLastBackup(lastBackupAt ?? undefined)}
        />
        <Row
          label="Save all data"
          value={
            <button
              type="button"
              className="button-plain row-button"
              disabled={step === 'working'}
              onClick={run}
            >
              {EXPORT_LABELS[step]}
            </button>
          }
        />
        <Row
          label="Restore"
          value={
            <button
              type="button"
              className="button-plain row-button destructive-text"
              disabled={restoring}
              onClick={() => fileInput.current?.click()}
            >
              {restoring ? 'Reading…' : 'From file…'}
            </button>
          }
        />
      </ul>
      <input
        ref={fileInput}
        type="file"
        accept=".zip,application/zip"
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = ''; // picking the same file again still triggers
          if (file) restore(file);
        }}
      />
      <p className="section-footer">
        One .zip with all workouts, notes and photos. In the share sheet choose Save to Files, then
        iCloud Drive. Save it to the same folder each time and iOS offers to replace the old one.
        After each week closes (Saturday 23:59) the app asks for a new one. Restoring replaces
        everything on this phone.
      </p>
    </>
  );
}

const REST_ALERT_TEXT: Record<RestAlertStatus, string> = {
  'not-configured': 'Not set up',
  unsupported: 'Home Screen app only',
  denied: 'Blocked',
  off: 'Off',
  on: 'On',
};

/** Turn "Rest over" notifications on or off, and send a test one. */
function RestAlertsSection() {
  const [status, setStatus] = useState<RestAlertStatus | null>(null);
  const [testSent, setTestSent] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void getRestAlertStatus().then((s) => !cancelled && setStatus(s));
    return () => {
      cancelled = true;
    };
  }, []);

  const toggle = () =>
    act(async () => {
      if (status === 'on') {
        await disableRestAlerts();
        setStatus('off');
      } else {
        setStatus(await enableRestAlerts());
      }
    });

  return (
    <>
      <h2 className="section-title">Rest alerts</h2>
      <ul className="list">
        <Row
          label="Notify when rest is over"
          value={
            status === 'on' || status === 'off' ? (
              <button type="button" className="button-plain row-button" onClick={toggle}>
                {status === 'on' ? 'Turn off' : 'Turn on'}
              </button>
            ) : status ? (
              REST_ALERT_TEXT[status]
            ) : (
              '…'
            )
          }
        />
        {status === 'on' && (
          <Row
            label="Test"
            value={
              testSent ? (
                'Sent, leave the app'
              ) : (
                <button
                  type="button"
                  className="button-plain row-button"
                  onClick={() => {
                    testRestAlert(5);
                    setTestSent(true);
                  }}
                >
                  Notify in 5s
                </button>
              )
            }
          />
        )}
      </ul>
      <p className="section-footer">
        {status === 'denied'
          ? 'Notifications are blocked. Allow them in iOS Settings → Notifications → Gym Progress.'
          : status === 'unsupported'
            ? 'Works in the Home Screen app (iOS 16.4 or later), not in a Safari tab.'
            : 'Only while the app is in the background, e.g. when you switch to another app during a rest. Uses a small push server that gets only the rest end time, never your workouts.'}
      </p>
    </>
  );
}

function Row({ label, value }: { label: string; value: ReactNode }) {
  return (
    <li className="list-row">
      <span>{label}</span>
      <span className="list-value">{value}</span>
    </li>
  );
}

function StretchesSection() {
  const sideSwitchSec = useLive(() => getSideSwitchSec(db), []);
  return (
    <>
      <h2 className="section-title">Stretches</h2>
      <ul className="list">
        <li className="list-row">
          <span>Pause between holds (seconds)</span>
          <span className="list-value settings-number">
            {sideSwitchSec !== undefined && (
              <NumberField
                label="Pause between holds in seconds"
                value={sideSwitchSec}
                placeholder={String(DEFAULT_SIDE_SWITCH_SEC)}
                onCommit={(n) => {
                  if (n !== undefined && n >= 0 && n <= 120) act(setMeta(db, 'sideSwitchSec', Math.round(n)));
                }}
              />
            )}
          </span>
        </li>
      </ul>
      <p className="section-footer">
        Guided mode waits this long before each hold, to switch sides or get into the next stretch.
      </p>
    </>
  );
}
