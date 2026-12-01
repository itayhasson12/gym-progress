import { describe, expect, it } from 'vitest';
import {
  base64UrlDecode,
  base64UrlEncode,
  buildPushRequest,
  encryptPayload,
  isAllowedEndpoint,
  vapidAuthorization,
  vapidPublicKey,
  type PushSubscriptionJson,
} from './webpush';

const encoder = new TextEncoder();

async function hkdf(salt: Uint8Array<ArrayBuffer>, ikm: Uint8Array<ArrayBuffer>, info: Uint8Array<ArrayBuffer>, length: number) {
  const key = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, length * 8));
}

/** A browser's side: a subscription with its private key, and RFC 8291 decryption. */
async function makeReceiver() {
  const keys = (await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits'])) as CryptoKeyPair;
  const uaPublic = new Uint8Array(await crypto.subtle.exportKey('raw', keys.publicKey));
  const auth = crypto.getRandomValues(new Uint8Array(16));
  const subscription: PushSubscriptionJson = {
    endpoint: 'https://web.push.apple.com/abc123',
    keys: { p256dh: base64UrlEncode(uaPublic), auth: base64UrlEncode(auth) },
  };

  async function decrypt(body: Uint8Array<ArrayBuffer>): Promise<string> {
    const salt = body.slice(0, 16);
    const recordSize = new DataView(body.buffer, body.byteOffset + 16, 4).getUint32(0);
    expect(recordSize).toBe(4096);
    const idLength = body[20]!;
    const asPublic = body.slice(21, 21 + idLength);
    const ciphertext = body.slice(21 + idLength);

    const asKey = await crypto.subtle.importKey('raw', asPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
    const shared = new Uint8Array(
      await crypto.subtle.deriveBits({ name: 'ECDH', public: asKey } as EcdhKeyDeriveParams, keys.privateKey, 256),
    );
    const keyInfo = new Uint8Array([...encoder.encode('WebPush: info\0'), ...uaPublic, ...asPublic]);
    const ikm = await hkdf(auth, shared, keyInfo, 32);
    const cek = await hkdf(salt, ikm, encoder.encode('Content-Encoding: aes128gcm\0'), 16);
    const nonce = await hkdf(salt, ikm, encoder.encode('Content-Encoding: nonce\0'), 12);
    const aesKey = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['decrypt']);
    const plain = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: nonce }, aesKey, ciphertext));
    expect(plain.at(-1)).toBe(2); // last-record delimiter
    return new TextDecoder().decode(plain.slice(0, -1));
  }

  return { subscription, decrypt };
}

async function makeVapid() {
  const keys = (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])) as CryptoKeyPair;
  const privateJwk = await crypto.subtle.exportKey('jwk', keys.privateKey);
  return { vapid: { privateJwk, subject: 'https://example.github.io/app/' }, publicKey: keys.publicKey };
}

describe('web push', () => {
  it('encrypts a payload the receiving browser can decrypt (RFC 8291)', async () => {
    const { subscription, decrypt } = await makeReceiver();
    const payload = JSON.stringify({ title: 'Rest over', body: 'מתח · next set' });
    const body = await encryptPayload(subscription, encoder.encode(payload));
    expect(await decrypt(body)).toBe(payload);
  });

  it('uses a fresh key and salt for every message', async () => {
    const { subscription } = await makeReceiver();
    const a = await encryptPayload(subscription, encoder.encode('x'));
    const b = await encryptPayload(subscription, encoder.encode('x'));
    expect(base64UrlEncode(a)).not.toBe(base64UrlEncode(b));
  });

  it('signs a VAPID JWT for the push service origin (RFC 8292)', async () => {
    const { vapid, publicKey } = await makeVapid();
    const now = 1_800_000_000;
    const header = await vapidAuthorization('https://web.push.apple.com/abc123', vapid, now);

    const match = /^vapid t=([^.]+)\.([^.]+)\.([^,]+), k=(.+)$/.exec(header);
    expect(match).not.toBeNull();
    const [, h, c, sig, k] = match!;
    expect(JSON.parse(new TextDecoder().decode(base64UrlDecode(h!)))).toEqual({ typ: 'JWT', alg: 'ES256' });
    expect(JSON.parse(new TextDecoder().decode(base64UrlDecode(c!)))).toEqual({
      aud: 'https://web.push.apple.com',
      exp: now + 3600,
      sub: 'https://example.github.io/app/',
    });
    const valid = await crypto.subtle.verify(
      { name: 'ECDSA', hash: 'SHA-256' },
      publicKey,
      base64UrlDecode(sig!),
      encoder.encode(`${h}.${c}`),
    );
    expect(valid).toBe(true);

    const raw = new Uint8Array(await crypto.subtle.exportKey('raw', publicKey));
    expect(k).toBe(base64UrlEncode(raw));
    expect(vapidPublicKey(vapid.privateJwk)).toBe(base64UrlEncode(raw));
  });

  it('builds a complete push request', async () => {
    const { subscription, decrypt } = await makeReceiver();
    const { vapid } = await makeVapid();
    const request = await buildPushRequest(subscription, '{"title":"Rest over"}', vapid);
    expect(request.url).toBe(subscription.endpoint);
    expect(request.headers.get('Content-Encoding')).toBe('aes128gcm');
    expect(request.headers.get('TTL')).toBe('300');
    expect(request.headers.get('Urgency')).toBe('high');
    expect(request.headers.get('Authorization')).toMatch(/^vapid t=/);
    expect(await decrypt(new Uint8Array(await request.arrayBuffer()))).toBe('{"title":"Rest over"}');
  });

  it('only sends to known push services', () => {
    expect(isAllowedEndpoint('https://web.push.apple.com/abc')).toBe(true);
    expect(isAllowedEndpoint('https://fcm.googleapis.com/fcm/send/abc')).toBe(true);
    expect(isAllowedEndpoint('http://web.push.apple.com/abc')).toBe(false);
    expect(isAllowedEndpoint('https://evil.example.com/abc')).toBe(false);
    expect(isAllowedEndpoint('https://web.push.apple.com.evil.com/abc')).toBe(false);
    expect(isAllowedEndpoint('not a url')).toBe(false);
  });
});
