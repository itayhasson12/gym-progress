// Makes a new VAPID key pair for the push server.
//
//   node scripts/make-vapid-keys.mjs <private-key-output.json>
//
// Writes the private key (a JWK) to the given file, to be stored with
// `npx wrangler secret put VAPID_PRIVATE_JWK < file` and then deleted.
// Prints the public key for src/lib/pushConfig.ts in the app.
// Never commit the private key. New keys mean existing subscriptions stop
// working; the app re-subscribes when you turn rest alerts on again.

import { writeFileSync } from 'node:fs';

const out = process.argv[2];
if (!out) {
  console.error('Usage: node scripts/make-vapid-keys.mjs <private-key-output.json>');
  process.exit(1);
}

const keys = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
const jwk = await crypto.subtle.exportKey('jwk', keys.privateKey);
const raw = new Uint8Array(await crypto.subtle.exportKey('raw', keys.publicKey));

writeFileSync(out, JSON.stringify({ kty: jwk.kty, crv: jwk.crv, d: jwk.d, x: jwk.x, y: jwk.y }), { mode: 0o600 });
console.log(Buffer.from(raw).toString('base64url'));
