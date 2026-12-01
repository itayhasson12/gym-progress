// Gym Progress push server: the app's only server-side piece.
//
// It does one thing: when the app goes to the background during a rest, it
// asks for a "Rest over" push at the rest's end time; when the app comes back,
// it cancels it. It stores only the push subscription, the end time and the
// notification text, and deletes them once the push is sent or cancelled.
// No workout data is sent here.
//
// One Durable Object per push subscription holds the pending alert and uses
// an alarm to send it at the exact time.

import { buildPushRequest, isAllowedEndpoint, type PushSubscriptionJson } from './webpush';

interface Env {
  REST_ALARMS: DurableObjectNamespace;
  /** VAPID private key, JSON JWK. A secret: `wrangler secret put VAPID_PRIVATE_JWK`. */
  VAPID_PRIVATE_JWK: string;
  /** "https://..." or "mailto:..." contact sent to the push service. */
  VAPID_SUBJECT: string;
  /** Comma-separated origins the app is served from. */
  ALLOWED_ORIGINS: string;
}

/** The longest rest we accept: anything further out is a bug or abuse. */
const MAX_DELAY_MS = 60 * 60 * 1000;
const MAX_TEXT = 120;

interface Pending {
  subscription: PushSubscriptionJson;
  endsAt: number;
  title: string;
  body: string;
}

function corsHeaders(request: Request, env: Env): Record<string, string> {
  const origin = request.headers.get('Origin') ?? '';
  const allowed = env.ALLOWED_ORIGINS.split(',').map((o) => o.trim());
  return allowed.includes(origin)
    ? { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Methods': 'POST', Vary: 'Origin' }
    : {};
}

function text(value: unknown, fallback: string): string {
  return typeof value === 'string' && value.trim() ? value.trim().slice(0, MAX_TEXT) : fallback;
}

function parseSubscription(value: unknown): PushSubscriptionJson | null {
  const s = value as PushSubscriptionJson | null;
  if (!s || typeof s.endpoint !== 'string' || typeof s.keys?.p256dh !== 'string' || typeof s.keys?.auth !== 'string') {
    return null;
  }
  return isAllowedEndpoint(s.endpoint) ? { endpoint: s.endpoint, keys: { p256dh: s.keys.p256dh, auth: s.keys.auth } } : null;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const cors = corsHeaders(request, env);
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    const { pathname } = new URL(request.url);
    if (request.method !== 'POST' || (pathname !== '/schedule' && pathname !== '/cancel')) {
      return new Response('Not found', { status: 404, headers: cors });
    }

    // The app sends JSON as text/plain so the browser skips the CORS preflight,
    // which matters while iOS is suspending it.
    let input: Record<string, unknown>;
    try {
      input = JSON.parse(await request.text());
    } catch {
      return new Response('Bad JSON', { status: 400, headers: cors });
    }
    const subscription = parseSubscription(input.subscription);
    if (!subscription) return new Response('Bad subscription', { status: 400, headers: cors });

    const stub = env.REST_ALARMS.get(env.REST_ALARMS.idFromName(subscription.endpoint));
    if (pathname === '/cancel') {
      await stub.fetch('https://do/cancel', { method: 'POST' });
      return new Response('ok', { headers: cors });
    }

    const endsAt = Number(input.endsAt);
    const now = Date.now();
    if (!Number.isFinite(endsAt) || endsAt <= now || endsAt > now + MAX_DELAY_MS) {
      return new Response('Bad endsAt', { status: 400, headers: cors });
    }
    const pending: Pending = {
      subscription,
      endsAt,
      title: text(input.title, 'Rest over'),
      body: text(input.body, 'Time for your next set.'),
    };
    await stub.fetch('https://do/schedule', { method: 'POST', body: JSON.stringify(pending) });
    return new Response('ok', { headers: cors });
  },
};

export class RestAlarm {
  constructor(
    private state: DurableObjectState,
    private env: Env,
  ) {}

  async fetch(request: Request): Promise<Response> {
    const { pathname } = new URL(request.url);
    if (pathname === '/schedule') {
      const pending = (await request.json()) as Pending;
      await this.state.storage.put('pending', pending);
      await this.state.storage.setAlarm(pending.endsAt);
    } else {
      await this.state.storage.deleteAlarm();
      await this.state.storage.deleteAll();
    }
    return new Response('ok');
  }

  async alarm(): Promise<void> {
    const pending = await this.state.storage.get<Pending>('pending');
    await this.state.storage.deleteAll();
    if (!pending) return;
    const vapid = { privateJwk: JSON.parse(this.env.VAPID_PRIVATE_JWK) as JsonWebKey, subject: this.env.VAPID_SUBJECT };
    const request = await buildPushRequest(
      pending.subscription,
      JSON.stringify({ title: pending.title, body: pending.body, tag: 'rest' }),
      vapid,
    );
    const response = await fetch(request);
    if (!response.ok) console.error('Push failed', response.status, await response.text());
  }
}
