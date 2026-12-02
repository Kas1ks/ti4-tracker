import { describe, expect, it } from 'vitest';
import {
  createMemoryStatsState,
  decodeStatsCursor,
  encodeStatsCursor,
  memoryGetSave,
  memoryListGames,
  memoryPutSave,
  memoryUpsertGame,
} from './statsCore.js';

describe('stats cursor', () => {
  it('round-trips sortAt + id', () => {
    const cursor = encodeStatsCursor(1_700_000_000, '42');
    expect(decodeStatsCursor(cursor)).toEqual({ sortAt: 1_700_000_000, id: '42' });
  });
});

describe('memory stats store', () => {
  it('lists newest-first with keyset pagination', () => {
    const state = createMemoryStatsState();
    memoryUpsertGame(state, { id: 1, savedAt: '2024-01-01T00:00:00.000Z', name: 'a' });
    memoryUpsertGame(state, { id: 2, savedAt: '2024-06-01T00:00:00.000Z', name: 'b' });
    memoryUpsertGame(state, { id: 3, savedAt: '2025-01-01T00:00:00.000Z', name: 'c' });

    const page1 = memoryListGames(state, { limit: 2 });
    expect(page1.history.map((g) => g.id)).toEqual([3, 2]);
    expect(page1.total).toBe(3);
    expect(page1.nextCursor).toBeTruthy();

    const page2 = memoryListGames(state, { limit: 2, cursor: page1.nextCursor });
    expect(page2.history.map((g) => g.id)).toEqual([1]);
    expect(page2.nextCursor).toBeNull();
  });

  it('expires saves by TTL', () => {
    const state = createMemoryStatsState();
    const now = 1_000_000;
    memoryPutSave(state, 'ABCD', { turn: 1 }, { now, ttlMs: 1000 });
    expect(memoryGetSave(state, 'ABCD', { now: now + 500 })).toEqual({ turn: 1 });
    expect(memoryGetSave(state, 'ABCD', { now: now + 1001 })).toBeNull();
  });
});
