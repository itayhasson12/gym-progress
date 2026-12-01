import { afterEach, describe, expect, it, vi } from 'vitest';
import { newId } from './ids';

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

function expectUniqueUuids(count: number) {
  const ids = new Set(Array.from({ length: count }, () => newId()));
  expect(ids.size).toBe(count);
  for (const id of ids) expect(id).toMatch(UUID_V4);
}

describe('newId', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('returns unique version 4 UUIDs', () => {
    expectUniqueUuids(1000);
  });

  it('falls back to getRandomValues when randomUUID is missing (plain http)', () => {
    const realCrypto = globalThis.crypto;
    vi.stubGlobal('crypto', { getRandomValues: realCrypto.getRandomValues.bind(realCrypto) });
    expect(globalThis.crypto.randomUUID).toBeUndefined();
    expectUniqueUuids(1000);
  });
});
