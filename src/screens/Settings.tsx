import { useEffect, useState, type ReactNode } from 'react';
import { ChevronLeftIcon } from '../components/Icons';
import { DB_NAME, db } from '../db/db';
import { getStorageStatus, type StorageStatus } from '../lib/storage';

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

      <h2 className="section-title">About</h2>
      <ul className="list">
        <Row label="Build" value={buildTime} />
        <Row label="Database" value={`${DB_NAME}, schema v${db.verno}`} />
      </ul>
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
