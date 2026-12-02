import { beforeEach, describe, expect, it } from 'vitest';
import {
  appendGameRecord,
  getCloudSave,
  isCloudStatsConfigured,
  listCloudHistory,
  putCloudSave,
  resetMemoryStatsBin,
} from './statsBin.js';
import { handleApi } from '../api.js';

describe('statsBin memory fallback', () => {
  beforeEach(() => {
    resetMemoryStatsBin();
  });

  it('is configured in vite/dev without STATS_STORE', () => {
    expect(isCloudStatsConfigured({})).toBe(false);
    expect(isCloudStatsConfigured({ DEV: 'true' })).toBe(true);
    expect(isCloudStatsConfigured({ ALLOW_VITE_SECRET_FALLBACK: '1' })).toBe(true);
  });

  it('stores history via appendGameRecord without JSONBin', async () => {
    const env = { DEV: 'true' };
    await appendGameRecord(env, { id: 42, winner: 'Без победителя', savedAt: '2025-01-01T00:00:00.000Z' });
    const page = await listCloudHistory(env, { limit: 10 });
    expect(page.history[0]).toMatchObject({ id: 42 });
    expect(page.total).toBe(1);
  });

  it('puts and gets a save with expiry metadata', async () => {
    const env = { DEV: 'true', SAVE_TTL_MS: String(60_000) };
    const saved = await putCloudSave(env, 'ZZZZZZ', { phase: 'action' });
    expect(saved.code).toBe('ZZZZZZ');
    expect(saved.expiresAt).toBeGreaterThan(Date.now());
    expect(await getCloudSave(env, 'ZZZZZZ')).toEqual({ phase: 'action' });
  });
});

describe('GET /api/stats pagination', () => {
  beforeEach(() => {
    resetMemoryStatsBin();
  });

  it('returns nextCursor when more rows exist', async () => {
    const env = { DEV: 'true', ROOM_CREATE_SECRET: 'x' };
    for (let i = 1; i <= 5; i += 1) {
      await appendGameRecord(env, {
        id: i,
        savedAt: `2025-0${i}-01T00:00:00.000Z`,
      });
    }
    const res = await handleApi(
      new Request('https://example.test/api/stats?limit=2'),
      env,
    );
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.history).toHaveLength(2);
    expect(data.total).toBe(5);
    expect(data.nextCursor).toBeTruthy();

    const res2 = await handleApi(
      new Request(`https://example.test/api/stats?limit=2&cursor=${encodeURIComponent(data.nextCursor)}`),
      env,
    );
    const page2 = await res2.json();
    expect(page2.history).toHaveLength(2);
    expect(page2.history[0].id).not.toBe(data.history[0].id);
  });

  it('GET /api/saves/:code does not require listing history', async () => {
    const env = { DEV: 'true' };
    await putCloudSave(env, 'SAVE01', { ok: true });
    await appendGameRecord(env, { id: 9, savedAt: '2025-01-01T00:00:00.000Z' });
    const res = await handleApi(
      new Request('https://example.test/api/saves/SAVE01'),
      env,
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ state: { ok: true } });
  });
});
