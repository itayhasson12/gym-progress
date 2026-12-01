// "Rest over" notifications while the app is in the background.
//
// iOS web apps can't run code or schedule notifications in the background, so
// when the app is hidden during a rest, it asks the push server
// (push-server/) to send a push at the rest's end time. When the app comes
// back, it cancels that push. The server gets only the push subscription, the
// end time and the notification text.
//
// iOS doesn't let a web app remove a notification that was already shown, so
// one that fired stays until it's tapped (we still try, in case it's allowed).
//
// The server is optional: if it's down, slow or unreachable, nothing here
// throws, waits or blocks. The in-app timer never depends on it; you just
// don't get the notification. Requests are fire-and-forget with a timeout.

import { PUSH_SERVER_URL, VAPID_PUBLIC_KEY } from './pushConfig';

export interface PendingRest {
  endsAt: number;
  /** Shown as the notification body, e.g. "Bench press · next set". */
  label: string;
}

export type RestAlertStatus =
  | 'not-configured' // pushConfig.ts is empty
  | 'unsupported' // no push here (e.g. Safari tab instead of the Home Screen app)
  | 'denied' // notifications blocked in iOS Settings
  | 'off'
  | 'on';

let pending: PendingRest | null = null;
let subscription: PushSubscriptionJSON | null = null;
let scheduled = false;

/** Rests closer to their end than this aren't worth a notification. */
const MIN_LEAD_MS = 2000;

export function isConfigured(): boolean {
  return PUSH_SERVER_URL !== '' && VAPID_PUBLIC_KEY !== '';
}

function pushSupported(): boolean {
  return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
}

/** How long to wait for the server before giving up on a request. */
const REQUEST_TIMEOUT_MS = 5000;
/** How long to wait for the service worker (it never comes in the dev server). */
const SW_TIMEOUT_MS = 3000;

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Timed out')), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

async function registration(): Promise<ServiceWorkerRegistration> {
  return withTimeout(navigator.serviceWorker.ready, SW_TIMEOUT_MS);
}

async function refreshSubscription(): Promise<void> {
  if (!pushSupported() || !isConfigured()) return;
  const sub = await (await registration()).pushManager.getSubscription();
  subscription = sub ? sub.toJSON() : null;
}

export async function getRestAlertStatus(): Promise<RestAlertStatus> {
  if (!isConfigured()) return 'not-configured';
  if (!pushSupported()) return 'unsupported';
  if (Notification.permission === 'denied') return 'denied';
  try {
    await refreshSubscription();
  } catch {
    return 'unsupported'; // no service worker (e.g. the dev server)
  }
  return subscription && Notification.permission === 'granted' ? 'on' : 'off';
}

function keyBytes(base64Url: string): Uint8Array<ArrayBuffer> {
  const base64 = base64Url.replace(/-/g, '+').replace(/_/g, '/');
  const binary = atob(base64 + '='.repeat((4 - (base64.length % 4)) % 4));
  return Uint8Array.from(binary, (c) => c.charCodeAt(0));
}

/** Asks for permission and subscribes. Must run from a tap (iOS requires it). */
export async function enableRestAlerts(): Promise<RestAlertStatus> {
  if (!isConfigured()) return 'not-configured';
  if (!pushSupported()) return 'unsupported';
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') return permission === 'denied' ? 'denied' : 'off';
  const reg = await registration();
  const sub =
    (await reg.pushManager.getSubscription()) ??
    (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(VAPID_PUBLIC_KEY) }));
  subscription = sub.toJSON();
  return 'on';
}

export async function disableRestAlerts(): Promise<void> {
  if (!pushSupported()) return;
  cancelScheduled();
  await (await (await registration()).pushManager.getSubscription())?.unsubscribe();
  subscription = null;
}

/** The rest that's counting down now (null = none, or the timer was closed). */
export function setPendingRest(rest: PendingRest | null): void {
  pending = rest;
}

function post(path: 'schedule' | 'cancel', body: object): void {
  // text/plain keeps this a "simple" request with no CORS preflight, and
  // keepalive lets it finish while iOS suspends the app. Never awaited.
  try {
    const signal = typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(REQUEST_TIMEOUT_MS) : undefined;
    fetch(`${PUSH_SERVER_URL}/${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain' },
      body: JSON.stringify(body),
      keepalive: true,
      mode: 'cors',
      signal,
    }).catch(() => {
      // Server down, slow or offline: no notification this time. Nothing else changes.
    });
  } catch {
    // fetch threw synchronously (very old browser, bad URL): same, ignore.
  }
}

function scheduleIfResting(now = Date.now()): void {
  if (!pending || !subscription || pending.endsAt - now < MIN_LEAD_MS) return;
  post('schedule', { subscription, endsAt: pending.endsAt, title: 'Rest over', body: pending.label });
  scheduled = true;
}

function cancelScheduled(): void {
  if (!scheduled || !subscription) return;
  post('cancel', { subscription });
  scheduled = false;
}

async function clearShownNotifications(): Promise<void> {
  if (!pushSupported()) return;
  try {
    for (const n of await (await registration()).getNotifications({ tag: 'rest' })) n.close();
  } catch {
    // Not supported (iOS): it stays until tapped.
  }
}

/** Installs the background/foreground handling once, at startup. */
export function installRestAlerts(): void {
  if (!isConfigured() || !pushSupported()) return;
  refreshSubscription().catch(() => {
    // No service worker yet: alerts stay off until the next start.
  });
  // Errors here must never reach the rest of the app.
  const safely = (fn: () => void) => () => {
    try {
      fn();
    } catch (error) {
      console.error('Rest alert failed', error);
    }
  };
  document.addEventListener(
    'visibilitychange',
    safely(() => {
      if (document.visibilityState === 'hidden') {
        scheduleIfResting();
      } else {
        cancelScheduled();
        void clearShownNotifications();
      }
    }),
  );
  // iOS may skip visibilitychange when the app is swiped away.
  window.addEventListener(
    'pagehide',
    safely(() => {
      if (!scheduled) scheduleIfResting();
    }),
  );
}

/** Sends a test notification in `seconds`; leave the app to see it. */
export function testRestAlert(seconds = 5): void {
  if (!subscription) return;
  post('schedule', {
    subscription,
    endsAt: Date.now() + seconds * 1000,
    title: 'Rest over',
    body: 'Test notification from Settings',
  });
}
