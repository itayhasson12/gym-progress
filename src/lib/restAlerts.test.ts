import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The push server is optional. These tests check that when it's down, slow or
// unreachable, nothing throws, nothing waits on it, and the app goes on as before.

type Listener = () => void;

function setup(fetchImpl: (...args: unknown[]) => unknown) {
  const docListeners: Record<string, Listener[]> = {};
  const winListeners: Record<string, Listener[]> = {};
  const doc = {
    visibilityState: 'visible' as 'visible' | 'hidden',
    addEventListener: (type: string, fn: Listener) => (docListeners[type] ??= []).push(fn),
  };
  const subscription = {
    toJSON: () => ({ endpoint: 'https://web.push.apple.com/abc', keys: { p256dh: 'p', auth: 'a' } }),
  };
  const registration = {
    pushManager: { getSubscription: async () => subscription },
    getNotifications: async () => {
      throw new Error('Not supported on iOS');
    },
  };
  const fetchMock = vi.fn(fetchImpl);

  vi.stubGlobal('document', doc);
  vi.stubGlobal('window', {
    PushManager: class {},
    Notification: class {},
    addEventListener: (type: string, fn: Listener) => (winListeners[type] ??= []).push(fn),
  });
  vi.stubGlobal('navigator', { serviceWorker: { ready: Promise.resolve(registration) } });
  vi.stubGlobal('Notification', { permission: 'granted' });
  vi.stubGlobal('fetch', fetchMock);

  const fire = (type: 'hidden' | 'visible' | 'pagehide') => {
    if (type === 'pagehide') {
      for (const fn of winListeners.pagehide ?? []) fn();
      return;
    }
    doc.visibilityState = type;
    for (const fn of docListeners.visibilitychange ?? []) fn();
  };
  return { fetchMock, fire };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(() => {
  vi.resetModules();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

async function loadAndInstall() {
  const alerts = await import('./restAlerts');
  alerts.installRestAlerts();
  await flush(); // the subscription is read in the background
  return alerts;
}

describe('rest alerts when the push server is unavailable', () => {
  it('schedules on hide and cancels on return when the server works', async () => {
    const { fetchMock, fire } = setup(() => Promise.resolve(new Response('ok')));
    const alerts = await loadAndInstall();
    alerts.setPendingRest({ endsAt: Date.now() + 60_000, label: 'Bench press · next set' });

    fire('hidden');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toMatch(/\/schedule$/);
    expect(init.keepalive).toBe(true);
    expect(JSON.parse(init.body as string)).toMatchObject({ title: 'Rest over', body: 'Bench press · next set' });

    fire('visible');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[1]![0]).toMatch(/\/cancel$/);
  });

  it('server down (request fails): nothing throws', async () => {
    const { fetchMock, fire } = setup(() => Promise.reject(new TypeError('Failed to fetch')));
    const alerts = await loadAndInstall();
    alerts.setPendingRest({ endsAt: Date.now() + 60_000, label: 'x' });
    expect(() => fire('hidden')).not.toThrow();
    expect(() => fire('visible')).not.toThrow();
    await flush(); // the rejection is handled, not unhandled
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('fetch throwing synchronously: nothing throws', async () => {
    const { fire } = setup(() => {
      throw new TypeError('bad');
    });
    const alerts = await loadAndInstall();
    alerts.setPendingRest({ endsAt: Date.now() + 60_000, label: 'x' });
    expect(() => fire('hidden')).not.toThrow();
    expect(() => fire('pagehide')).not.toThrow();
    expect(() => fire('visible')).not.toThrow();
    expect(() => alerts.testRestAlert(5)).not.toThrow();
  });

  it('server hanging: handlers return immediately without waiting', async () => {
    const { fetchMock, fire } = setup(() => new Promise(() => {}));
    const alerts = await loadAndInstall();
    alerts.setPendingRest({ endsAt: Date.now() + 60_000, label: 'x' });
    const started = Date.now();
    fire('hidden');
    fire('visible');
    expect(Date.now() - started).toBeLessThan(50);
    const init = fetchMock.mock.calls[0]![1] as RequestInit;
    expect(init.signal).toBeDefined(); // gives up after a timeout
  });

  it('does nothing with no rest running or a rest about to end', async () => {
    const { fetchMock, fire } = setup(() => Promise.resolve(new Response('ok')));
    const alerts = await loadAndInstall();
    fire('hidden');
    alerts.setPendingRest({ endsAt: Date.now() + 500, label: 'x' });
    fire('hidden');
    fire('visible');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('no service worker (dev server): status resolves instead of hanging', async () => {
    setup(() => Promise.resolve(new Response('ok')));
    vi.stubGlobal('navigator', { serviceWorker: { ready: new Promise(() => {}) } });
    vi.useFakeTimers();
    try {
      const alerts = await import('./restAlerts');
      const status = alerts.getRestAlertStatus();
      await vi.advanceTimersByTimeAsync(3500);
      expect(await status).toBe('unsupported');
    } finally {
      vi.useRealTimers();
    }
  });
});
